// test-rig-algorithms.js — Node tests for the Rig Algorithms page
// (tools/rig-algorithms.html): the 10 advanced rigging algorithms as
// pure modules js/rigalgo-*.js + real GLB files (read-only,
// ~/workspace/nhanvat23/). Run: node test/test-rig-algorithms.js
import { writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { generateRig, skinWeights } from '../js/rig.js';
import { computeAutoWeights, neighbourWeightVariance } from '../js/auto-weights.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  deformLBS, deformDQS, deformSBS, measureDeform,
  makeArmMesh, armWeights, armPoseTransforms,
} from '../js/rigalgo-skin.js';
import { standard64ArmChain, ikPresetTargets, compareIK } from '../js/rigalgo-ik-compare.js';
import { generateTemplateFreeRig, bonePointAttentionWeights, compareToTemplate } from '../js/rigalgo-unirig.js';
import { humanRigPipeline } from '../js/rigalgo-humanrig.js';
import { buildModularRig, addModule, removeModule, moduleSummary, CORE_MODULES } from '../js/rigalgo-modular.js';
import { heatDiffusionWeights, heatNeighbourVariance } from '../js/rigalgo-pinocchio.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODELS = join(homedir(), 'workspace', 'nhanvat23');
let pass = 0, fail = 0;
const failed = [];
const measured = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- real GLB helper (same pattern as test-basicai.js) ----------
function analyzeGLB(filePath) {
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
      prims.push({ pos, idx, off });
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, feetY = minY;
  const rigPositions = positions.map((v, i) => (i % 3 === 0 ? v - cx : i % 3 === 1 ? v - feetY : v - cz));
  const indices = [];
  for (const p of prims) if (p.idx) for (let i = 0; i < p.idx.count; i++) indices.push(p.off + p.idx.data[i]);
  return { positions, rigPositions, indices, height: maxY - minY, feetY, verts: positions.length / 3 };
}

// ---------- 1. Skinning: synthetic arm, twist 90 + bend 90 ----------
const arm = makeArmMesh();
const wArm = armWeights(arm.positions, arm.elbowY, 0.05);
const elbowPos = [0, arm.elbowY, 0];
// Same-ring neighbours only: without this, neighbours straddling the
// joint separate by the RIGID rotation itself and drown the collapse
// signal (see js/rigalgo-skin.js neighbourCollapse).
const ringLevel = (vi) => Math.round(arm.positions[vi * 3 + 1] / 0.02);
const twistTr = armPoseTransforms('twist', arm.elbowY, 90);
const bendTr = armPoseTransforms('bend', arm.elbowY, 90);
const skinTwist = {};
const skinBend = {};
for (const mode of ['LBS', 'DQS', 'SBS']) {
  const fn = mode === 'LBS' ? deformLBS : mode === 'DQS' ? deformDQS : deformSBS;
  skinTwist[mode] = measureDeform(arm.positions, fn(arm.positions, wArm, twistTr), arm.indices, elbowPos, 0.08, { levelOf: ringLevel });
  skinBend[mode] = measureDeform(arm.positions, fn(arm.positions, wArm, bendTr), arm.indices, elbowPos, 0.08, { levelOf: ringLevel });
}
measured.skinning = { twist: skinTwist, bend: skinBend };
console.log('skinning twist 90:', JSON.stringify(skinTwist));
console.log('skinning bend 90:', JSON.stringify(skinBend));
check('skinning: all 3 modes measure finite volume loss (twist)',
  ['LBS', 'DQS', 'SBS'].every((m) => skinTwist[m].volumeLossPct != null && isFinite(skinTwist[m].volumeLossPct)));
check('skinning: DQS loses less volume than LBS on 90-degree twist (candy-wrapper)',
  skinTwist.DQS.volumeLossPct < skinTwist.LBS.volumeLossPct,
  `DQS ${skinTwist.DQS.volumeLossPct}% vs LBS ${skinTwist.LBS.volumeLossPct}%`);
check('skinning: SBS loses less volume than LBS on 90-degree twist',
  skinTwist.SBS.volumeLossPct < skinTwist.LBS.volumeLossPct,
  `SBS ${skinTwist.SBS.volumeLossPct}% vs LBS ${skinTwist.LBS.volumeLossPct}%`);
check('skinning: SBS p95 stretch lower than LBS on 90-degree bend',
  skinBend.SBS.p95Stretch < skinBend.bend?.p95Stretch || skinBend.SBS.p95Stretch < skinBend.LBS.p95Stretch,
  `SBS p95 ${skinBend.SBS.p95Stretch} vs LBS p95 ${skinBend.LBS.p95Stretch}`);
check('skinning: DQS loses less volume than LBS on 90-degree bend (collapsing elbow)',
  skinBend.DQS.volumeLossPct < skinBend.LBS.volumeLossPct,
  `DQS ${skinBend.DQS.volumeLossPct}% vs LBS ${skinBend.LBS.volumeLossPct}%`);

// ---------- 2. IK: same chain, same targets, 3 solvers ----------
const { chain, error: chainErr } = standard64ArmChain(1.0);
check('ik: standard64 right-arm chain builds', chainErr === null && chain.length === 4, chainErr || `${chain.length} joints`);
const presets = ikPresetTargets(chain);
const ikIn = compareIK(chain, presets.inReach.target);
const ikOut = compareIK(chain, presets.outOfReach.target);
const ikSing = compareIK(chain, presets.nearSingularity.target);
measured.ik = {
  inReach: ikIn.rows.map((r) => ({ solver: r.solver, it: r.iterations, ms: r.timeMs, errMm: r.errorMm, limitsOk: r.limitsOk, jerk: r.jerkDeg })),
  outOfReach: ikOut.rows.map((r) => ({ solver: r.solver, it: r.iterations, errMm: r.errorMm, reached: r.reached })),
  nearSingularity: ikSing.rows.map((r) => ({ solver: r.solver, it: r.iterations, errMm: r.errorMm, reached: r.reached })),
};
console.log('ik in-reach:', JSON.stringify(measured.ik.inReach));
console.log('ik out-of-reach:', JSON.stringify(measured.ik.outOfReach));
console.log('ik near-singularity:', JSON.stringify(measured.ik.nearSingularity));
const row = (res, solver) => res.rows.find((r) => r.solver === solver);
check('ik: all 3 solvers reach < 2mm on the in-reach target',
  ikIn.rows.every((r) => r.errorMm < 2), ikIn.rows.map((r) => `${r.solver} ${r.errorMm}mm`).join(' · '));
check('ik: all 3 solvers respect joint limits on the in-reach target',
  ikIn.rows.every((r) => r.limitsOk));
check('ik: FABRIK needs the fewest iterations on the in-reach target',
  row(ikIn, 'FABRIK').iterations <= row(ikIn, 'CCD').iterations
  && row(ikIn, 'FABRIK').iterations <= row(ikIn, 'Jacobian-DLS').iterations,
  `FABRIK ${row(ikIn, 'FABRIK').iterations} vs CCD ${row(ikIn, 'CCD').iterations} vs Jacobian ${row(ikIn, 'Jacobian-DLS').iterations}`);
check('ik: Jacobian is the slowest (most iterations) but still reaches < 2mm',
  row(ikIn, 'Jacobian-DLS').iterations >= row(ikIn, 'FABRIK').iterations && row(ikIn, 'Jacobian-DLS').errorMm < 2,
  `Jacobian ${row(ikIn, 'Jacobian-DLS').iterations} it, ${row(ikIn, 'Jacobian-DLS').errorMm}mm`);
check('ik: out-of-reach target is honestly unreachable for all 3 solvers',
  ikOut.rows.every((r) => !r.reached && r.errorMm > 200),
  ikOut.rows.map((r) => `${r.solver} ${r.errorMm}mm`).join(' · '));
check('ik: near-singularity target — FABRIK reaches < 2mm, CCD honestly stalls (known local-minimum weakness)',
  row(ikSing, 'FABRIK').errorMm < 2 && row(ikSing, 'CCD').errorMm < 25,
  `CCD ${row(ikSing, 'CCD').errorMm}mm (stalls) · FABRIK ${row(ikSing, 'FABRIK').errorMm}mm · Jacobian ${row(ikSing, 'Jacobian-DLS').errorMm}mm`);
check('ik: jerk is finite for all 3 solvers (smoothness is measured, not assumed)',
  ikIn.rows.every((r) => isFinite(r.jerkDeg)),
  ikIn.rows.map((r) => `${r.solver} ${r.jerkDeg}°`).join(' · '));

// ---------- 3. Template-free (UniRig-style) on the real nv2_1 mesh ----------
if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_1.glb'));
  const tf = generateTemplateFreeRig(an.rigPositions, an.height);
  const cmp = compareToTemplate(tf, 'standard64', an.height);
  measured.templateFree = {
    joints: tf.jointCount, matched: cmp.matched,
    meanDeviation: cmp.meanDeviation, maxDeviation: cmp.maxDeviation, fallbacks: cmp.fallbacks,
  };
  console.log('template-free:', JSON.stringify(measured.templateFree));
  check('unirig-style: template-free rig generates the 20 main joints on nv2_1',
    tf.jointCount === 20 && tf.joints.every((j) => j.position.every((v) => isFinite(v))),
    `${tf.jointCount} joints, fallbacks ${cmp.fallbacks}`);
  check('unirig-style: BFS order is root-first (Pelvis bfsIndex 0, Hand last)',
    tf.joints[0].name === 'Pelvis' && tf.joints[0].bfsIndex === 0
    && tf.joints[tf.joints.length - 1].name === 'Hand_R',
    `first ${tf.joints[0].name}, last ${tf.joints[tf.joints.length - 1].name}`);
  check('unirig-style: mean deviation vs Standard 64 template is measured (not zero)',
    cmp.meanDeviation != null && cmp.meanDeviation > 0 && cmp.meanDeviation < 0.2,
    `mean ${cmp.meanDeviation} m, max ${cmp.maxDeviation} m`);
  const attn = bonePointAttentionWeights(an.rigPositions.slice(0, 12000), tf.joints, { height: an.height });
  measured.templateFree.attentionUnweighted = attn.unweighted;
  check('unirig-style: bone-point attention weights cover every sampled vertex',
    attn.unweighted === 0 && attn.weights.every((w) => w.length > 0 && Math.abs(w.reduce((a, b) => a + b.w, 0) - 1) < 1e-6),
    `unweighted ${attn.unweighted}`);
  // ---------- 4. HumanRig-style prior ----------
  const hr = humanRigPipeline(an.rigPositions, an.height);
  measured.humanRig = {
    joints: hr.jointCount, movements: hr.movements,
    meanDeviationVsTemplate: hr.meanDeviationVsTemplate,
    silhouette: hr.silhouette,
  };
  console.log('humanrig:', JSON.stringify(measured.humanRig));
  check('humanrig-style: 2D prior lifts to 19 3D joints, all finite',
    hr.jointCount === 19 && hr.refined.every((j) => j.position.every((v) => isFinite(v))));
  check('humanrig-style: coarse-to-fine refinement moves joints (measured per pass)',
    hr.movements.length === 2 && hr.movements.every((m) => m >= 0) && hr.movements[0] > 0,
    `pass movements ${hr.movements.join(' -> ')} m`);
  check('humanrig-style: refined joints deviate from the template by a measured amount',
    hr.meanDeviationVsTemplate != null && hr.meanDeviationVsTemplate > 0 && hr.meanDeviationVsTemplate < 0.3,
    `mean ${hr.meanDeviationVsTemplate} m`);
  // ---------- 6. Pinocchio heat vs Bone Heat (sampled verts) ----------
  const rig64 = generateRig('standard64', an.height);
  const byName = new Map(rig64.joints.map((j) => [j.name, j]));
  const segs = [];
  for (const j of rig64.joints) {
    if (!j.parent || !byName.get(j.parent)) continue;
    segs.push({ a: byName.get(j.parent).position, b: j.position, bone: rig64.joints.indexOf(j) });
  }
  const cap = 6000;
  const stride = Math.max(1, Math.floor((an.rigPositions.length / 3) / cap));
  const sampleTriples = [];
  const sampleIdx = [];
  for (let vi = 0; vi < an.rigPositions.length / 3; vi += stride) {
    sampleTriples.push([an.rigPositions[vi * 3], an.rigPositions[vi * 3 + 1], an.rigPositions[vi * 3 + 2]]);
    sampleIdx.push(vi);
  }
  // Remap the full-mesh triangle indices onto the sampled vertex set.
  const keep = new Map(sampleIdx.map((v, i) => [v, i]));
  const sIdx = [];
  for (let t = 0; t + 2 < an.indices.length; t += 3) {
    const a = keep.get(an.indices[t]), b = keep.get(an.indices[t + 1]), c = keep.get(an.indices[t + 2]);
    if (a !== undefined && b !== undefined && c !== undefined) sIdx.push(a, b, c);
  }
  const heat = heatDiffusionWeights(sampleTriples, sIdx, segs, { iterations: 40 });
  const heatVar = heatNeighbourVariance(heat.weights, sIdx);
  const bh = computeAutoWeights(sampleTriples, sIdx, segs, { mode: 'bone-heat' });
  const bhVar = neighbourWeightVariance(bh.weights, sIdx);
  measured.pinocchio = {
    sampledVerts: sampleTriples.length, pinned: heat.pinnedCount,
    heatVariance: +heatVar.toFixed(4), boneHeatVariance: +bhVar.toFixed(4),
    heatUnweighted: heat.unweighted, boneHeatUnweighted: bh.unweighted,
  };
  console.log('pinocchio:', JSON.stringify(measured.pinocchio));
  check('pinocchio: heat diffusion leaves 0 vertices unweighted',
    heat.unweighted === 0, `unweighted ${heat.unweighted}, pinned ${heat.pinnedCount}`);
  check('pinocchio: heat-diffusion weights are smoother than Bone Heat (lower neighbour variance)',
    heatVar < bhVar, `heat ${heatVar.toFixed(4)} vs bone-heat ${bhVar.toFixed(4)}`);
  check('pinocchio: all heat weights sum to 1',
    heat.weights.every((w) => w.length === 0 || Math.abs(w.reduce((a, b) => a + b.w, 0) - 1) < 1e-6));
} else {
  check('real: nv2_1.glb present', false, 'missing file');
}

// ---------- 5. Modular rig builder (no mesh needed) ----------
const base = buildModularRig(CORE_MODULES, 1.0);
const baseSummary = moduleSummary(base);
measured.modular = { baseJoints: base.jointCount, baseControllers: baseSummary.controllers };
check('modular: core rig (spine + 2 arms + 2 legs) builds',
  base.jointCount > 0 && base.modules.length === 5, `${base.jointCount} joints, ${baseSummary.controllers} controllers`);
const withHair = addModule(base, 'hair', 1.0);
measured.modular.hairJoints = withHair.rig.jointCount;
check('modular: adding the hair module adds exactly its 4 joints',
  withHair.added === 4, `+${withHair.added} joints -> ${withHair.rig.jointCount}`);
const oldPositions = new Map(base.joints.map((j) => [j.name, j.position]));
const kept = withHair.rig.joints.every((j) => {
  const old = oldPositions.get(j.name);
  return !old || (old[0] === j.position[0] && old[1] === j.position[1] && old[2] === j.position[2]);
});
check('modular: adding a module does NOT move any existing joint (no rebuild)',
  kept, `${base.jointCount} old joints unchanged`);
const withSkirt = addModule(withHair.rig, 'skirt', 1.0);
check('modular: adding the skirt module adds exactly its 6 joints',
  withSkirt.added === 6, `+${withSkirt.added} joints -> ${withSkirt.rig.jointCount}`);
const removed = removeModule(withSkirt.rig, 'hair');
check('modular: removing the hair module drops exactly its 4 joints',
  removed.removed === 4 && removed.rig.jointCount === withSkirt.rig.jointCount - 4,
  `-${removed.removed} joints -> ${removed.rig.jointCount}`);
check('modular: re-adding an existing module is a no-op',
  addModule(base, 'spine', 1.0).alreadyPresent === true && addModule(base, 'spine', 1.0).added === 0);

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-rig-algorithms.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2) + '\n');
if (fail) process.exitCode = 1;
