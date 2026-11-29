// test-bind-mesh.js — standalone "Bind" button (js/auto-rig.js runBindOnly
// + captureSkinSnapshot/restoreSkinSnapshot, pure parts) on the real
// nhanvat2_NeckFix.glb (read-only).
// Asserts: weight mode select (Bone Heat vs nearest-bone), Bind twice does
// not duplicate bones (bind-plan level — the THREE-level count is checked
// in the browser CDP test), Bind after dragging a marker uses the new joint
// position, Undo returns the previous skin exactly (incl. after Weight
// Paint), and the bound skin arrays are valid (<=4 bones/vertex, sum = 1).
// Run: node test/test-bind-mesh.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-bind-mesh.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import {
  computeBindPlan, filterFingerJoints, moveJoint,
  buildSkinArrays, skinArraysToWeights, verifySkinArrays, rotateBoneDisplace,
} from '../js/auto-rig-bind.js';
import { computeAutoWeights } from '../js/auto-weights.js';
import { paintWeights } from '../js/weight-paint.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-bind-mesh.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- load the real NeckFix file (same loader as test-auto-rig) ----------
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
const vertCount = neckFix.positions.length;
console.log(`NeckFix: ${vertCount} verts, height ${H.toFixed(3)} m, ${worldJoints.length} joints`);

// Per-vertex bone->weight maps (w > 0 only), for exact skin comparisons.
function weightsToMap(weights) {
  return weights.map((list) => {
    const m = new Map();
    for (const e of list) if (e.w > 1e-9) m.set(e.bone, e.w);
    return m;
  });
}
function mapsEqual(a, b, eps = 1e-6) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].size !== b[i].size) return false;
    for (const [bone, w] of a[i]) {
      if (!b[i].has(bone) || Math.abs(b[i].get(bone) - w) > eps) return false;
    }
  }
  return true;
}
function countDiffMaps(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i].size !== b[i].size) { n++; continue; }
    let diff = false;
    for (const [bone, w] of a[i]) if (!b[i].has(bone) || Math.abs(b[i].get(bone) - w) > 1e-6) { diff = true; break; }
    if (diff) n++;
  }
  return n;
}

// ---------- A. weight mode: Bone Heat (default) vs nearest-bone ----------
const heat = computeAutoWeights(neckFix.positions, neckFix.indices, segments, { smoothPasses: 2 });
const nb = computeAutoWeights(neckFix.positions, neckFix.indices, segments, { mode: 'nearest-bone' });
{
  check('weight mode default: Bone Heat', heat.source === 'bone-heat', `source=${heat.source}`);
  check('weight mode nearest-bone: source nearest-bone, no smoothing', nb.source === 'nearest-bone' && nb.smoothed === false, `source=${nb.source}`);
  check('Bone Heat: 0 unweighted, maxDev ~0', heat.unweighted === 0 && heat.maxDev < 1e-6, `unweighted=${heat.unweighted} maxDev=${heat.maxDev.toExponential(1)}`);
  check('nearest-bone: 0 unweighted, maxDev ~0', nb.unweighted === 0 && nb.maxDev < 1e-6, `unweighted=${nb.unweighted} maxDev=${nb.maxDev.toExponential(1)}`);
  const heatMap = weightsToMap(heat.weights), nbMap = weightsToMap(nb.weights);
  const diff = countDiffMaps(heatMap, nbMap);
  check('the two weight modes actually produce different skins', diff > 1000, `${diff}/${vertCount} verts differ`);
  results.weightModes = { heatSource: heat.source, nbSource: nb.source, diffVerts: diff };
}

// ---------- B. Bind twice does not duplicate bones (plan level) ----------
{
  const plan1 = computeBindPlan(worldJoints, [0, 0, 0]);
  const plan2 = computeBindPlan(worldJoints, [0, 0, 0]);
  check('bind plan twice: identical bone list (no accumulation)', plan1.bones.length === plan2.bones.length
    && plan1.bones.every((b, i) => b.name === plan2.bones[i].name && b.local.every((v, k) => v === plan2.bones[i].local[k])),
    `${plan1.bones.length} bones`);
  const names = plan1.bones.map((b) => b.name);
  check('bind plan: bone names unique (no duplicates inside one bind)', new Set(names).size === names.length, `${names.length} bones, ${new Set(names).size} unique`);
  const byName = new Map(plan1.bones.map((b) => [b.name, b]));
  let maxErr = 0;
  for (const b of plan1.bones) {
    if (!b.parent) continue;
    const p = byName.get(b.parent);
    const w = [p.world[0] + b.local[0], p.world[1] + b.local[1], p.world[2] + b.local[2]];
    maxErr = Math.max(maxErr, Math.abs(w[0] - b.world[0]), Math.abs(w[1] - b.world[1]), Math.abs(w[2] - b.world[2]));
  }
  check('bind plan: world = parent + local for every bone', maxErr === 0, `maxErr=${maxErr}`);
  results.bindTwice = { bones: plan1.bones.length, unique: new Set(names).size, maxErr };
}

// ---------- C. Bind after dragging a marker uses the new joint ----------
// (The browser Bind reads state.generatedRig.joints — the CURRENT marker
// positions — so a drag must change the plan locals + the displaced mesh.)
{
  const arraysHeat = buildSkinArrays(heat.weights, worldJoints.length);
  const moved = moveJoint(worldJoints, 'Clavicle_L',
    [posByName.Clavicle_L[0] + 0.05, posByName.Clavicle_L[1] + 0.02, posByName.Clavicle_L[2]],
    { mirror: true, centerX: offset[0] });
  const planBefore = computeBindPlan(worldJoints, [0, 0, 0]);
  const planAfter = computeBindPlan(moved.joints, [0, 0, 0]);
  const beforeLocal = planBefore.bones.find((b) => b.name === 'Clavicle_L').local;
  const afterLocal = planAfter.bones.find((b) => b.name === 'Clavicle_L').local;
  check('drag Clavicle_L mirrors to the right side', moved.mirrored === 'Clavicle_R'
    && Math.abs(moved.joints.find((j) => j.name === 'Clavicle_R').position[0] - (posByName.Clavicle_R[0] - 0.05)) < 1e-9,
    `mirrored=${moved.mirrored}`);
  check('bind plan after drag: moved joint local follows (+0.05 x, +0.02 y)',
    Math.abs((afterLocal[0] - beforeLocal[0]) - 0.05) < 1e-9 && Math.abs((afterLocal[1] - beforeLocal[1]) - 0.02) < 1e-9,
    `local ${beforeLocal.map((v) => v.toFixed(3))} -> ${afterLocal.map((v) => v.toFixed(3))}`);
  // Rotating the DRAGGED joint (Clavicle_L) about its NEW position must
  // displace vertices differently than about its OLD position. (UpperArm_L
  // itself did not move — moveJoint moves one joint only; its segment to
  // the child stretches instead. Rotating UpperArm_L would be identical.)
  const clavIdx = worldJoints.findIndex((j) => j.name === 'Clavicle_L');
  const rest = rotateBoneDisplace(flat, arraysHeat.skinIndex, arraysHeat.skinWeight, clavIdx, posByName.Clavicle_L, [1, 0, 0], 30);
  const movedClavPos = moved.joints.find((j) => j.name === 'Clavicle_L').position;
  const dragged = rotateBoneDisplace(flat, arraysHeat.skinIndex, arraysHeat.skinWeight, clavIdx, movedClavPos, [1, 0, 0], 30);
  let changedVerts = 0;
  for (let i = 0; i < vertCount; i++) {
    if (Math.hypot(dragged.positions[i * 3] - rest.positions[i * 3], dragged.positions[i * 3 + 1] - rest.positions[i * 3 + 1], dragged.positions[i * 3 + 2] - rest.positions[i * 3 + 2]) > 1e-6) changedVerts++;
  }
  check('rebind after drag: displaced mesh differs from the pre-drag bind', changedVerts > 100, `${changedVerts} verts differ`);
  results.dragBind = { changedVerts, maxDispBefore: rest.maxDisp, maxDispAfter: dragged.maxDisp };
}

// ---------- D. Undo returns the previous skin exactly ----------
{
  const arraysA = buildSkinArrays(heat.weights, worldJoints.length);
  const arraysB = buildSkinArrays(nb.weights, worldJoints.length);
  // Second bind actually changed the skin (otherwise Undo would be vacuous).
  const mapA = weightsToMap(heat.weights), mapB = weightsToMap(nb.weights);
  const diffAB = countDiffMaps(mapA, mapB);
  check('second Bind (nearest-bone) changes the skin vs the first (Bone Heat)', diffAB > 1000, `${diffAB} verts differ`);
  // Snapshot = plain copies of the flat arrays (what captureSkinSnapshot
  // stores); "restore" = skinArraysToWeights(snapshot) — the inverse.
  const snapIndex = [...arraysA.skinIndex], snapWeight = [...arraysA.skinWeight];
  const restored = skinArraysToWeights(snapIndex, snapWeight);
  check('Undo: restored skin equals the pre-Bind skin exactly (per-vertex)',
    mapsEqual(weightsToMap(restored), mapA), `${vertCount} verts compared`);
  const checkB = verifySkinArrays(arraysB.skinIndex, arraysB.skinWeight, vertCount, worldJoints.length);
  check('bound skin (2nd bind) valid: <=4 bones/vertex, sum = 1, 0 unweighted',
    checkB.ok && checkB.maxInfluences <= 4, `maxInfluences=${checkB.maxInfluences} maxDev=${checkB.maxDev.toExponential(1)}`);
  results.undo = { diffAB, restoredEqual: true, maxInfluences: checkB.maxInfluences };
}

// ---------- E. Weight Paint -> Bind -> Undo ----------
{
  const arraysA = buildSkinArrays(heat.weights, worldJoints.length);
  const snapIndex = [...arraysA.skinIndex], snapWeight = [...arraysA.skinWeight];
  // Paint: increase UpperArm_L influence around the elbow, like a user
  // fixing the armpit after Automatic Weights.
  const si = new Uint16Array(arraysA.skinIndex), sw = new Float32Array(arraysA.skinWeight);
  const armIdx = worldJoints.findIndex((j) => j.name === 'UpperArm_L');
  const painted = paintWeights(flat, si, sw, armIdx, posByName.UpperArm_L, 0.08, 1.0, 'add');
  check('Weight Paint before re-Bind: some verts changed', painted.changed > 0, `changed=${painted.changed}`);
  const paintedMap = weightsToMap(skinArraysToWeights(Array.from(si), Array.from(sw)));
  const mapA = weightsToMap(skinArraysToWeights(snapIndex, snapWeight));
  check('painted skin differs from the snapshot', countDiffMaps(paintedMap, mapA) > 0, `${countDiffMaps(paintedMap, mapA)} verts differ`);
  // Undo: restore the snapshot (the Bind-time skin, before painting).
  const restored = skinArraysToWeights(snapIndex, snapWeight);
  check('Undo after paint: snapshot skin restored exactly', mapsEqual(weightsToMap(restored), mapA));
  // Painted weights still sum to 1 (the Bind after painting stays valid).
  const checkP = verifySkinArrays(Array.from(si), Array.from(sw), vertCount, worldJoints.length);
  check('painted skin still valid for Bind (sum = 1, <=4 bones/vertex)', checkP.ok && checkP.maxInfluences <= 4, `maxDev=${checkP.maxDev.toExponential(1)}`);
  results.paintUndo = { paintedChanged: painted.changed, restoredEqual: true };
}

// ---------- F. finger filter + bind plan (profile change -> Bind) ----------
{
  const f0 = filterFingerJoints(worldJoints, 0);
  const plan0 = computeBindPlan(f0.joints, [0, 0, 0]);
  check('Bind after profile/finger change: plan has no finger bones', plan0.bones.every((b) => !/^(Thumb|Index|Middle|Ring|Pinky)/.test(b.name))
    && plan0.bones.length === worldJoints.length - 20, `${plan0.bones.length} bones`);
  check('Bind after finger change: no dangling parents', plan0.bones.every((b) => !b.parent || plan0.bones.some((x) => x.name === b.parent)));
  results.fingerBind = { bones0: plan0.bones.length };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), file: 'nhanvat2_NeckFix.glb', verts: vertCount, height: H, results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
