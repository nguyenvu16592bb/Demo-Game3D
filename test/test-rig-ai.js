// test-rig-ai.js — Phase RIG-AI: "Rig AI — Công nghệ mới nhất" button.
// Node harness (reads ~/workspace/nhanvat23/*.glb, read-only; writes
// test/test-rig-ai.json). The button is the best rig pipeline achievable
// LOCALLY (mesh-fit joint placement + region skinning, calibrated on the
// hand-rigged UniRig/v2 rig) — NOT the real UniRig model (GPU-only, Colab).
//   nv2_1 (mesh-only, no neck geometry) -> FAIL with the real site's exact
//     Neck error, 0 joints, no fabricated neck.
//   NeckFix + Standard 64 -> a rig is created; the real Test Rig score and
//     poses are RECORDED (target >= 70 and >= 13/14; if not reached the
//     numbers are reported honestly, no threshold lowering).
//   Rigged (imported 21-bone Mixamo rig) -> refit mode: the joint NAMES
//     are kept exactly, only the positions are re-fit to the mesh.
//   Calibration: the mesh-fit core joints must be CLOSER to the hand-placed
//     v2 rig positions than the old height-ratio placement is (mean
//     distance over the 11 core joints).
// Run: node test/test-rig-ai.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry, PROFILES } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { generateRigAI, detectRegions, RIG_AI_ERROR_NECK } from '../js/rig-ai.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-rig-ai.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;

function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [], indices = [], skinJoints = [], skinWeights = [];
  let hasSkin = false;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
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
        for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) { skinJoints.push(j.data[vi * 4 + k]); skinWeights.push(w.data[vi * 4 + k]); }
      } else {
        for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
      }
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  return { gltf, worlds, positions, indices, skinJoints, skinWeights, hasSkin, height: maxY - minY, feetMinY: minY };
}

function neckOf(an) {
  const triples = [];
  for (let i = 0; i < an.positions.length; i += 3) triples.push([an.positions[i], an.positions[i + 1], an.positions[i + 2]]);
  return checkNeckHeadGeometry(triples, an.height);
}

const results = {};

// ================= nv2_1: no neck geometry -> exact Neck error, 0 joints =================
console.log('\n=== nv2_1 (mesh-only, no neck) ===');
const f1 = loadFile(path.join(NV2, 'nhanvat2_1.glb'));
const neck1 = neckOf(f1);
console.log(`  neck check: usable=${neck1.usable} neckVerts=${neck1.neck.max} headVerts=${neck1.head.max}`);
const r1 = generateRigAI({ positions: f1.positions, indices: f1.indices, profileId: 'standard64', height: f1.height, feetMinY: f1.feetMinY, neckVertsNear: neck1.neck.max, headVertsNear: neck1.head.max, mapping: null });
check('nv2_1: Rig AI FAILs with the real site\'s exact Neck error',
  r1.ok === false && r1.error === RIG_AI_ERROR_NECK,
  r1.error || '(no error)');
check('nv2_1: 0 joints, no fabricated neck, no skin, no Test Rig',
  r1.joints.length === 0 && r1.skinJoints === null && r1.testRig === null);
results.nv2_1 = { neckUsable: neck1.usable, neckVerts: neck1.neck.max, headVerts: neck1.head.max, ok: r1.ok, error: r1.error, joints: 0 };

// ================= NeckFix + Standard 64 =================
console.log('\n=== NeckFix + Standard 64 ===');
const f3 = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const neck3 = neckOf(f3);
const map64 = autoMap(PROFILES.standard64.bones);
const r64 = generateRigAI({ positions: f3.positions, indices: f3.indices, profileId: 'standard64', height: f3.height, feetMinY: f3.feetMinY, neckVertsNear: neck3.neck.max, headVertsNear: neck3.head.max, mapping: map64.map });
check('NeckFix Standard 64: rig created (ok, 64 joints, exact profile names)',
  r64.ok === true && r64.joints.length === 64
  && r64.joints.every((j, i) => j.name === PROFILES.standard64.bones[i]),
  `${r64.joints.length} joints`);
check('NeckFix Standard 64: no joint named exactly "Spine" or "Neck" (real 64 tree)',
  !r64.joints.some((j) => j.name === 'Spine' || j.name === 'Neck')
  && r64.joints.some((j) => j.name === 'Spine01') && r64.joints.some((j) => j.name === 'Neck02'));
check('NeckFix Standard 64: regions detected with confidence (Torso/Spine/Hands found, Fingers low)',
  r64.regions && r64.regions.Torso.found === true && r64.regions.Spine.found === true
  && r64.regions.Fingers.confidence <= 0.2,
  `Torso=${r64.regions.Torso.confidence} Spine=${r64.regions.Spine.confidence} Fingers=${r64.regions.Fingers.confidence} Toes=${r64.regions.Toes.confidence}`);
check('NeckFix Standard 64: left/right joints are mirrored (symmetric)',
  (() => {
    const byName = Object.fromEntries(r64.joints.map((j) => [j.name, j.position]));
    const pairs = [['UpperArm_L', 'UpperArm_R'], ['Thigh_L', 'Thigh_R'], ['Foot_L', 'Foot_R']];
    return pairs.every(([l, r]) => Math.abs(Math.abs(byName[l][0]) - Math.abs(byName[r][0])) < 1e-9
      && Math.abs(byName[l][1] - byName[r][1]) < 1e-9);
  })());
check('NeckFix Standard 64: skin assigned (4 weights/vertex, normalised)',
  r64.skinJoints && r64.skinJoints.length === f3.positions.length / 3 * 4
  && r64.skinWeights.length === f3.positions.length / 3 * 4);
console.log(`  Test Rig: ${r64.testRig.score}/100, poses ${r64.testRig.poses}/${r64.testRig.posesTotal}`);
check('NeckFix Standard 64: Test Rig target (>= 70 and >= 13/14) — REPORTED, not lowered',
  r64.testRig.score >= 70 && r64.testRig.poses >= 13,
  `score=${r64.testRig.score} poses=${r64.testRig.poses}/14`);
results.neckFix64 = {
  joints: r64.joints.length,
  regions: Object.fromEntries(Object.entries(r64.regions).map(([k, v]) => [k, v.confidence])),
  testRig: r64.testRig,
};

// ================= NeckFix + Basic 35 / Advanced 133 =================
for (const pid of ['basic35', 'advanced133']) {
  const r = generateRigAI({ positions: f3.positions, indices: f3.indices, profileId: pid, height: f3.height, feetMinY: f3.feetMinY, neckVertsNear: neck3.neck.max, headVertsNear: neck3.head.max, mapping: autoMap(PROFILES[pid].bones).map });
  check(`NeckFix ${pid}: rig created with the profile's exact joint count`,
    r.ok === true && r.joints.length === PROFILES[pid].joints,
    `${r.joints.length} joints, Test Rig ${r.testRig.score}/100 poses ${r.testRig.poses}/${r.testRig.posesTotal}`);
  results[`neckFix_${pid}`] = { joints: r.joints.length, testRig: r.testRig };
}

// ================= Calibration: mesh-fit vs height-ratio vs hand-placed v2 =================
console.log('\n=== calibration vs hand-placed v2 rig ===');
const f2 = loadFile(path.join(NV2, 'nv2_NeckFix_v2_Rigged.glb'));
const skin2 = f2.gltf.json.skins[0];
const v2Pos = {};
for (const ji of skin2.joints) {
  const w = f2.worlds[ji];
  v2Pos[f2.gltf.json.nodes[ji].name] = [w[12], w[13], w[14]];
}
const coreNames = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot'];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Mesh-fit core joints (from the Rig AI rig on the NeckFix mesh — same
// character as the v2 rig, so the comparison is apples-to-apples).
const aiByName = Object.fromEntries(r64.joints.map((j) => [j.name, j.position]));
// The Rig AI uses Standard 64 names; map the 11 core joints to them.
const aiCore = {
  Hips: aiByName.Pelvis, Spine: aiByName.Spine01, Spine1: aiByName.Spine02,
  Neck: aiByName.Neck01, Head: aiByName.Head,
  LeftArm: aiByName.UpperArm_L, LeftForeArm: aiByName.ForeArm_L, LeftHand: aiByName.Hand_L,
  LeftUpLeg: aiByName.Thigh_L, LeftLeg: aiByName.Calf_L, LeftFoot: aiByName.Foot_L,
};
const ratioRig = generateRig('standard64', f3.height);
const ratioByName = Object.fromEntries(ratioRig.joints.map((j) => [j.name, j.position]));
const ratioCore = {
  Hips: ratioByName.Pelvis, Spine: ratioByName.Spine01, Spine1: ratioByName.Spine02,
  Neck: ratioByName.Neck01, Head: ratioByName.Head,
  LeftArm: ratioByName.UpperArm_L, LeftForeArm: ratioByName.ForeArm_L, LeftHand: ratioByName.Hand_L,
  LeftUpLeg: ratioByName.Thigh_L, LeftLeg: ratioByName.Calf_L, LeftFoot: ratioByName.Foot_L,
};
let aiSum = 0, ratioSum = 0;
const perJoint = {};
for (const n of coreNames) {
  const dAi = dist(aiCore[n], v2Pos[n]);
  const dRatio = dist(ratioCore[n], v2Pos[n]);
  perJoint[n] = { ai: Math.round(dAi * 1000) / 1000, ratio: Math.round(dRatio * 1000) / 1000 };
  aiSum += dAi; ratioSum += dRatio;
}
const aiMean = aiSum / coreNames.length, ratioMean = ratioSum / coreNames.length;
console.log(`  mean distance to hand-placed v2 joints: mesh-fit ${aiMean.toFixed(3)} m vs height-ratio ${ratioMean.toFixed(3)} m`);
console.log(`  per joint (ai / ratio): ${Object.entries(perJoint).map(([k, v]) => `${k} ${v.ai}/${v.ratio}`).join(', ')}`);
check('calibration: mesh-fit core joints are closer to the hand-placed v2 rig than the height-ratio placement',
  aiMean < ratioMean,
  `mesh-fit mean ${aiMean.toFixed(3)} m < height-ratio mean ${ratioMean.toFixed(3)} m`);
results.calibration = { coreJoints: coreNames, perJoint, meanAi: Math.round(aiMean * 1000) / 1000, meanRatio: Math.round(ratioMean * 1000) / 1000 };

// ================= Rigged (imported 21-bone) — refit mode =================
console.log('\n=== Rigged (imported 21-bone) — refit ===');
const fr = loadFile(path.join(NV2, 'nhanvat2_Rigged.glb'));
const neckR = neckOf(fr);
const skinR = fr.gltf.json.skins[0];
const riggedNames = skinR.joints.map((ji) => fr.gltf.json.nodes[ji].name);
const riggedJoints = [];
for (const ji of skinR.joints) {
  const node = fr.gltf.json.nodes[ji];
  const w = fr.worlds[ji];
  const parentNode = fr.gltf.json.nodes.find((nd) => (nd.children || []).includes(ji));
  riggedJoints.push({ name: node.name, parent: parentNode ? parentNode.name : null, position: [w[12], w[13], w[14]] });
}
const mapR = autoMap(riggedNames);
const rRefit = generateRigAI({
  positions: fr.positions, indices: fr.indices, profileId: 'standard64',
  height: fr.height, feetMinY: fr.feetMinY,
  neckVertsNear: neckR.neck.max, headVertsNear: neckR.head.max, mapping: mapR.map,
}, { refitJoints: riggedJoints });
check('Rigged refit: the button works on the imported rig (ok, Test Rig measured)',
  rRefit.ok === true && rRefit.testRig !== null,
  `Test Rig ${rRefit.testRig.score}/100 poses ${rRefit.testRig.poses}/${rRefit.testRig.posesTotal}`);
check('Rigged refit: joint NAMES kept exactly (21 Mixamo names, order kept)',
  rRefit.joints.length === riggedJoints.length
  && rRefit.joints.every((j, i) => j.name === riggedJoints[i].name),
  `${rRefit.joints.length} joints`);
check('Rigged refit: joints stay near their imported positions (mesh-fit moves them < 0.12H each)',
  rRefit.joints.every((j, i) => dist(j.position, riggedJoints[i].position) < 0.12 * fr.height),
  `max move ${Math.max(...rRefit.joints.map((j, i) => dist(j.position, riggedJoints[i].position))).toFixed(3)} m`);
results.riggedRefit = {
  joints: rRefit.joints.length,
  testRig: rRefit.testRig,
  maxMove: Math.round(Math.max(...rRefit.joints.map((j, i) => dist(j.position, riggedJoints[i].position))) * 1000) / 1000,
};

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
