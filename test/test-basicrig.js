// test-basicrig.js — Basic Rig page (tools/basicrig.html) Node harness.
// Tests the PURE modules (no THREE, no DOM) + Step-1 checks on the real
// nv2 GLBs (read-only, ~/workspace/nhanvat23) + a real CMU BVH clip.
// Run: node test/test-basicrig.js — writes test/test-basicrig.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRig, skinWeights, checkNeckHeadGeometry } from '../js/rig.js';
import { computeNeckAutofix } from '../js/neck-autofix.js';
import { measureTestRig } from '../js/testrig-measure.js';
import { scoreTestRig, TEST_RIG_PASS } from '../js/testrig.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { solveTwoBoneIK, ikEndError, anyPerpendicular } from '../js/basicrig-ik.js';
import {
  boneHeatWeights, boneHeatWeightsChunked, normalizeWeights, smoothWeightsOnce, buildAdjacency,
  paintWeights, smoothPaintWeights, weightsMaxDiff, weightColor,
} from '../js/basicrig-weights.js';
import {
  overallPercent, estimateETA, formatElapsed, formatETA, clampPercent,
} from '../js/basicrig-progress.js';
import {
  sampleTrack, samplePose, twoKeyframePose, poseDuration, poseKeyframeCount,
} from '../js/basicrig-keys.js';
import {
  bakeCheck, rigWorldPositions, rigSegments, topologyCounts, classifyPose,
  MIN_JOINT_VERTS,
} from '../js/basicrig-prepare.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const BVH = path.resolve(process.env.HOME, 'workspace/motion-clips/cmu-12/02_01.bvh');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-basicrig.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

// ---------- analyze one GLB: world positions + indices + bbox ----------
function analyzeGLB(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  gltf.json.nodes.forEach((node, ni) => {
    if (node.mesh == null) return;
    const world = worlds[ni];
    if (!world) return;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const base = positions.length;
      for (let i = 0; i < pos.count; i++) {
        positions.push(applyMat(world, [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      }
      if (prim.indices != null) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(idx.data[i] + base);
      } else {
        for (let i = 0; i < pos.count; i += 3) indices.push(base + i, base + i + 1, base + i + 2);
      }
    }
  });
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { positions, indices, bbox: { min, max }, height: max[1] - min[1],
    verts: positions.length, tris: indices.length / 3 };
}

// ================= 1. TWO-BONE IK =================
{
  const root = [0, 1, 0], mid = [0, 0.6, 0], end = [0, 0.2, 0]; // L1 = L2 = 0.4
  const poleBack = [0, 0, -1];
  const r = solveTwoBoneIK(root, mid, end, [0.5, 0.7, 0], poleBack);
  check('ik: reachable target -> end error < 1mm', r.reachable && ikEndError(r, [0.5, 0.7, 0]) < 0.001,
    `err=${ikEndError(r, [0.5, 0.7, 0]).toExponential(2)} m`);
  check('ik: solved segments keep bone lengths', approx(Math.hypot(...r.midPos.map((v, i) => v - root[i])), 0.4, 1e-9)
    && approx(Math.hypot(...r.endPos.map((v, i) => v - r.midPos[i])), 0.4, 1e-9),
    `L1=${Math.hypot(...r.midPos.map((v, i) => v - root[i])).toFixed(6)} L2=${Math.hypot(...r.endPos.map((v, i) => v - r.midPos[i])).toFixed(6)}`);
  check('ik: pole backward -> elbow bends backward (z < 0)', r.midPos[2] < 0, `midZ=${r.midPos[2].toFixed(3)}`);
  const r2 = solveTwoBoneIK(root, mid, end, [0.5, 0.7, 0], [0, 0, 1]);
  check('ik: pole forward -> elbow bends forward (z > 0)', r2.midPos[2] > 0, `midZ=${r2.midPos[2].toFixed(3)}`);
  check('ik: bent chain has interior angle < 180 deg', r.bendAngle < Math.PI, `${(r.bendAngle * 180 / Math.PI).toFixed(1)} deg`);
  const r3 = solveTwoBoneIK(root, mid, end, [2, 1, 0], poleBack);
  check('ik: unreachable target -> straight, reachable=false',
    !r3.reachable && approx(Math.hypot(...r3.endPos.map((v, i) => v - root[i])), 0.8, 1e-9),
    `endDist=${Math.hypot(...r3.endPos.map((v, i) => v - root[i])).toFixed(3)} (L1+L2=0.8)`);
  check('ik: unreachable end error is the overshoot distance',
    approx(ikEndError(r3, [2, 1, 0]), 2 - 0.8, 1e-9), `err=${ikEndError(r3, [2, 1, 0]).toFixed(3)}`);
  const r4 = solveTwoBoneIK(root, mid, end, [0.1, 0.9, 0.3], [0, 0, 1]);
  check('ik: 3D target -> end error < 1mm', r4.reachable && ikEndError(r4, [0.1, 0.9, 0.3]) < 0.001,
    `err=${ikEndError(r4, [0.1, 0.9, 0.3]).toExponential(2)} m`);
  const r5 = solveTwoBoneIK(root, mid, end, [0, 1, 0], poleBack);
  check('ik: target == root -> finite, no NaN',
    r5.midPos.every(Number.isFinite) && r5.endPos.every(Number.isFinite));
  const r6 = solveTwoBoneIK(root, root, end, [0.5, 0.7, 0], poleBack);
  check('ik: zero-length bone -> unreachable + reason', !r6.reachable && r6.reason === 'zero-length bone');
  const perp = anyPerpendicular([0, 1, 0]);
  check('ik: anyPerpendicular is unit + orthogonal',
    approx(Math.hypot(...perp), 1, 1e-9) && approx(perp[0] * 0 + perp[1] * 1 + perp[2] * 0, 0, 1e-9));
}

// ================= 2. BONE HEAT WEIGHTS =================
{
  // Two segments sharing the elbow point (0, 0.6, 0).
  const segs = [
    { a: [0, 0.8, 0], b: [0, 0.6, 0] }, // upper arm
    { a: [0, 0.6, 0], b: [0, 0.4, 0] }, // forearm
    { a: [0, 0.52, 0], b: [0, 0.28, 0] }, // thigh (far away)
  ];
  const elbowVert = [[0, 0.6, 0]];
  const r = boneHeatWeights(elbowVert, segs, null, { height: 1, sigma: 0.08, passes: 0 });
  const w0 = r.weights[0].find((e) => e.bone === 0)?.w || 0;
  const w1 = r.weights[0].find((e) => e.bone === 1)?.w || 0;
  check('boneheat: elbow vertex split ~evenly between 2 adjacent bones',
    Math.abs(w0 - 0.5) < 0.1 && Math.abs(w1 - 0.5) < 0.1, `upper=${w0.toFixed(3)} fore=${w1.toFixed(3)}`);
  const nearUpper = boneHeatWeights([[0, 0.79, 0]], segs, null, { height: 1, sigma: 0.08, passes: 0 });
  const wu = nearUpper.weights[0].find((e) => e.bone === 0)?.w || 0;
  check('boneheat: vertex near upper arm only -> dominant weight > 0.9', wu > 0.9, `w=${wu.toFixed(3)}`);

  // Grid of verts along a line crossing the elbow (x = 0.02, y from 0.85 to 0.35).
  const grid = [];
  for (let i = 0; i <= 20; i++) grid.push([0.02, 0.85 - i * 0.025, 0]);
  const idx = [];
  for (let i = 0; i < 20; i++) { idx.push(i, i + 1, i + 1); } // degenerate tris only for adjacency
  const raw = boneHeatWeights(grid, segs, null, { height: 1, sigma: 0.08, passes: 0 });
  check('boneheat: all weights sum to 1 (maxDev < 1e-9)', raw.maxDev < 1e-9, `maxDev=${raw.maxDev.toExponential(2)}`);
  check('boneheat: 0 unweighted vertices', raw.unweighted === 0);
  check('boneheat: max 4 bones per vertex', raw.weights.every((w) => w.length <= 4));
  const jumpOf = (ws) => {
    let m = 0;
    for (let i = 0; i + 1 < ws.length; i++) {
      const a = ws[i].find((e) => e.bone === 0)?.w || 0;
      const b = ws[i + 1].find((e) => e.bone === 0)?.w || 0;
      m = Math.max(m, Math.abs(a - b));
    }
    return m;
  };
  const jumpRaw = jumpOf(raw.weights);
  // Real triangle adjacency along the line: connect consecutive verts.
  const triIdx = [];
  for (let i = 0; i + 1 < grid.length; i++) triIdx.push(i, i + 1, i + 1);
  const adj = buildAdjacency(triIdx, grid.length);
  check('boneheat: adjacency built from triangles', adj[10].includes(9) && adj[10].includes(11));
  const smoothed = smoothWeightsOnce(raw.weights, adj);
  const jumpSmooth = jumpOf(smoothed);
  check('boneheat: Laplacian smoothing does not increase neighbour jump',
    jumpSmooth <= jumpRaw + 1e-12, `raw=${jumpRaw.toFixed(3)} smooth=${jumpSmooth.toFixed(3)}`);
  // Compare with nearest-bone skinWeights on the same grid.
  const nb = skinWeights(grid, segs.map((s) => ({ a: s.a, b: s.b })));
  const nbW = nb.weights.map((w) => w.map((e) => ({ bone: e.bone, w: e.w })));
  const diff = weightsMaxDiff(raw.weights, nbW);
  const jumpNB = jumpOf(nbW);
  check('boneheat: differs from nearest-bone (it is a different algorithm)',
    diff > 0.05 && diff <= 1, `maxDiff=${diff.toFixed(3)}`);
  check('boneheat: smoother across the elbow than nearest-bone',
    jumpSmooth < jumpNB, `boneheat jump=${jumpSmooth.toFixed(3)} nearest jump=${jumpNB.toFixed(3)}`);
  results.boneHeatVsNearest = { maxDiff: +diff.toFixed(3), jumpBoneHeat: +jumpSmooth.toFixed(3), jumpNearest: +jumpNB.toFixed(3) };
  // Paint: add +0.5 to bone 0 on the ELBOW vertex (index 10, y = 0.60 —
  // shared ~50/50, so the Add brush has room to raise it; vertex 0 is
  // already 1.000 for bone 0 and cannot go higher).
  const painted = paintWeights(raw.weights, [10], 0, 0.5);
  const pw = painted[10].find((e) => e.bone === 0)?.w || 0;
  const rw = raw.weights[10].find((e) => e.bone === 0)?.w || 0;
  check('paint: Add brush raises the bone weight, sum stays 1',
    pw > rw && Math.abs(painted[10].reduce((s, e) => s + e.w, 0) - 1) < 1e-9,
    `before=${rw.toFixed(3)} after=${pw.toFixed(3)}`);
  const painted2 = paintWeights(raw.weights, [10], 0, -5);
  check('paint: Subtract brush clamps weight at >= 0',
    (painted2[10].find((e) => e.bone === 0)?.w ?? 0) >= 0);
  const sp = smoothPaintWeights(raw.weights, [10], adj);
  check('paint: Smooth brush returns valid weights summing to 1',
    Math.abs(sp[10].reduce((s, e) => s + e.w, 0) - 1) < 1e-9);
  check('paint: weightColor(1)=red, weightColor(0)=blue, weightColor(0.5)=green',
    JSON.stringify(weightColor(1)) === JSON.stringify([1, 0, 0])
    && JSON.stringify(weightColor(0)) === JSON.stringify([0, 0, 1])
    && JSON.stringify(weightColor(0.5)) === JSON.stringify([0, 1, 0]));
  const normed = normalizeWeights([[{ bone: 0, w: 2 }, { bone: 1, w: 2 }, { bone: 2, w: 0 }]]);
  check('weights: normalizeWeights rescales to sum 1',
    approx(normed[0].reduce((s, e) => s + e.w, 0), 1, 1e-12));
}

// ================= 3. KEYFRAME INTERPOLATION =================
{
  const keys = [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 90, ease: 'linear' }];
  check('keys: linear 0->90 at midpoint = 45', sampleTrack(keys, 1) === 45, `v=${sampleTrack(keys, 1)}`);
  const smooth = [{ t: 0, v: 0, ease: 'smooth' }, { t: 2, v: 90, ease: 'linear' }];
  check('keys: smooth at u=0.25 -> 90*smoothstep(0.25)=14.0625',
    approx(sampleTrack(smooth, 0.5), 14.0625, 1e-9), `v=${sampleTrack(smooth, 0.5)}`);
  check('keys: smooth at midpoint = 45 (smoothstep(0.5)=0.5)',
    approx(sampleTrack(smooth, 1), 45, 1e-9));
  const step = [{ t: 0, v: 10, ease: 'step' }, { t: 2, v: 90, ease: 'linear' }];
  check('keys: step holds the start value until the next key', sampleTrack(step, 1.5) === 10);
  check('keys: before first key -> first value', sampleTrack(keys, -1) === 0);
  check('keys: after last key -> last value', sampleTrack(keys, 5) === 90);
  check('keys: single key -> its value', sampleTrack([{ t: 3, v: 7 }], 99) === 7);
  check('keys: empty track -> null', sampleTrack([], 1) === null);
  const arr = [{ t: 0, v: [0, 0, 0], ease: 'linear' }, { t: 1, v: [90, 0, 30], ease: 'linear' }];
  const mid = sampleTrack(arr, 0.5);
  check('keys: array values interpolate per component',
    approx(mid[0], 45) && approx(mid[1], 0) && approx(mid[2], 15), `v=[${mid}]`);
  const pose = twoKeyframePose('UpperArm_L', [0, 0, 0], [0, 0, 90], 2);
  check('keys: twoKeyframePose starts at startRot', JSON.stringify(samplePose(pose, 0).UpperArm_L.rot) === JSON.stringify([0, 0, 0]));
  check('keys: twoKeyframePose ends at endRot', JSON.stringify(samplePose(pose, 2).UpperArm_L.rot) === JSON.stringify([0, 0, 90]));
  check('keys: twoKeyframePose midpoint = 45 deg',
    approx(samplePose(pose, 1).UpperArm_L.rot[2], 45, 1e-9));
  check('keys: poseDuration = last key time', poseDuration(pose) === 2);
  check('keys: poseKeyframeCount counts pos+rot keys', poseKeyframeCount(pose) === 2);
}

// Evenly sample up to `cap` positions (like js/import.js analyzeCharacter):
// slicing the first N vertices in file order only covers the first mesh
// part, which misses the neck/head entirely.
function sampledPositions(positions, cap = 4000) {
  const step = Math.max(1, Math.floor(positions.length / cap));
  const out = [];
  for (let i = 0; i < positions.length; i += step) out.push(positions[i]);
  return out;
}

// ================= 4. STEP 1 ON REAL GLBs =================
const f3 = analyzeGLB(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const f1 = analyzeGLB(path.join(NV2, 'nhanvat2_1.glb'));
{
  check('step1: file3 parses (verts/tris/height sane)',
    f3.verts > 10000 && f3.tris > 10000 && f3.height > 0.9 && f3.height < 1.1,
    `verts=${f3.verts} tris=${Math.round(f3.tris)} height=${f3.height.toFixed(3)}`);
  check('step1: file1 parses (verts/tris/height sane)',
    f1.verts > 10000 && f1.tris > 10000 && f1.height > 0.9 && f1.height < 1.1,
    `verts=${f1.verts} tris=${Math.round(f1.tris)} height=${f1.height.toFixed(3)}`);
  const neck1 = checkNeckHeadGeometry(sampledPositions(f1.positions), f1.height);
  check('step1: file1 neck check FAILS (exact real error, 0 verts)',
    !neck1.usable && neck1.neck.max === 0, `neck counts=[${neck1.neck.counts}]`);
  const neck3 = checkNeckHeadGeometry(sampledPositions(f3.positions), f3.height);
  check('step1: file3 neck check passes', neck3.usable, `neck max=${neck3.neck.max} head max=${neck3.head.max}`);
  const fix1 = computeNeckAutofix(sampledPositions(f1.positions), f1.height);
  check('step1: neck autofix on file1 succeeds, every check point >= 50 verts',
    fix1.status === 'ok' && fix1.ok && fix1.minCount >= 50,
    `status=${fix1.status} minCount=${fix1.minCount} addedVerts=${fix1.addedVerts}`);
  const fix3 = computeNeckAutofix(sampledPositions(f3.positions), f3.height);
  check('step1: neck autofix on file3 is a no-op (already usable)', fix3.status === 'already-usable');
  const rig = generateRig('standard64', 1);
  check('step1: generateRig standard64 = 64 joints', rig.jointCount === 64 && rig.joints.length === 64);
  const nameSet = new Set(rig.joints.map((j) => j.name));
  const badParents = rig.joints.filter((j) => j.parent && !nameSet.has(j.parent));
  check('step1: every joint parent resolves', badParents.length === 0);
  const seen = new Map();
  let dupPairs = 0;
  for (const j of rig.joints) {
    const k = j.position.map((v) => v.toFixed(6)).join(',');
    if (seen.has(k)) dupPairs++;
    seen.set(k, j.name);
  }
  check('step1: at most the known Root/Pelvis coincidence shares a position',
    dupPairs <= 1, `duplicate-position joints=${dupPairs}`);
  const world3 = rigWorldPositions(rig, f3.bbox);
  const inside = rig.joints.filter((j) => {
    const p = world3[j.name];
    return p[0] >= f3.bbox.min[0] - 0.001 && p[0] <= f3.bbox.max[0] + 0.001
      && p[1] >= f3.bbox.min[1] - 0.001 && p[1] <= f3.bbox.max[1] + 0.001
      && p[2] >= f3.bbox.min[2] - 0.001 && p[2] <= f3.bbox.max[2] + 0.001;
  }).length;
  check('step1: all 64 generated joints lie inside the file3 mesh bbox', inside === 64, `${inside}/64`);
  const topo3 = topologyCounts(f3.positions, rig, f3.bbox, f3.height);
  check(`step1: file3 joint topology ok (elbow/knee >= ${MIN_JOINT_VERTS} verts)`,
    topo3.ok, `elbow=${topo3.elbow} knee=${topo3.knee}`);
  const topo1 = topologyCounts(f1.positions, rig, f1.bbox, f1.height);
  check('step1: file1 joint topology measured (numbers recorded)', topo1.elbow >= 0 && topo1.knee >= 0,
    `elbow=${topo1.elbow} knee=${topo1.knee}`);
  const pose3 = classifyPose(f3.positions, f3.height, f3.bbox);
  const pose1 = classifyPose(f1.positions, f1.height, f1.bbox);
  check('step1: pose classifier returns a label + angle on real files',
    ['T', 'A', 'arms-down', 'unknown'].includes(pose3.pose) && typeof pose3.angleDeg === 'number'
    && ['T', 'A', 'arms-down', 'unknown'].includes(pose1.pose) && typeof pose1.angleDeg === 'number',
    `file3=${pose3.pose} ${pose3.angleDeg} deg; file1=${pose1.pose} ${pose1.angleDeg} deg`);
  // Synthetic T / A poses: torso column + arms (dense: 26 points per arm
  // so the classifier sees >= 10 arm verts; 3 z-offsets per step so even a
  // barely-spread hanging arm yields enough measurable verts).
  const synth = (armAngleDeg) => {
    const pts = [];
    for (let y = 0.1; y <= 1.0; y += 0.05) pts.push([0, y, 0]);
    const a = armAngleDeg * Math.PI / 180; // from straight down
    for (let s = -1; s <= 1; s += 2) {
      for (let d = 0.05; d <= 0.45; d += 0.01) {
        for (const z of [-0.02, 0, 0.02]) {
          pts.push([s * Math.sin(a) * d, 0.78 - Math.cos(a) * d, z]);
        }
      }
    }
    return pts;
  };
  const bboxSynth = { min: [-0.3, 0, -0.2], max: [0.3, 1.0, 0.2] };
  check('step1: synthetic T-pose (arms 90 deg) classifies as T',
    classifyPose(synth(90), 1, bboxSynth).pose === 'T');
  check('step1: synthetic A-pose (arms 45 deg) classifies as A',
    classifyPose(synth(45), 1, bboxSynth).pose === 'A');
  // 'arms-down' only triggers for a 20-25 deg spread: below ~20 deg the
  // arm never clears |x| > 0.12H inside the measurement band, so a flush
  // hanging arm honestly reports 'unknown' (see next check).
  check('step1: synthetic hanging arms (23 deg) classify as arms-down',
    classifyPose(synth(23), 1, bboxSynth).pose === 'arms-down',
    `got ${classifyPose(synth(23), 1, bboxSynth).pose}`);
  check('step1: synthetic flush-hanging arms (5 deg) honestly report unknown',
    classifyPose(synth(5), 1, bboxSynth).pose === 'unknown',
    'arms flush to the torso cannot be told apart from the torso by this heuristic');
  const bakeOk = bakeCheck([1, 1, 1], [0, 0, 0]);
  const bakeNeed = bakeCheck([2, 1, 1], [0, 0.5, 0]);
  check('step1: bakeCheck clean transform -> no bake needed', !bakeOk.needsBake);
  check('step1: bakeCheck scaled/rotated transform -> bake needed', bakeNeed.needsBake);
  const segs = rigSegments(rig, world3);
  check('step1: rigSegments = one segment per joint, all finite',
    segs.length === 64 && segs.every((s) => [...s.a, ...s.b].every(Number.isFinite)));
  results.step1 = {
    file3: { verts: f3.verts, tris: Math.round(f3.tris), height: +f3.height.toFixed(3),
      neck: neck3.neck.counts, topology: { elbow: topo3.elbow, knee: topo3.knee }, pose: pose3 },
    file1: { verts: f1.verts, tris: Math.round(f1.tris), height: +f1.height.toFixed(3),
      neckBefore: neck1.neck.counts, neckFix: { status: fix1.status, minCount: fix1.minCount, addedVerts: fix1.addedVerts },
      topology: { elbow: topo1.elbow, knee: topo1.knee }, pose: pose1 },
  };
}

// ================= 5. BVH IMPORT (real CMU clip) =================
{
  const text = fs.readFileSync(BVH, 'utf8');
  const parsed = parseBVH(text, '02_01.bvh');
  const clip = parsed.parsed.animations[0];
  check('bvh: real CMU 02_01 parses with tracks + duration ~2.87s',
    clip.tracks.length > 0 && Math.abs(clip.duration - 2.87) < 0.05,
    `tracks=${clip.tracks.length} duration=${clip.duration.toFixed(2)}s`);
  check('bvh: source bones include Hips', parsed.parsed.sourceBones.includes('Hips'));
  check('bvh: first track is a quaternion track',
    clip.tracks[0].name.endsWith('.quaternion') && clip.tracks[0].times.length > 10);
  let threw = false;
  try { parseBVH('', 'empty.bvh'); } catch { threw = true; }
  check('bvh: empty file throws', threw);
  results.bvh = { file: '02_01.bvh', tracks: clip.tracks.length, duration: +clip.duration.toFixed(2),
    bones: parsed.parsed.sourceBones.length };
}

// ================= 6. TEST RIG SMOKE (Bone Heat skin on file3) =================
{
  const rig = generateRig('standard64', f3.height);
  const world = rigWorldPositions(rig, f3.bbox);
  const segs = rigSegments(rig, world);
  const bh = boneHeatWeights(f3.positions, segs, f3.indices, { height: f3.height, sigma: 0.08 * f3.height, passes: 2 });
  const names = rig.joints.map((j) => j.name);
  const n = f3.positions.length;
  const skinJoints = new Float32Array(n * 4);
  const skinWeightsArr = new Float32Array(n * 4);
  bh.weights.forEach((w, vi) => {
    w.forEach((e, k) => { skinJoints[vi * 4 + k] = e.bone; skinWeightsArr[vi * 4 + k] = e.w; });
  });
  const flat = new Float64Array(n * 3);
  f3.positions.forEach((p, i) => { flat[i * 3] = p[0]; flat[i * 3 + 1] = p[1]; flat[i * 3 + 2] = p[2]; });
  const jointPositions = {};
  for (const j of rig.joints) jointPositions[j.name] = world[j.name];
  const posesOf = (m) => (m.poseChecks && typeof m.poseChecks.passed === 'number' ? m.poseChecks.passed : null);
  const m = measureTestRig({ positions: Array.from(flat), indices: f3.indices,
    jointPositions, jointNames: names, height: f3.height, feetMinY: f3.bbox.min[1],
    skinJoints, skinWeights: skinWeightsArr });
  const s = scoreTestRig(m);
  check('testrig: Bone Heat skin measures a score 0..100 (not null)',
    typeof s.score === 'number' && s.score >= 0 && s.score <= 100,
    `score=${s.score} poses=${posesOf(m) ?? '?'}/14 (pass bar ${TEST_RIG_PASS})`);
  check('testrig: Bone Heat skin has 0 unweighted verts', bh.unweighted === 0);
  // Nearest-bone comparison on the same mesh.
  const nb = skinWeights(f3.positions, segs.map((s) => ({ a: s.a, b: s.b })));
  const nbJ = new Float32Array(n * 4), nbW = new Float32Array(n * 4);
  nb.weights.forEach((w, vi) => {
    w.forEach((e, k) => { nbJ[vi * 4 + k] = e.bone; nbW[vi * 4 + k] = e.w; });
  });
  const m2 = measureTestRig({ positions: Array.from(flat), indices: f3.indices,
    jointPositions, jointNames: names, height: f3.height, feetMinY: f3.bbox.min[1],
    skinJoints: nbJ, skinWeights: nbW });
  const s2 = scoreTestRig(m2);
  check('testrig: nearest-bone skin also measures a score (comparison baseline)',
    typeof s2.score === 'number', `score=${s2.score}`);
  const m3 = measureTestRig({ positions: Array.from(flat), indices: f3.indices,
    jointPositions, jointNames: names, height: f3.height, feetMinY: f3.bbox.min[1] });
  const s3 = scoreTestRig(m3);
  check('testrig: no skin at all still returns a score (unmeasured, not a crash)',
    typeof s3.score === 'number', `score=${s3.score}`);
  results.testRig = {
    boneHeat: { score: s.score, poses: posesOf(m) },
    nearestBone: { score: s2.score, poses: posesOf(m2) },
    noSkin: { score: s3.score },
    boneHeatUnweighted: bh.unweighted, boneHeatMaxDev: bh.maxDev,
  };
}

// ================= 7. PROGRESS BAR (pure math + chunked Bone Heat + cancel) =================
{
  check('progress: overall % at step start is 0', overallPercent(0, 0, 6) === 0);
  check('progress: step 3/6 at 50% -> 41.67%',
    approx(overallPercent(2, 0.5, 6), 41.6667, 0.01), `got=${overallPercent(2, 0.5, 6).toFixed(2)}`);
  check('progress: all steps done -> 100%', overallPercent(6, 0, 6) === 100);
  check('progress: single-step op at half -> 50%', overallPercent(0, 0.5, 1) === 50);
  check('progress: % clamps to 0..100',
    overallPercent(7, 0, 6) === 100 && overallPercent(-1, -1, 6) === 0);
  check('progress: ETA from a real rate (20k/40k in 2s -> ~2s left)',
    approx(estimateETA(20000, 40000, 2000), 2, 1e-9), `got=${estimateETA(20000, 40000, 2000)}`);
  check('progress: ETA is null with no rate yet (done=0)', estimateETA(0, 40000, 2000) === null);
  check('progress: ETA is null with no elapsed time', estimateETA(100, 40000, 0) === null);
  check('progress: ETA is 0 when done', estimateETA(40000, 40000, 2000) === 0);
  check('progress: formatElapsed < 60s', formatElapsed(12300) === '12.3 s');
  check('progress: formatElapsed >= 60s', formatElapsed(65000) === '1:05');
  check('progress: formatETA null -> empty string (ETA never invented)', formatETA(null) === '');
  check('progress: formatETA seconds', formatETA(12.4) === 'còn ~12 s');
  check('progress: clampPercent', clampPercent(150) === 100 && clampPercent(-5) === 0 && clampPercent(NaN) === 0);

  // Chunked Bone Heat must match the sync version exactly (same math).
  const segs = [
    { a: [0, 0.8, 0], b: [0, 0.6, 0] },
    { a: [0, 0.6, 0], b: [0, 0.4, 0] },
    { a: [0, 0.52, 0], b: [0, 0.28, 0] },
  ];
  const grid = [];
  for (let i = 0; i <= 20; i++) grid.push([0.02, 0.85 - i * 0.025, 0]);
  const triIdx = [];
  for (let i = 0; i + 1 < grid.length; i++) triIdx.push(i, i + 1, i + 1);
  const sync = boneHeatWeights(grid, segs, triIdx, { height: 1, sigma: 0.08, passes: 2 });
  const events = [];
  const chunked = await boneHeatWeightsChunked(grid, segs, triIdx, {
    height: 1, sigma: 0.08, passes: 2, batch: 5,
    onProgress: (e) => events.push({ ...e }),
  });
  const chunkDiff = weightsMaxDiff(sync.weights, chunked.weights);
  check('progress: chunked Bone Heat is not cancelled', chunked.cancelled === false);
  check('progress: chunked result matches sync (maxDiff < 1e-9)', chunkDiff < 1e-9, `maxDiff=${chunkDiff.toExponential(2)}`);
  check('progress: chunked unweighted + maxDev match sync',
    chunked.unweighted === sync.unweighted && approx(chunked.maxDev, sync.maxDev, 1e-12));
  check('progress: progress events start at 0 and end at total',
    events.length > 0 && events[0].done === 0 && events[events.length - 1].done === events[events.length - 1].total,
    `events=${events.length} first=${events[0]?.done} last=${events[events.length - 1]?.done}/${events[events.length - 1]?.total}`);
  check('progress: progress done is monotonic non-decreasing',
    events.every((e, i) => i === 0 || e.done >= events[i - 1].done));
  check('progress: progress total = verts + verts*passes',
    events[events.length - 1].total === grid.length + grid.length * 2,
    `total=${events[events.length - 1]?.total} expected=${grid.length + grid.length * 2}`);
  const phaseOrder = { start: 0, falloff: 1, smooth: 2, done: 3 };
  check('progress: progress phases in order (start, falloff, smooth, done)',
    events.every((e, i) => i === 0 || phaseOrder[e.phase] >= phaseOrder[events[i - 1].phase]) &&
    events[0].phase === 'start' && events[events.length - 1].phase === 'done',
    `phases=${[...new Set(events.map((e) => e.phase))].join(',')}`);
  // Cancel: the flag flips after 2 batch checks -> aborts early, no weights.
  let calls = 0;
  const cancelled = await boneHeatWeightsChunked(grid, segs, triIdx, {
    height: 1, sigma: 0.08, passes: 2, batch: 5,
    isCancelled: () => ++calls > 2,
  });
  check('progress: cancel mid-way returns cancelled=true with no weights',
    cancelled.cancelled === true && !cancelled.weights);
  check('progress: cancel stops early (done < total)',
    cancelled.done < cancelled.total, `done=${cancelled.done} total=${cancelled.total}`);
  results.progress = {
    events: events.length, chunkedMaxDiff: +chunkDiff.toExponential(2),
    cancelDone: cancelled.done, cancelTotal: cancelled.total,
  };
}

results.generatedAt = new Date().toISOString();
results.note = 'Basic Rig page pure modules: two-bone IK, Bone Heat automatic '
  + 'weights, keyframe interpolation, Step-1 prepare checks, BVH parse, '
  + 'Test Rig smoke on real nv2 files (read-only).';
fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
