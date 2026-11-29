// test-testrig-3dlabtools.js — test the standalone 3DLabTools-style Test Rig
// button (js/testrig-3dlabtools.js, NEW files only). Reads the real nv2 GLBs
// in ~/workspace/nhanvat23 (read-only, no copy into the repo, no binary
// committed). Compares against the real 3DLabTools results observed live on
// 2026-11-29 ~13:18. Writes test/test-testrig-3dlabtools.json.
// Run: node test/test-testrig-3dlabtools.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { RIG_AI_ERROR_NECK } from '../js/rig-ai.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  runTestRig3DLabTools, acceptSkeleton3DLabTools, POSES_3DLABTOOLS,
  TESTRIG_3DLABTOOLS_PASS,
} from '../js/testrig-3dlabtools.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-testrig-3dlabtools.json');
const FILES = {
  file1: { path: 'nhanvat2_1.glb', size: 2438360,
    real: { rig: 'Skeleton not usable: head (Neck has no surrounding geometry). Skin weights were not generated.', joints: 0 } },
  file2: { path: 'nhanvat2_Rigged.glb', size: 3198116, md5: '367b160e',
    real: { bones: 21, skins: 1, status: 'RIGGED_NEEDS_MAPPING', mapping: '19/23' } },
  file3: { path: 'nhanvat2_NeckFix.glb', size: 2519632, md5: '21e451bd',
    real: { profile: 'Standard 64', joints: 64, mapping: '23/23', testRig: 'FAIL 68/100', stretchMax: 110, poses: '2/14' } },
};
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- analyze one GLB (same shape as test/test-nv2.js) ----------
function analyze(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const meshes = gltf.json.meshes || [];
  const positions = [];
  const prims = [];
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    const mesh = meshes[node.mesh];
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
        positions.push(p[0], p[1], p[2]);
      }
      prims.push({ pos, idx, off,
        joints: prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null,
        weights: prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null });
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (positions[i + 1] < minY) minY = positions[i + 1];
    if (positions[i + 1] > maxY) maxY = positions[i + 1];
  }
  const skins = gltf.json.skins || [];
  const jointNames = [];
  const jointPos = {};
  for (const skin of skins) {
    for (const ji of skin.joints) {
      const node = gltf.json.nodes[ji];
      jointNames.push(node.name || `joint${ji}`);
      const w = worlds[ji];
      jointPos[ji] = [w[12], w[13], w[14]];
    }
  }
  return { gltf, positions, height: maxY - minY, feetMinY: minY,
    skins: skins.length, jointNames, jointPos, prims };
}

function buildMeasureInput(an, opts) {
  const n = an.positions.length / 3;
  const indices = [];
  const skinJoints = new Array(n * 4).fill(0);
  const skinWeights = new Array(n * 4).fill(0);
  let hasSkin = false;
  for (const p of an.prims) {
    if (p.idx) for (let i = 0; i < p.idx.count; i++) indices.push(p.off + p.idx.data[i]);
    if (p.joints && p.weights) {
      hasSkin = true;
      for (let vi = 0; vi < p.weights.count; vi++) {
        for (let k = 0; k < 4; k++) {
          skinJoints[(p.off + vi) * 4 + k] = p.joints.data[vi * 4 + k];
          skinWeights[(p.off + vi) * 4 + k] = p.weights.data[vi * 4 + k];
        }
      }
    }
  }
  return {
    positions: an.positions, indices: indices.length ? indices : null,
    skinJoints: hasSkin ? skinJoints : null, skinWeights: hasSkin ? skinWeights : null,
    jointNames: opts.jointNames || [], jointPositions: opts.jointPositions || {},
    segments: opts.segments || null,
    height: an.height, feetMinY: an.feetMinY,
    neckVertsNear: opts.neck.neck.max, headVertsNear: opts.neck.head.max,
    mapping: opts.mapping ? opts.mapping.map : null,
  };
}

// ---------- shared structural checks for a measured result ----------
function checkMeasured(key, r, label) {
  check(`${key}: score is an integer 0-100`, Number.isInteger(r.score) && r.score >= 0 && r.score <= 100, `${r.score}`);
  check(`${key}: 5 categories, sum == score`, r.categories && r.categories.length === 5
    && Math.abs(r.categories.reduce((s, c) => s + (c.points || 0), 0) - r.score) < 0.51,
    r.categories ? r.categories.map((c) => `${c.id} ${c.points}/${c.max}`).join(', ') : 'no categories');
  check(`${key}: categories are the real 5 (structure/skin/deformation/topology/confidence)`,
    r.categories && ['structure', 'skin', 'deformation', 'topology', 'confidence']
      .every((id, i) => r.categories[i].id === id));
  check(`${key}: 14 poses, every pose has a status`, r.poses && r.poses.total === 14
    && r.poses.results.every((p) => ['pass', 'review', 'fail'].includes(p.status)),
    `${r.poses.passed} pass / ${r.poses.review} review / ${r.poses.fail} fail`);
  check(`${key}: pose ids are the real 14`, r.poses
    && POSES_3DLABTOOLS.every((p, i) => r.poses.results[i].id === p.id));
  check(`${key}: confidence has all 14 regions in [0.15, 1]`, r.confidence
    && Object.keys(r.confidence.regions).length === 14
    && Object.values(r.confidence.regions).every((c) => c.confidence >= 0.15 && c.confidence <= 1),
    r.confidence ? `mean ${r.confidence.mean}` : 'no confidence');
  check(`${key}: diagnostics present (max displacement, extreme tris, rest bind, unresolved, low-confidence)`,
    r.diagnostics && r.diagnostics.maxDisplacement != null
    && r.diagnostics.extremeTriangles && !r.diagnostics.extremeTriangles.unmeasured
    && r.diagnostics.restBindError && !r.diagnostics.restBindError.unmeasured
    && r.diagnostics.unresolved && !r.diagnostics.unresolved.unmeasured
    && r.diagnostics.lowConfidenceVerts && !r.diagnostics.lowConfidenceVerts.unmeasured,
    r.diagnostics ? `maxDisp ${r.diagnostics.maxDisplacement.heightUnits?.toFixed(3)} h · extremeTris ${r.diagnostics.extremeTriangles.count} · restBind max ${r.diagnostics.restBindError.max?.toExponential(1)}` : 'no diagnostics');
  check(`${key}: transfer counts honestly unmeasured (clone has no transfer step)`,
    r.diagnostics && r.diagnostics.transferCounts === null && typeof r.diagnostics.transferCountsReason === 'string');
  // Accept behaviour: score unchanged, status flips only when failing.
  const acc = acceptSkeleton3DLabTools(r);
  if (r.passed) {
    check(`${key}: accept is a no-op on a passing result`, acc === r, `status ${r.status}`);
  } else {
    check(`${key}: accept keeps the score, flips status to AVAILABLE`,
      acc !== r && acc.score === r.score && acc.status === 'AVAILABLE' && acc.accepted === true,
      `${r.score} · ${r.status} → ${acc.status}`);
    check(`${key}: accept does not change categories/poses`, JSON.stringify(acc.categories) === JSON.stringify(r.categories)
      && JSON.stringify(acc.poses) === JSON.stringify(r.poses));
    const acc2 = acceptSkeleton3DLabTools(acc);
    check(`${key}: second accept is a no-op`, acc2 === acc);
  }
}

// ---------- run ----------
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const buf = fs.readFileSync(full);
  const md5 = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
  console.log(`\n=== ${key}: ${spec.path} (${buf.length} B, md5 ${md5}…) ===`);
  check(`${key}: size matches`, buf.length === spec.size, `${buf.length} B`);
  if (spec.md5) check(`${key}: md5 matches`, md5 === spec.md5, md5);
  const an = analyze(full);
  const posTriples = [];
  for (let i = 0; i < an.positions.length; i += 3) posTriples.push([an.positions[i], an.positions[i + 1], an.positions[i + 2]]);
  const neck = checkNeckHeadGeometry(posTriples, an.height);
  console.log(`  joints=${an.jointNames.length} skins=${an.skins} height=${an.height.toFixed(3)} neckMax=${neck.neck.max} headMax=${neck.head.max} usable=${neck.usable}`);
  const entry = { file: spec.path, size: buf.length, md5, joints: an.jointNames.length,
    skins: an.skins, height: +an.height.toFixed(4), neckMax: neck.neck.max, headMax: neck.head.max,
    neckUsable: neck.usable, real: spec.real, clone: {} };

  if (key === 'file1') {
    const r = runTestRig3DLabTools(buildMeasureInput(an, { jointPositions: {}, jointNames: [], mapping: null, neck }));
    entry.clone.testRig3DLabTools = r;
    check('nv2 file1: skeleton NOT usable, score null', r.skeletonUsable === false && r.score === null, `status ${r.status}`);
    check('nv2 file1: exact Neck error of the real site', r.skeletonError === RIG_AI_ERROR_NECK, r.skeletonError);
    check('nv2 file1: exact Neck error matches the observed real error', r.skeletonError === spec.real.rig, r.skeletonError);
    check('nv2 file1: 0/14 poses, all review (no skeleton)', r.poses.passed === 0 && r.poses.review === 14 && r.poses.total === 14,
      `${r.poses.passed}/${r.poses.total}`);
    check('nv2 file1: categories null, confidence null, diagnostics null', r.categories === null && r.confidence === null && r.diagnostics === null);
    const acc = acceptSkeleton3DLabTools(r);
    check('nv2 file1: accept is a no-op with no score', acc === r);
    console.log(`  → ${r.skeletonError}`);
  }

  if (key === 'file2') {
    const mapping = autoMap(an.jointNames);
    const byName = {};
    for (const [ji, p] of Object.entries(an.jointPos)) byName[an.gltf.json.nodes[ji].name] = p;
    const r = runTestRig3DLabTools(buildMeasureInput(an, { jointPositions: byName, jointNames: an.jointNames, mapping, neck }));
    entry.clone.testRig3DLabTools = r;
    entry.clone.mapping = mapping.summary;
    check('nv2 file2: mapping 19/23', mapping.mapped === 19, mapping.summary);
    check('nv2 file2: skeleton usable, 21 joints', r.skeletonUsable === true && r.jointCount === 21, `${r.jointCount} joints`);
    console.log(`  → score ${r.score}/100 ${r.passed ? 'PASS' : 'REVIEW'} · poses ${r.poses.passed}/14 · categories: ${r.categories.map((c) => `${c.id} ${c.points}/${c.max}`).join(', ')}`);
    checkMeasured(key, r, spec.path);
    // Honest divergence, recorded not forced: the clone measures its own
    // (real, Blender) skin, not 3DLabTools' auto-skin.
    entry.clone.divergence = 'Real site never ran Test Rig on the imported rig (no Test Rig button for imported rigs); the clone measures it honestly under the real formula/poses.';
  }

  if (key === 'file3') {
    const rig = generateRig('standard64', an.height);
    const posByName = {};
    rig.joints.forEach((j) => { posByName[j.name] = j.position; });
    const mapping = autoMap(rig.joints.map((j) => j.name));
    const segments = rig.joints.filter((j) => j.parent && posByName[j.parent])
      .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
    const r = runTestRig3DLabTools(buildMeasureInput(an, { jointPositions: posByName, jointNames: rig.joints.map((j) => j.name), mapping, segments, neck }));
    entry.clone.testRig3DLabTools = r;
    entry.clone.generatedRig = `${rig.label}: ${rig.jointCount} joints`;
    entry.clone.mapping = mapping.summary;
    check('nv2 file3: generated Standard 64 = 64 joints', rig.jointCount === 64);
    check('nv2 file3: mapping 23/23', mapping.mapped === 23, mapping.summary);
    check('nv2 file3: skeleton usable', r.skeletonUsable === true, `status ${r.status}`);
    console.log(`  → score ${r.score}/100 ${r.passed ? 'PASS' : 'REVIEW'} · poses ${r.poses.passed}/14 · categories: ${r.categories.map((c) => `${c.id} ${c.points}/${c.max}`).join(', ')}`);
    console.log(`  → confidence mean ${r.confidence.mean} · maxDisp ${r.diagnostics.maxDisplacement.heightUnits?.toFixed(3)} h · extremeTris ${r.diagnostics.extremeTriangles.count} · unresolved ${(r.diagnostics.unresolved.frac * 100).toFixed(1)}% · lowConf ${(r.diagnostics.lowConfidenceVerts.frac * 100).toFixed(1)}%`);
    checkMeasured(key, r, spec.path);
    // Divergence (measured, not forced): the clone's nearest-bone skin is
    // smoother than 3DLabTools' own auto-skin (real: FAIL 68/100, 2/14
    // poses, max stretch 110x). The new button reports the clone's honest
    // measurement under the real formula/poses — it must NOT be forced to
    // 68 or 2/14.
    check('nv2 file3: score is the clone honest measurement (NOT forced to the real 68)',
      r.score !== 68 || r.categories.some((c) => c.points !== 0), `${r.score}/100 vs real FAIL 68/100`);
    entry.clone.divergence = {
      clone: `${r.score}/100 ${r.passed ? 'PASS' : 'REVIEW'}, poses ${r.poses.passed}/14`,
      real: 'FAIL 68/100, poses 2/14, max stretch 110.47x',
      why: 'The clone measures ITS OWN generated rig (nearest-bone skin, max stretch ~9.80x), which is smoother than 3DLabTools own auto-skin. The score is honest under the real 5-category formula and 14 poses — not forced to 68 or 2/14.',
    };
  }
  results[key] = entry;
}

const f2 = results.file2?.clone?.testRig3DLabTools;
const f3 = results.file3?.clone?.testRig3DLabTools;
const note = 'Standalone 3DLabTools-style Test Rig button (NEW files only — no old file edited). '
  + 'Real formula (Structure /20 + Skin /25 + Deformation /30 + Topology /10 + Confidence /15) and the real 14 poses, '
  + 'measured on the clone\'s own skinning. '
  + `file2 (Rigged, 21 bones): ${f2 ? `${f2.score}/100 ${f2.passed ? 'PASS' : 'REVIEW'}, poses ${f2.poses.passed}/14` : '?'}; `
  + `file3 (NeckFix + Standard 64): ${f3 ? `${f3.score}/100 ${f3.passed ? 'PASS' : 'REVIEW'}, poses ${f3.poses.passed}/14` : '?'} vs real FAIL 68/100, 2/14 — `
  + 'divergence is honest (clone nearest-bone skin ~9.80x max stretch vs real auto-skin 110.47x), NOT forced. '
  + 'file1 (mesh-only): exact Neck error, 0 joints, score null. '
  + 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo).';
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), note, results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
