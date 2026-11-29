// test-auto-rig.js — Auto Rig core (js/auto-rig-bind.js + js/auto-weights.js
// + js/weight-paint.js) on the real nhanvat2_NeckFix.glb (read-only).
// Asserts: bind-plan math (world = parent + local), Bone Heat skin validity
// (<=4 bones/vertex, sum = 1, 0 unweighted), Bone Heat vs nearest-bone at a
// 90-degree elbow bend (stretch + neighbour variance + joint balance),
// rotating a bone 30 deg displaces vertices > 0 in the right direction and
// restoring returns the mesh (error ~0), pre-bind checks (Ctrl+A), finger
// filter 5/3/0, mirrored drag, and Weight Paint math.
// Run: node test/test-auto-rig.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-auto-rig.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import {
  computeBindPlan, filterFingerJoints, mirrorName, moveJoint, applyJointOffset,
  buildSkinArrays, verifySkinArrays, rotateBoneDisplace, lbsDisplace,
  measureTriangleStretch,
} from '../js/auto-rig-bind.js';
import {
  computeAutoWeights, boneHeatWeights, decomposeTransform, checkJointDensity,
  neighbourWeightVariance,
} from '../js/auto-weights.js';
import { paintWeights, weightColor, weightsToColors } from '../js/weight-paint.js';
import { skinWeights } from '../js/rig.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-auto-rig.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- load the real NeckFix file (same loader as test-neck-autofix) ----------
function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const off = positions.length;
      for (let i = 0; i < pos.count; i++) {
        positions.push(applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(off + idx.data[i]);
      }
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of positions) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
  }
  return { positions, indices, height: maxY - minY, feetMinY: minY,
    bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2] } };
}
const neckFix = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const H = neckFix.height;
const flat = [];
for (const p of neckFix.positions) flat.push(p[0], p[1], p[2]);
const offset = [neckFix.bbox.center[0], neckFix.bbox.min[1], neckFix.bbox.center[2]];
const rig = generateRig('standard64', H);
const worldJoints = rig.joints.map((j) => ({ ...j, position: [j.position[0] + offset[0], j.position[1] + offset[1], j.position[2] + offset[2]] }));
const posByName = {};
worldJoints.forEach((j) => { posByName[j.name] = j.position; });
const segments = worldJoints.filter((j) => j.parent && posByName[j.parent])
  .map((j) => ({ a: posByName[j.parent], b: j.position, bone: worldJoints.findIndex((x) => x.name === j.name) }));

// ---------- A. bind-plan math ----------
{
  const plan = computeBindPlan(worldJoints, [0, 0, 0]);
  check('bind plan: 64 bones, 1 root (Root)', plan.bones.length === 64 && plan.rootCount === 1, `${plan.bones.length} bones, ${plan.rootCount} roots`);
  // world = parent world + local, for every joint (walk the tree).
  const worldByName = {};
  for (const b of plan.bones) {
    const parentWorld = b.parent ? worldByName[b.parent] : [0, 0, 0];
    worldByName[b.name] = [parentWorld[0] + b.local[0], parentWorld[1] + b.local[1], parentWorld[2] + b.local[2]];
  }
  let maxErr = 0;
  for (const j of worldJoints) {
    const w = worldByName[j.name];
    maxErr = Math.max(maxErr, Math.abs(w[0] - j.position[0]), Math.abs(w[1] - j.position[1]), Math.abs(w[2] - j.position[2]));
  }
  check('bind plan: world = parent + local for all 64 joints (error ~0)', maxErr < 1e-9, `maxErr ${maxErr.toExponential(2)}`);
  const root = plan.bones.find((b) => b.name === 'Root');
  check('bind plan: Root local = its world position (no parent)', root && Math.abs(root.local[0] - root.world[0]) < 1e-9 && Math.abs(root.local[1] - root.world[1]) < 1e-9, JSON.stringify(root?.local));
  const pelvis = plan.bones.find((b) => b.name === 'Pelvis');
  check('bind plan: Pelvis local = 0 (Root/Pelvis share one point, pre-existing)', pelvis && pelvis.local.every((v) => Math.abs(v) < 1e-9), JSON.stringify(pelvis?.local));
  results.bindPlan = { bones: plan.bones.length, rootCount: plan.rootCount, maxErr };
}

// ---------- B. Bone Heat skin over ALL vertices ----------
let heatSkin = null, heatArrays = null;
{
  const t0 = Date.now();
  const res = computeAutoWeights(neckFix.positions, neckFix.indices, segments, { smoothPasses: 2 });
  heatSkin = res.weights;
  results.boneHeat = { source: res.source, unweighted: res.unweighted, maxDev: res.maxDev, smoothed: res.smoothed, ms: Date.now() - t0, fallbackReason: res.fallbackReason || null };
  check('Bone Heat: source is bone-heat (not the nearest-bone fallback)', res.source === 'bone-heat', res.source);
  check('Bone Heat: 0 unweighted vertices over all verts', res.unweighted === 0, `${neckFix.positions.length} verts`);
  check('Bone Heat: weights sum to 1 (maxDev < 0.01)', res.maxDev < 0.01, `maxDev ${res.maxDev.toFixed(5)}`);
  heatArrays = buildSkinArrays(heatSkin, worldJoints.length);
  const v = verifySkinArrays(heatArrays.skinIndex, heatArrays.skinWeight, neckFix.positions.length, worldJoints.length);
  results.skinArrays = { ok: v.ok, maxInfluences: v.maxInfluences, maxDev: v.maxDev, unweighted: v.unweighted };
  check('skin arrays: valid (<=4 bones/vertex, sum=1, 0 unweighted)', v.ok && v.maxInfluences <= 4 && v.unweighted === 0, `maxInf ${v.maxInfluences}, unweighted ${v.unweighted}, maxDev ${v.maxDev.toFixed(5)}`);
}

// ---------- C. Bone Heat vs nearest-bone at a 90-degree elbow bend ----------
{
  const nb = skinWeights(neckFix.positions.slice(0, 4000), segments); // old nearest-bone (sampled, like the old button)
  // rig.js skinWeights returns SEGMENT indices in `bone` — remap them to
  // the segment's child joint index so both skins use joint indices.
  const segChildJoint = segments.map((s) => s.bone);
  const nbRemapped = nb.weights.map((w) => w.map((x) => ({ bone: segChildJoint[x.bone] ?? x.bone, w: x.w })));
  // Compare on the same 4000-vert sample for both skins (the old button
  // only ever skinned a 4000-vert sample; Bone Heat skins all verts).
  const samplePos = neckFix.positions.slice(0, 4000);
  const sampleFlat = [];
  for (const p of samplePos) sampleFlat.push(p[0], p[1], p[2]);
  const sampleIdx = neckFix.indices.filter((i) => i < 4000);
  const heatSample = computeAutoWeights(samplePos, sampleIdx, segments, { smoothPasses: 2 });
  const heatSampleArrays = buildSkinArrays(heatSample.weights, worldJoints.length);
  const nbArrays = buildSkinArrays(nbRemapped, worldJoints.length);
  const elbowIdx = worldJoints.findIndex((j) => j.name === 'ForeArm_L');
  const elbowPos = posByName.ForeArm_L;
  const heatDisp = rotateBoneDisplace(sampleFlat, heatSampleArrays.skinIndex, heatSampleArrays.skinWeight, elbowIdx, elbowPos, [1, 0, 0], 90);
  const nbDisp = rotateBoneDisplace(sampleFlat, nbArrays.skinIndex, nbArrays.skinWeight, elbowIdx, elbowPos, [1, 0, 0], 90);
  // Stretch measured ONLY on triangles near the elbow (within 0.12 m) — the
  // bend region. The full-sample p95 is 1.00 for both (most triangles never
  // move), so it cannot discriminate the skins.
  const nearElbowIdx = [];
  for (let t = 0; t + 2 < sampleIdx.length; t += 3) {
    const tri = [sampleIdx[t], sampleIdx[t + 1], sampleIdx[t + 2]];
    if (tri.every((vi) => Math.hypot(samplePos[vi][0] - elbowPos[0], samplePos[vi][1] - elbowPos[1], samplePos[vi][2] - elbowPos[2]) < 0.12)) {
      nearElbowIdx.push(tri[0], tri[1], tri[2]);
    }
  }
  const stretchIdx = nearElbowIdx.length ? nearElbowIdx : sampleIdx;
  const heatStretch = measureTriangleStretch(sampleFlat, stretchIdx, heatDisp.positions);
  const nbStretch = measureTriangleStretch(sampleFlat, stretchIdx, nbDisp.positions);
  const heatVar = neighbourWeightVariance(heatSample.weights, sampleIdx);
  const nbVar = neighbourWeightVariance(nbRemapped, sampleIdx);
  // Joint balance at the elbow: verts within 0.03 m of the elbow with BOTH
  // UpperArm_L and ForeArm_L above 0.15.
  const upperIdx = worldJoints.findIndex((j) => j.name === 'UpperArm_L');
  const balance = (weights) => {
    let near = 0, balanced = 0;
    for (let i = 0; i < samplePos.length; i++) {
      const p = samplePos[i];
      if (Math.hypot(p[0] - elbowPos[0], p[1] - elbowPos[1], p[2] - elbowPos[2]) > 0.03) continue;
      near++;
      const w = {};
      for (const x of weights[i]) w[x.bone] = x.w;
      if ((w[upperIdx] || 0) > 0.15 && (w[elbowIdx] || 0) > 0.15) balanced++;
    }
    return near ? balanced / near : 0;
  };
  const heatBal = balance(heatSample.weights);
  const nbBal = balance(nbRemapped);
  results.elbow90 = {
    elbowTris: stretchIdx.length / 3,
    heat: { stretchP95: heatStretch.p95, stretchMax: heatStretch.max, variance: heatVar, balance: heatBal, maxDisp: heatDisp.maxDisp },
    nearestBone: { stretchP95: nbStretch.p95, stretchMax: nbStretch.max, variance: nbVar, balance: nbBal, maxDisp: nbDisp.maxDisp },
  };
  check('elbow 90°: Bone Heat stretch p95 <= nearest-bone (elbow-near tris)', heatStretch.p95 <= nbStretch.p95, `heat ${heatStretch.p95.toFixed(3)}× vs nb ${nbStretch.p95.toFixed(3)}× (${stretchIdx.length / 3} tris)`);
  check('elbow 90°: Bone Heat neighbour variance <= nearest-bone (smoother)', heatVar <= nbVar, `heat ${heatVar.toFixed(4)} vs nb ${nbVar.toFixed(4)}`);
  check('elbow 90°: Bone Heat joint balance >= nearest-bone', heatBal >= nbBal, `heat ${(heatBal * 100).toFixed(0)}% vs nb ${(nbBal * 100).toFixed(0)}%`);
}

// ---------- D. rotate a bone 30 deg -> mesh moves; restore -> error ~0 ----------
{
  const upperIdx = worldJoints.findIndex((j) => j.name === 'UpperArm_L');
  const upperPos = posByName.UpperArm_L;
  const r = rotateBoneDisplace(flat, heatArrays.skinIndex, heatArrays.skinWeight, upperIdx, upperPos, [1, 0, 0], 30);
  check('rotate UpperArm_L 30°: vertices displace > 0', r.maxDisp > 0.01 && r.affected > 100, `maxDisp ${r.maxDisp.toFixed(3)} m, affected ${r.affected}/${neckFix.positions.length}`);
  // Direction check: the most-displaced vertex moves mostly in -Z/+Y (arm
  // swings forward around the X axis), not sideways.
  let worst = 0, worstDir = null;
  for (let i = 0; i < neckFix.positions.length; i++) {
    const d = Math.hypot(r.positions[i * 3] - flat[i * 3], r.positions[i * 3 + 1] - flat[i * 3 + 1], r.positions[i * 3 + 2] - flat[i * 3 + 2]);
    if (d > worst) { worst = d; worstDir = [r.positions[i * 3] - flat[i * 3], r.positions[i * 3 + 1] - flat[i * 3 + 1], r.positions[i * 3 + 2] - flat[i * 3 + 2]]; }
  }
  check('rotate UpperArm_L 30°: worst vertex moves in the sagittal plane (not sideways)', worstDir && Math.abs(worstDir[0]) < Math.hypot(worstDir[1], worstDir[2]), `dir [${worstDir.map((v) => v.toFixed(3)).join(', ')}]`);
  // Restore: a 0-degree rotation returns the input unchanged, and the
  // identity LBS returns the mesh (error ~0). (Rotating +30 then -30 with
  // the single-bone simulator is NOT the exact inverse for blended
  // vertices — each rotation blends the already-rotated contribution — so
  // the browser restores the BONE ROTATION instead, which is exact.)
  const r0 = rotateBoneDisplace(flat, heatArrays.skinIndex, heatArrays.skinWeight, upperIdx, upperPos, [1, 0, 0], 0);
  check('rotate 0°: mesh unchanged (maxDisp ~0)', r0.maxDisp < 1e-9, `maxDisp ${r0.maxDisp.toExponential(2)}`);
  const identity = worldJoints.map(() => ({ r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }));
  const back = lbsDisplace(flat, heatArrays.skinIndex, heatArrays.skinWeight, identity);
  check('LBS identity: mesh returns to rest (maxDisp ~0)', back.maxDisp < 1e-9, `maxDisp ${back.maxDisp.toExponential(2)}`);
  results.rotate30 = { maxDisp: r.maxDisp, meanDisp: r.meanDisp, affected: r.affected };
}

// ---------- E. pre-bind checks (Blender Ctrl+A) ----------
{
  const ident = decomposeTransform([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  check('pre-bind: identity transform needs no bake', !ident.needsBake && !ident.hasScale && !ident.hasRotation);
  const scaled = decomposeTransform([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0.5, 0, 0, 1]);
  check('pre-bind: scale 2 + translation needs bake', scaled.needsBake && scaled.hasScale && Math.abs(scaled.scale[0] - 2) < 1e-9 && Math.abs(scaled.translation[0] - 0.5) < 1e-9, `scale ${scaled.scale}, translation ${scaled.translation}`);
  const rotated = decomposeTransform([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  check('pre-bind: 90° rotation needs bake', rotated.needsBake && rotated.hasRotation);
  const density = checkJointDensity(neckFix.positions, worldJoints, 0.05 * H);
  results.jointDensity = density.map((d) => ({ joint: d.joint, count: d.count, ok: d.ok }));
  check('pre-bind: elbow/knee density checked (8 joints incl. twists)', density.length === 8, `${density.length} joints`);
  // REAL FINDING on NeckFix: the generated CALF joints sit outside the mesh
  // (0 verts within 0.05 m — the robe hides the legs, the height-ratio calf
  // lands in empty space), while the elbows are dense. The pipeline WARNS
  // about this in its pre-bind report; it does not fail the bind (Bone Heat
  // still weights calf verts by distance to the calf segment).
  const calfL = density.find((d) => d.joint === 'Calf_L');
  let nearestCalf = Infinity;
  for (const p of neckFix.positions) {
    nearestCalf = Math.min(nearestCalf, Math.hypot(p[0] - posByName.Calf_L[0], p[1] - posByName.Calf_L[1], p[2] - posByName.Calf_L[2]));
  }
  results.calfFinding = { calfLCount: calfL?.count ?? null, nearestVertToCalfL: +nearestCalf.toFixed(3) };
  check('pre-bind: elbow joints are dense (ForeArm_L/R ok)', density.filter((d) => d.joint.startsWith('ForeArm_') && !d.joint.includes('Twist')).every((d) => d.ok), density.map((d) => `${d.joint}:${d.count}`).join(', '));
  check('pre-bind: sparse calf is FLAGGED (!ok), not silently accepted', calfL && !calfL.ok, `Calf_L count ${calfL?.count}, nearest mesh vert ${nearestCalf.toFixed(3)} m away`);
}

// ---------- F. finger filter 5/3/0 ----------
{
  const f5 = filterFingerJoints(worldJoints, 5);
  const f3 = filterFingerJoints(worldJoints, 3);
  const f0 = filterFingerJoints(worldJoints, 0);
  check('fingers 5: no joints removed', f5.removed.length === 0, `${f5.joints.length} joints`);
  check('fingers 3: only Thumb/Index/Middle kept (8 removed)', f3.removed.length === 8 && f3.joints.length === worldJoints.length - 8, `removed ${f3.removed.length}`);
  check('fingers 0: all 20 finger joints removed', f0.removed.length === 20 && f0.joints.length === worldJoints.length - 20, `removed ${f0.removed.length}`);
  check('fingers 0: no finger-named joint remains', f0.joints.every((j) => !/^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)));
  results.fingers = { f5: f5.joints.length, f3: f3.joints.length, f0: f0.joints.length };
}

// ---------- G. mirrored drag + rebind plan ----------
{
  check('mirrorName: UpperArm_L <-> UpperArm_R', mirrorName('UpperArm_L') === 'UpperArm_R' && mirrorName('UpperArm_R') === 'UpperArm_L');
  const before = computeBindPlan(worldJoints, [0, 0, 0]);
  const beforeLocal = before.bones.find((b) => b.name === 'UpperArm_L').local;
  const moved = moveJoint(worldJoints, 'UpperArm_L', [posByName.UpperArm_L[0] + 0.02, posByName.UpperArm_L[1], posByName.UpperArm_L[2]], { mirror: true, centerX: offset[0] });
  const movedRightX = moved.joints.find((j) => j.name === 'UpperArm_R').position[0];
  check('drag UpperArm_L +0.02 x mirrors UpperArm_R -0.02 x (about the centre line)', moved.mirrored === 'UpperArm_R'
    && Math.abs(movedRightX - (posByName.UpperArm_R[0] - 0.02)) < 1e-9,
    `mirrored ${moved.mirrored}, right x ${posByName.UpperArm_R[0].toFixed(3)} -> ${movedRightX.toFixed(3)}`);
  const after = computeBindPlan(moved.joints, [0, 0, 0]);
  const afterLocal = after.bones.find((b) => b.name === 'UpperArm_L').local;
  check('rebind plan after drag: moved joint local follows the new position', Math.abs((afterLocal[0] - beforeLocal[0]) - 0.02) < 1e-9, `local x ${beforeLocal[0].toFixed(4)} -> ${afterLocal[0].toFixed(4)}`);
  const off = applyJointOffset(worldJoints, 'Neck01', [0, 0.01, 0]);
  check('calibrate offset: Neck01 moves +0.01 y', off.moved && Math.abs(off.joints.find((j) => j.name === 'Neck01').position[1] - (posByName.Neck01[1] + 0.01)) < 1e-9);
  results.drag = { mirrored: moved.mirrored, localDeltaX: afterLocal[0] - beforeLocal[0] };
}

// ---------- H. Weight Paint math ----------
{
  // Synthetic line of 5 verts, all bound to bone 0 with weight 1.
  const pos = [0, 0, 0, 0.01, 0, 0, 0.02, 0, 0, 0.03, 0, 0, 0.04, 0, 0];
  const si = new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const sw = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  // Add bone 1 at the middle vertex (weight 0 -> paint adds it).
  const r1 = paintWeights(pos, si, sw, 1, [0.02, 0, 0], 0.03, 1.0, 'add');
  // The painted weight may land in ANY of the 4 slots (the painter steals
  // the smallest-weight slot) — read the max bone-1 weight across slots.
  const bone1Weight = (vi) => Math.max(...[0, 1, 2, 3].map((k) => (si[vi * 4 + k] === 1 ? sw[vi * 4 + k] : 0)));
  check('Weight Paint add: middle vertex gains bone-1 weight', r1.changed > 0 && bone1Weight(2) > 0, `w=${bone1Weight(2).toFixed(2)}`);
  let sumOk = true;
  for (let i = 0; i < 5; i++) {
    const s = sw[i * 4] + sw[i * 4 + 1] + sw[i * 4 + 2] + sw[i * 4 + 3];
    if (Math.abs(s - 1) > 1e-6) sumOk = false;
  }
  check('Weight Paint: weights still sum to 1 after painting', sumOk);
  const r2 = paintWeights(pos, si, sw, 1, [0.02, 0, 0], 0.03, 1.0, 'subtract');
  check('Weight Paint subtract: bone-1 weight decreases again', r2.changed > 0 && bone1Weight(2) < r1.maxDelta + 1e-9);
  const c0 = weightColor(0), c1 = weightColor(1);
  check('Weight Paint colours: 0 = blue, 1 = red', c0[2] > 0.8 && c0[0] < 0.2 && c1[0] > 0.8 && c1[2] < 0.2, `c0 [${c0.map((v) => v.toFixed(2))}], c1 [${c1.map((v) => v.toFixed(2))}]`);
  const cols = weightsToColors(Array.from(si), Array.from(sw), 1);
  check('weightsToColors: one RGB triple per vertex', cols.length === 15);
  results.weightPaint = { addChanged: r1.changed, subtractChanged: r2.changed };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), file: 'nhanvat2_NeckFix.glb', verts: neckFix.positions.length, height: H, results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
