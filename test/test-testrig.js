// test-testrig.js — round 4 (H2 + H5): verify the shared measurement module.
// (a) Browser-path vs Node-path: assemble the SAME plain data js/app.js
//     onTestRig builds from THREE (full world positions + global indices +
//     skinIndex/skinWeight attributes + bone world positions) — here rebuilt
//     from the GLB with the shared glb-read helpers — feed it to
//     measureTestRig, and compare with the scores test/test-nv2.js recorded
//     (Node path) and the ~75 / ~85 anchors (±5).
// (b) All 14 pose checks run; poseChecks.passed/total are integers 0..14.
//     The measured numbers are reported as-is (file3: 13/14, NOT forced to
//     the real tool's 2/14 — same skin-divergence cause as the 83 vs 68
//     score; see docs/TOOLS-ROUND4-H2H5.md).
// (c) No constants left in js/app.js onTestRig (grep the function body).
// (d) scoreTestRig still has exactly 8 tests (pose checks are separate).
// Run: node test/test-testrig.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; reads test/test-nv2.json for the Node-path numbers, so run
// test/test-nv2.js first).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { scoreTestRig } from '../js/testrig.js';
import { measureTestRig, POSES, POSE_P95_MAX, POSE_MAX_MAX, symmetryDiff, jointsInsideFrac, resolveBone } from '../js/testrig-measure.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const NV2JSON = path.join(DIR, 'test-nv2.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- browser-style assembly (mirrors js/app.js collectTestRigInput) ----------
// Walks the scene graph (like THREE traverse), collects FULL world positions,
// global triangle indices, skinIndex/skinWeight flat arrays, and bone world
// positions from the skeleton. For a generated rig, joints/segments come
// from the rig instead (no real skeleton in the object).
function buildBrowserInput(filePath, { generatedRig = null } = {}) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  let vertBase = 0;
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        for (let i = 0; i < pos.count; i++) {
          const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
          positions.push(p[0], p[1], p[2]);
        }
        if (prim.indices !== undefined) {
          const idx = readAccessor(gltf, prim.indices);
          for (let i = 0; i < idx.count; i++) indices.push(vertBase + idx.data[i]);
        } else {
          for (let i = 0; i < pos.count; i++) indices.push(vertBase + i);
        }
        const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
        const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
        if (j && w) {
          hasSkin = true;
          for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) {
            skinJoints.push(j.data[vi * 4 + k]);
            skinWeights.push(w.data[vi * 4 + k]);
          }
        } else {
          for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
        }
        vertBase += pos.count;
      }
    }
    for (const c of node.children || []) visit(c);
  };
  const scene = gltf.json.scenes[gltf.json.scene || 0];
  for (const ni of scene.nodes) visit(ni);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  let jointNames = [], jointPositions = {}, segments = null, mapping = null, useSkin = hasSkin;
  if (generatedRig) {
    const posByName = {};
    generatedRig.joints.forEach((jj) => { posByName[jj.name] = jj.position; });
    segments = generatedRig.joints.filter((jj) => jj.parent && posByName[jj.parent])
      .map((jj) => ({ a: posByName[jj.parent], b: jj.position, joint: jj.name }));
    jointNames = generatedRig.joints.map((jj) => jj.name);
    jointPositions = posByName;
    mapping = autoMap(jointNames);
    useSkin = false;
  } else if ((gltf.json.skins || []).length) {
    const skin = gltf.json.skins[0];
    jointNames = skin.joints.map((ji) => gltf.json.nodes[ji].name);
    for (const ji of skin.joints) {
      const w = worlds[ji];
      jointPositions[gltf.json.nodes[ji].name] = [w[12], w[13], w[14]];
    }
    mapping = autoMap(jointNames);
  }
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: useSkin ? skinJoints : null, skinWeights: useSkin ? skinWeights : null,
    jointNames, jointPositions, segments,
    height: maxY - minY, feetMinY: minY,
    mapping: mapping ? mapping.map : null,
  };
}

// ---------- (d) scoreTestRig still 8 tests ----------
const perfect = { weightMaxDev: 0, unweightedFrac: 0, jointsInsideFrac: 1, feetMinY: 0, symmetryDiff: 0.01, neckVertsNear: 300, headVertsNear: 300, stretchP95: 1.1, stretchMax: 1.5 };
const tPerfect = scoreTestRig(perfect);
check('testrig: scoreTestRig still has exactly 8 tests', tPerfect.tests.length === 8, `tests=${tPerfect.tests.length}`);
check('testrig: 8 test maxes still sum to 100', tPerfect.tests.reduce((s, t) => s + t.max, 0) === 100);
check('testrig: pose checks are NOT part of the score', !('poseChecks' in tPerfect) && tPerfect.score === 100, `score=${tPerfect.score}`);
check('testrig-measure: POSES has exactly 14 unique ids', POSES.length === 14 && new Set(POSES.map((p) => p.id)).size === 14);
check('testrig-measure: pose thresholds are p95<=2.0 and max<=20', POSE_P95_MAX === 2.0 && POSE_MAX_MAX === 20);

// ---------- synthetic ray-casting check (joints-inside) ----------
// Unit cube, 12 triangles: centre joint inside, far joint outside.
const cubePos = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1];
const cubeIdx = [0,1,2, 0,2,3, 4,6,5, 4,7,6, 0,4,5, 0,5,1, 1,5,6, 1,6,2, 2,6,7, 2,7,3, 3,7,4, 3,4,0];
const cubeIn = jointsInsideFrac(cubePos, cubeIdx, { centre: [0.5, 0.5, 0.5], far: [2, 2, 2] });
check('joints-inside: cube centre inside, far joint outside', cubeIn.inside === 1 && cubeIn.total === 2 && cubeIn.frac === 0.5, JSON.stringify(cubeIn));
check('joints-inside: null indices is unmeasured, not guessed', jointsInsideFrac(cubePos, null, { centre: [0.5, 0.5, 0.5] }).frac === null);

// ---------- symmetry: both naming conventions ----------
const mixamoJoints = { LeftArm: [0.16, 0.76, 0], LeftForeArm: [0.2, 0.63, 0], RightArm: [-0.16, 0.76, 0], RightForeArm: [-0.2, 0.63, 0], LeftUpLeg: [0.06, 0.5, 0], LeftLeg: [0.07, 0.28, 0], RightUpLeg: [-0.06, 0.5, 0], RightLeg: [-0.07, 0.28, 0] };
check('symmetry: Mixamo names measure 0 on a symmetric rig', symmetryDiff(mixamoJoints) === 0);
const rig64 = generateRig('standard64', 1.0);
const pos64 = {};
rig64.joints.forEach((j) => { pos64[j.name] = j.position; });
check('symmetry: Standard 64 names measure 0 on a symmetric rig', symmetryDiff(pos64) === 0);
check('symmetry: no pairs -> null (unmeasured)', symmetryDiff({ Head: [0, 0.9, 0] }) === null);
check('resolveBone: chest falls back to Spine02/Spine on Mixamo names',
  resolveBone('chest', { Spine: [0, 0.6, 0], Spine1: [0, 0.68, 0], Spine2: [0, 0.74, 0] }, { chest: null }) === 'Spine2');
check('resolveBone: mapping wins over name fallback',
  resolveBone('spine', { Spine: [0, 0.6, 0], Spine01: [0, 0.6, 0] }, { spine: 'Spine01' }) === 'Spine01');

// ---------- (a)+(b) browser path on the 3 real nv2 files ----------
const nv2 = JSON.parse(fs.readFileSync(NV2JSON, 'utf8'));
const nodeScores = {
  file2: nv2.results.file2.clone.testRig.score,
  file3: nv2.results.file3.clone.testRig.score,
};
const nodePoses = {
  file2: nv2.results.file2.clone.poseChecks.passed,
  file3: nv2.results.file3.clone.poseChecks.passed,
};
console.log(`  Node-path reference (test-nv2.json, ${nv2.generatedAt}): file2=${nodeScores.file2}/100 poses ${nodePoses.file2}/14, file3=${nodeScores.file3}/100 poses ${nodePoses.file3}/14`);
const measured = {};
for (const [key, file, opts] of [
  ['file1', 'nhanvat2_1.glb', {}],
  ['file2', 'nhanvat2_Rigged.glb', {}],
  ['file3', 'nhanvat2_NeckFix.glb', { generatedRig: generateRig('standard64', 1.0) }],
]) {
  console.log(`\n=== ${key}: ${file} (browser path) ===`);
  const input = buildBrowserInput(path.join(NV2, file), opts);
  const m = measureTestRig(input);
  const tr = scoreTestRig(m);
  measured[key] = { score: tr.score, passed: tr.passed, poses: m.poseChecks.passed, m, tr };
  console.log(`  skin=${m.skinSource} jointsInside=${m.jointsInsideDetail.inside}/${m.jointsInsideDetail.total} symmetry=${m.symmetryDiff} stretch p95=${m.stretchP95?.toFixed(2)} max=${m.stretchMax?.toFixed(2)} testRig=${tr.score}/100 ${tr.passed ? 'PASS' : 'FAIL'} poses=${m.poseChecks.passed}/14 unmeasured=[${m.unmeasured.join('; ')}]`);
  check(`${key}: poseChecks.total is 14`, m.poseChecks.total === 14);
  check(`${key}: poseChecks.passed is an integer 0..14`,
    Number.isInteger(m.poseChecks.passed) && m.poseChecks.passed >= 0 && m.poseChecks.passed <= 14,
    `${m.poseChecks.passed}/14`);
  check(`${key}: passed count matches the results list`,
    m.poseChecks.passed === m.poseChecks.results.filter((r) => r.passed).length);
  if (key === 'file1') {
    check('file1 (browser path): no rig -> 0/14 poses, unmeasured fields listed',
      m.poseChecks.passed === 0 && m.unmeasured.length > 0 && m.weightMaxDev === null,
      `unmeasured: ${m.unmeasured.join('; ')}`);
  } else {
    check(`${key}: every pose ran with measured p95/max`,
      m.poseChecks.results.every((r) => r.p95 != null && r.max != null),
      m.poseChecks.results.filter((r) => r.p95 == null).map((r) => r.id).join(',') || 'all measured');
    check(`${key}: browser-path score matches Node-path score (±5)`,
      Math.abs(tr.score - nodeScores[key]) <= 5, `browser ${tr.score} vs Node ${nodeScores[key]}`);
    check(`${key}: browser-path poses match Node-path poses (exact)`,
      m.poseChecks.passed === nodePoses[key], `browser ${m.poseChecks.passed}/14 vs Node ${nodePoses[key]}/14`);
  }
}
check('file2: browser-path score within ±5 of the ~75 anchor', Math.abs(measured.file2.score - 75) <= 5, `${measured.file2.score}/100`);
check('file3: browser-path score within ±5 of the ~85 anchor', Math.abs(measured.file3.score - 85) <= 5, `${measured.file3.score}/100`);
// The honest divergence, stated as a check on the MEASURED numbers (not forced):
check('file3: poses are reported as measured, NOT forced to the real 2/14',
  measured.file3.poses === nodePoses.file3 && measured.file3.poses !== 2,
  `clone ${measured.file3.poses}/14 vs real 2/14 — same skin cause as 83 vs 68; see docs/TOOLS-ROUND4-H2H5.md`);
for (const key of ['file2', 'file3']) {
  const failed = measured[key].m.poseChecks.results.filter((r) => !r.passed);
  console.log(`  ${key} failed poses: ${failed.map((r) => `${r.id} (p95=${r.p95?.toFixed(2)} max=${r.max?.toFixed(2)})`).join(', ') || 'none'}`);
}

// ---------- (c) no constants left in js/app.js onTestRig ----------
const appSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'app.js'), 'utf8');
const start = appSrc.indexOf('function onTestRig()');
const end = appSrc.indexOf('\n}\n', start);
const body = appSrc.slice(start, end);
check('app.js onTestRig: calls measureTestRig', body.includes('measureTestRig(') || body.includes('measureTestRigAsync(')); // async retrofit: same shared module, async == sync
check('app.js onTestRig: no jointsInsideFrac constant', !body.includes('jointsInsideFrac'), `occurrences: ${(body.match(/jointsInsideFrac/g) || []).length}`);
check('app.js onTestRig: no symmetryDiff constant', !body.includes('symmetryDiff'), `occurrences: ${(body.match(/symmetryDiff/g) || []).length}`);
check('app.js onTestRig: no hardcoded 0.95', !body.includes('0.95'));
check('app.js onTestRig: no hardcoded weightMaxDev/unweightedFrac', !body.includes('weightMaxDev:') && !body.includes('unweightedFrac:'));
check('app.js: no old "jointsInsideFrac: neck.usable" line anywhere', !appSrc.includes('jointsInsideFrac: neck.usable'));
check('app.js: collectTestRigInput reads real skin attributes', appSrc.includes('skinIndex') && appSrc.includes('skinWeight'));

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
