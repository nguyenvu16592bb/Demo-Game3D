// test-weight-repair.js — Node tests for js/weight-repair.js (skin-weight
// audit / discontinuity smoothing / normalization / unassigned repair).
// Fixtures are SYNTHETIC small meshes — no user GLB is read.
// Run: node test/test-weight-repair.js
import {
  auditWeights,
  findDiscontinuities,
  findJointDiscontinuities,
  smoothWeights,
  normalizeWeights,
  repairUnassigned,
} from '../js/weight-repair.js';

let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approxArr = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => approx(v, b[i], eps));
const rowSum = (w, v) => w[v * 4] + w[v * 4 + 1] + w[v * 4 + 2] + w[v * 4 + 3];

// ---------- fixtures ----------
// Clean mesh: 4 verts, joints 0/1 only, every row sums to 1.
const CLEAN_J = new Int32Array([
  0, 1, -1, -1,
  0, 1, -1, -1,
  0, 1, -1, -1,
  0, 1, -1, -1,
]);
const CLEAN_W = new Float32Array([
  0.6, 0.4, 0, 0,
  0.5, 0.5, 0, 0,
  0.7, 0.3, 0, 0,
  0.4, 0.6, 0, 0,
]);

// Dirty mesh: 6 verts, 3 joints. Planted faults:
//   v2 unassigned (all weights 0); v3 sums to 0.9 (dev 0.1);
//   v4 references joint 7 (invalid, jointCount = 3) at weight 1;
//   v4 + v5 are single-bone > 0.95; joint 2 is never used.
const DIRTY_J = new Int32Array([
  0, 1, -1, -1,
  0, 1, -1, -1,
  0, -1, -1, -1,
  0, 1, -1, -1,
  7, -1, -1, -1,
  1, -1, -1, -1,
]);
const DIRTY_W = new Float32Array([
  0.6, 0.4, 0, 0,
  0.5, 0.5, 0, 0,
  0, 0, 0, 0,
  0.7, 0.2, 0, 0,
  1, 0, 0, 0,
  1, 0, 0, 0,
]);

// Chain mesh for discontinuity work: 0-1-2-3. v0 is 0.67 away from v1
// on joint 0 (mirrors the diagnosed worst discontinuity 0.672).
const CHAIN_J = new Int32Array([
  0, 1, -1, -1,
  0, 1, -1, -1,
  0, 1, -1, -1,
  0, 1, -1, -1,
]);
const CHAIN_W = new Float32Array([
  0.9, 0.1, 0, 0,
  0.23, 0.77, 0, 0,
  0.23, 0.77, 0, 0,
  0.23, 0.77, 0, 0,
]);
const CHAIN_ADJ = [[1], [0, 2], [1, 3], [2]];

// ---------- 1. auditWeights on a clean mesh ----------
const aClean = auditWeights(CLEAN_J, CLEAN_W, 3);
check('audit-clean: verts = 4', aClean.verts === 4, `verts=${aClean.verts}`);
check('audit-clean: 0 unassigned, 0 sum-bad, max dev ~0 (float32 noise)', aClean.unassigned === 0 && aClean.sumBadGt001 === 0 && aClean.maxSumDev < 1e-6, JSON.stringify(aClean));
check('audit-clean: 0 invalid refs, 0 single-bone > 0.95', aClean.invalidJointRefs === 0 && aClean.singleBoneGt095 === 0);
check('audit-clean: unused joint is [2]', approxArr(aClean.unusedJoints, [2], 0), JSON.stringify(aClean.unusedJoints));

// ---------- 2. auditWeights finds every planted fault ----------
const aDirty = auditWeights(DIRTY_J, DIRTY_W, 3);
check('audit-dirty: verts = 6', aDirty.verts === 6, `verts=${aDirty.verts}`);
check('audit-dirty: unassigned = 1 (v2)', aDirty.unassigned === 1, `unassigned=${aDirty.unassigned}`);
check('audit-dirty: sumBadGt001 = 1 (v3 sums to 0.9)', aDirty.sumBadGt001 === 1, `sumBad=${aDirty.sumBadGt001}`);
check('audit-dirty: maxSumDev ~ 0.1', approx(aDirty.maxSumDev, 0.1, 1e-6), `maxSumDev=${aDirty.maxSumDev}`);
check('audit-dirty: invalidJointRefs = 1 (v4 -> joint 7)', aDirty.invalidJointRefs === 1, `invalid=${aDirty.invalidJointRefs}`);
check('audit-dirty: singleBoneGt095 = 2 (v4, v5)', aDirty.singleBoneGt095 === 2, `single=${aDirty.singleBoneGt095}`);
check('audit-dirty: unused joint is [2]', approxArr(aDirty.unusedJoints, [2], 0), JSON.stringify(aDirty.unusedJoints));

// ---------- 3. findDiscontinuities ----------
const disc = findDiscontinuities(CHAIN_W, CHAIN_ADJ, 0.5);
check('disc: 2 verts flagged (v0, v1)', disc.length === 2, `len=${disc.length} ${JSON.stringify(disc)}`);
check('disc: worst maxDiff ~ 0.67 (diagnosed worst 0.672)', disc.length > 0 && approx(disc[0].maxDiff, 0.67, 1e-6), disc.length ? `maxDiff=${disc[0].maxDiff}` : 'empty');
check('disc: topJoint is slot 0 or 1 (both slots tie at 0.67: a 2-joint row summing to 1 has equal slot diffs)', disc.length > 0 && (disc[0].topJoint === 0 || disc[0].topJoint === 1), disc.length ? `topJoint=${disc[0].topJoint}` : 'empty');
check('disc: sorted descending by maxDiff', disc.every((d, i) => i === 0 || d.maxDiff <= disc[i - 1].maxDiff));
check('disc: threshold 0.8 flags nothing', findDiscontinuities(CHAIN_W, CHAIN_ADJ, 0.8).length === 0);
check('disc: clean mesh has no discontinuity', findDiscontinuities(CLEAN_W, [[1], [0, 2], [1, 3], [2]], 0.5).length === 0);

// ---------- 3b. findJointDiscontinuities (per-joint, boss1 regression) ----------
// Same weights in both slots, but the JOINTS sit in different slots:
// v0 = joint 5 @ 0.9, joint 3 @ 0.1; v1 = joint 3 @ 0.9, joint 5 @ 0.1.
// Slot-by-slot sees 0 difference (blind); per-joint sees 0.8 on both
// joints. This is the real boss1 shape (slot 0 is Hips on one vert,
// UpperLeg.L on the next).
const MIS_J = new Int32Array([
  5, 3, -1, -1,
  3, 5, -1, -1,
]);
const MIS_W = new Float32Array([
  0.9, 0.1, 0, 0,
  0.9, 0.1, 0, 0,
]);
const MIS_ADJ = [[1], [0]];
check('disc-joint: slot version is blind on misaligned slots (0)', findDiscontinuities(MIS_W, MIS_ADJ, 0.5).length === 0);
const discJ = findJointDiscontinuities(MIS_J, MIS_W, MIS_ADJ, 0.5);
check('disc-joint: per-joint flags both verts', discJ.length === 2, `len=${discJ.length} ${JSON.stringify(discJ)}`);
check('disc-joint: maxDiff ~ 0.8', discJ.length > 0 && approx(discJ[0].maxDiff, 0.8, 1e-6), discJ.length ? `maxDiff=${discJ[0].maxDiff}` : 'empty');
check('disc-joint: topJoint is a JOINT index (3 or 5), not a slot', discJ.length > 0 && (discJ[0].topJoint === 3 || discJ[0].topJoint === 5), discJ.length ? `topJoint=${discJ[0].topJoint}` : 'empty');
check('disc-joint: threshold 0.9 flags nothing', findJointDiscontinuities(MIS_J, MIS_W, MIS_ADJ, 0.9).length === 0);
check('disc-joint: agrees with slot version on slot-aligned data', findJointDiscontinuities(CHAIN_J, CHAIN_W, CHAIN_ADJ, 0.5).length === disc.length && approx(findJointDiscontinuities(CHAIN_J, CHAIN_W, CHAIN_ADJ, 0.5)[0].maxDiff, 0.67, 1e-6));
// smoothWeights must use the per-joint flagging internally: the
// misaligned pair is smoothed even though the slot version sees nothing.
const smMis = smoothWeights(MIS_J, MIS_W, MIS_ADJ, { passes: 1, threshold: 0.5, onlyDiscontinuous: true });
check('disc-joint: smoothWeights flags + smooths the misaligned pair', smMis.smoothedVerts.length === 2, JSON.stringify(smMis.smoothedVerts));
const worstMisAfter = Math.max(0, ...findJointDiscontinuities(MIS_J, smMis.weights, MIS_ADJ, 0).map((d) => d.maxDiff));
check('disc-joint: misaligned gap 0.8 -> < 0.3 after 1 pass', worstMisAfter < 0.3, `worst=${worstMisAfter.toFixed(4)}`);

// ---------- 4. smoothWeights ----------
// One pass: v0 (0.9) averages with v1 (0.23) -> 0.565; v1 averages with
// v0+v2 -> 0.4533; the 0.67 gap must fall below 0.3.
const chainBefore = Float32Array.from(CHAIN_W);
const sm = smoothWeights(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 1, threshold: 0.5, onlyDiscontinuous: true });
const discAfter = findDiscontinuities(sm.weights, CHAIN_ADJ, 0.5);
const worstAfter = Math.max(0, ...findDiscontinuities(sm.weights, CHAIN_ADJ, 0).map((d) => d.maxDiff));
check('smooth: discontinuity 0.67 -> < 0.3 after 1 pass', worstAfter < 0.3, `worst=${worstAfter.toFixed(4)}`);
check('smooth: no vertex still above the 0.5 threshold', discAfter.length === 0, `remaining=${discAfter.length}`);
check('smooth: every row still sums to 1', [0, 1, 2, 3].every((v) => approx(rowSum(sm.weights, v), 1, 1e-6)), `[${[0, 1, 2, 3].map((v) => rowSum(sm.weights, v).toFixed(4)).join(', ')}]`);
check('smooth: smoothedVerts includes 0 and 1', sm.smoothedVerts.includes(0) && sm.smoothedVerts.includes(1), JSON.stringify(sm.smoothedVerts));
check('smooth: input weights not mutated', approxArr([...CHAIN_W], [...chainBefore], 0));
check('smooth: unused slots (joint -1) keep weight 0', [0, 1, 2, 3].every((v) => sm.weights[v * 4 + 2] === 0 && sm.weights[v * 4 + 3] === 0));
check('smooth: no NaN in output', [...sm.weights].every((w) => Number.isFinite(w)));
// onlyDiscontinuous: false smooths every vertex that has a neighbour.
const smAll = smoothWeights(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 1, onlyDiscontinuous: false });
check('smooth: onlyDiscontinuous=false smooths all 4 chain verts', smAll.smoothedVerts.length === 4, JSON.stringify(smAll.smoothedVerts));
// Two passes smooth further than one.
const sm2 = smoothWeights(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 2, threshold: 0.5, onlyDiscontinuous: true });
const worst2 = Math.max(0, ...findDiscontinuities(sm2.weights, CHAIN_ADJ, 0).map((d) => d.maxDiff));
check('smooth: 2 passes <= 1 pass worst gap', worst2 <= worstAfter + 1e-9, `1-pass=${worstAfter.toFixed(4)} 2-pass=${worst2.toFixed(4)}`);

// ---------- 5. normalizeWeights ----------
const UNNORM_W = new Float32Array([
  0.6, 0.2, 0, 0, // sums to 0.8
  0, 0, 0, 0, // zero-sum row: must stay zero
  0.3, 0.3, 0.3, 0.3, // sums to 1.2
]);
const unnormBefore = Float32Array.from(UNNORM_W);
const norm = normalizeWeights(UNNORM_W);
check('normalize: 0.8 row -> [0.75, 0.25]', approx(norm[0], 0.75, 1e-6) && approx(norm[1], 0.25, 1e-6), `[${norm[0].toFixed(4)}, ${norm[1].toFixed(4)}]`);
check('normalize: zero-sum row left untouched', norm[4] === 0 && norm[5] === 0 && norm[6] === 0 && norm[7] === 0);
check('normalize: 1.2 row -> 0.25 each', [8, 9, 10, 11].every((i) => approx(norm[i], 0.25, 1e-6)));
check('normalize: every non-zero row sums to 1 within 1e-6', approx(rowSum(norm, 0), 1, 1e-6) && approx(rowSum(norm, 2), 1, 1e-6));
check('normalize: input not mutated', approxArr([...UNNORM_W], [...unnormBefore], 0));
check('normalize: returns Float32Array', norm instanceof Float32Array);

// ---------- 6. repairUnassigned ----------
// v0 unassigned, neighbours v1+v2 both carry joint 1 -> majority joint 1.
// v3 unassigned and isolated -> fallback: nearest joint by position
// (v3 at origin; joint 0 at 0.5 m, joint 1 at 2 m, joint 2 at 3 m).
const REP_J = new Int32Array([
  0, -1, -1, -1,
  1, -1, -1, -1,
  1, 0, -1, -1,
  0, -1, -1, -1,
]);
const REP_W = new Float32Array([
  0, 0, 0, 0,
  1, 0, 0, 0,
  0.8, 0.2, 0, 0,
  0, 0, 0, 0,
]);
const REP_ADJ = [[1, 2], [0, 2], [0, 1], []];
const REP_POS = new Float32Array([
  0, 0, 0,
  1, 0, 0,
  1, 0, 0,
  0, 0, 0,
]);
const REP_JPOS = new Float32Array([0.5, 0, 0, 2, 0, 0, 3, 0, 0]);
const repJBefore = Int32Array.from(REP_J);
const repWBefore = Float32Array.from(REP_W);
const rep = repairUnassigned(REP_J, REP_W, REP_ADJ, REP_POS, REP_JPOS);
check('repair: repaired lists verts 0 and 3', approxArr(rep.repaired, [0, 3], 0), JSON.stringify(rep.repaired));
check('repair: v0 gets majority neighbour joint 1 at weight 1', rep.joints[0] === 1 && approx(rep.weights[0], 1, 1e-9));
check('repair: v3 falls back to nearest joint 0 at weight 1', rep.joints[12] === 0 && approx(rep.weights[12], 1, 1e-9));
check('repair: repaired rows have slots 1-3 = joint -1, weight 0', rep.joints[1] === -1 && rep.joints[2] === -1 && rep.joints[3] === -1 && rep.weights[1] === 0);
check('repair: assigned verts untouched', rep.joints[4] === 1 && approx(rep.weights[4], 1, 1e-6) && approx(rep.weights[8], 0.8, 1e-6));
check('repair: audit after repair shows 0 unassigned', auditWeights(rep.joints, rep.weights, 3).unassigned === 0);
check('repair: input joints not mutated', approxArr([...REP_J], [...repJBefore], 0));
check('repair: input weights not mutated', approxArr([...REP_W], [...repWBefore], 0));
check('repair: joints returned as Int32Array, weights as Float32Array', rep.joints instanceof Int32Array && rep.weights instanceof Float32Array);

console.log(`\ntest-weight-repair: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
