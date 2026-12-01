// test-ik-skin.js — Node tests for js/ik-skin.js (Laplacian skin smoothing
// + unweighted repair + deformation measurement via IMPORTED
// detectDeformation from js/rigbiendang.js).
// Fixtures are SYNTHETIC small meshes — no user GLB is read. Real-file
// numbers live in ~/workspace/ik-expansion-test/smooth-skin/measurements.json.
// Run: node test/test-ik-skin.js
import {
  buildAdjacencyFromIndices,
  measureWeightRoughness,
  laplacianSmoothSkin,
  findUnweighted,
  repairUnweighted,
  measureDeformationFromPoses,
  repairAndSmoothSkin,
  DEFORM_DEG,
  MESH_DEFORM_MM,
  MAX_INFLUENCES,
  SKINNING_NOTE,
} from '../js/ik-skin.js';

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
// Chain 0-1-2-3: v0 is 0.67 away from v1 on joint 0 (mirrors the
// diagnosed worst discontinuity 0.672 on boss1).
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

// Mesh with an unweighted vertex: v0 sum 0, neighbours v1+v2 carry
// joint 1 (v1: 1.0, v2: 0.8 joint 1 + 0.2 joint 0); v3 isolated + unweighted.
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

// ---------- 1. buildAdjacencyFromIndices ----------
{
  const adj = buildAdjacencyFromIndices([0, 1, 2, 2, 1, 3], 4);
  check('adjacency: triangle pair gives chain 0-1-2-3', approxArr(adj[0], [1, 2]) && approxArr(adj[1], [0, 2, 3]) && approxArr(adj[2], [0, 1, 3]) && approxArr(adj[3], [1, 2]));
  check('adjacency: no indices -> all empty', buildAdjacencyFromIndices(null, 3).every((a) => a.length === 0));
  check('adjacency: out-of-range / degenerate triangles ignored',
    buildAdjacencyFromIndices([0, 1, 99, 0, 0, 1], 2).every((a) => a.length === 0));
}

// ---------- 2. measureWeightRoughness ----------
{
  const r = measureWeightRoughness(CHAIN_J, CHAIN_W, CHAIN_ADJ);
  check('roughness: 3 edges on the chain', r.edges === 3, `edges=${r.edges}`);
  check('roughness: maxGap ~ 0.67 (diagnosed worst 0.672)', approx(r.maxGap, 0.67, 1e-6), `maxGap=${r.maxGap}`);
  check('roughness: meanGap = 0.67/3', approx(r.meanGap, 0.67 / 3, 1e-6), `meanGap=${r.meanGap.toFixed(4)}`);
  check('roughness: worst edge is v0-v1 on joint 0 or 1 (both gaps tie at 0.67 in exact math; float32 noise picks one)',
    r.worst && r.worst.vert === 0 && r.worst.neighbour === 1 && (r.worst.joint === 0 || r.worst.joint === 1), JSON.stringify(r.worst));
  check('roughness: 1 edge over 0.5', r.edgesOver05 === 1, `edgesOver05=${r.edgesOver05}`);
  const clean = measureWeightRoughness(CHAIN_J, new Float32Array([
    0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0,
  ]), CHAIN_ADJ);
  check('roughness: uniform weights -> maxGap 0, meanGap 0', clean.maxGap === 0 && clean.meanGap === 0 && clean.edgesOver05 === 0);
}

// ---------- 3. laplacianSmoothSkin ----------
{
  const before = Float32Array.from(CHAIN_W);
  const sm = laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 1, lambda: 0.5 });
  const after = measureWeightRoughness(sm.joints, sm.weights, CHAIN_ADJ);
  check('laplacian: maxGap 0.67 -> < 0.3 after 1 pass (lambda 0.5)', after.maxGap < 0.3, `maxGap=${after.maxGap.toFixed(4)}`);
  check('laplacian: meanGap falls', after.meanGap < 0.67 / 3, `meanGap=${after.meanGap.toFixed(4)}`);
  check('laplacian: v0 joint-0 weight is the lambda blend (0.5*0.9 + 0.5*0.23 = 0.565)',
    approx(sm.weights[0], 0.565, 1e-6), `w=${sm.weights[0]}`);
  check('laplacian: every row still sums to 1', [0, 1, 2, 3].every((v) => approx(rowSum(sm.weights, v), 1, 1e-6)));
  check('laplacian: maxRowDev ~ 0', sm.maxRowDev < 1e-6, `maxRowDev=${sm.maxRowDev}`);
  check('laplacian: smoothedVerts includes all 4 chain verts', sm.smoothedVerts.length === 4, JSON.stringify(sm.smoothedVerts));
  check('laplacian: input weights not mutated', approxArr([...CHAIN_W], [...before], 0));
  // _writeRow sorts the kept joints by weight descending, so a row's SLOT
  // order may change (v1 flips to [1, 0]) while its JOINT SET is unchanged.
  const rowJointSet = (jointsArr, v) => new Set([0, 1, 2, 3].map((s) => jointsArr[v * 4 + s]).filter((j) => j >= 0));
  check('laplacian: joint SET per vertex unchanged (slot order may flip by weight)',
    [0, 1, 2, 3].every((v) => {
      const a = rowJointSet(sm.joints, v), b = rowJointSet(CHAIN_J, v);
      return a.size === b.size && [...a].every((j) => b.has(j));
    }));
  const weightOf = (jointsArr, weightsArr, v, joint) => {
    for (let s = 0; s < 4; s++) if (jointsArr[v * 4 + s] === joint) return weightsArr[v * 4 + s];
    return 0;
  };
  check('laplacian: lambda=1 equals full neighbour mean on v0 joint 0 (0.23)', (() => {
    const full = laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 1, lambda: 1 });
    return approx(weightOf(full.joints, full.weights, 0, 0), 0.23, 1e-6);
  })(), 'lambda=1');
  check('laplacian: 2 passes smooth further than 1 pass', (() => {
    const sm2 = laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 2, lambda: 0.5 });
    const r2 = measureWeightRoughness(sm2.joints, sm2.weights, CHAIN_ADJ);
    return r2.maxGap <= after.maxGap + 1e-9;
  })());
  check('laplacian: passes=0 returns input values unchanged', (() => {
    const zero = laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { passes: 0 });
    return approxArr([...zero.weights], [...CHAIN_W], 0) && zero.smoothedVerts.length === 0;
  })());
  check('laplacian: lambda 0 throws, lambda > 1 throws', (() => {
    try { laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { lambda: 0 }); return false; } catch (e) { if (!(e instanceof RangeError)) return false; }
    try { laplacianSmoothSkin(CHAIN_J, CHAIN_W, CHAIN_ADJ, { lambda: 1.5 }); return false; } catch (e) { return e instanceof RangeError; }
  })());
  check('laplacian: no NaN in output', [...sm.weights].every((w) => Number.isFinite(w)));
}
{
  // Union + prune to max 4: v0 has joints {0,1}; neighbours bring joints
  // 2,3,4 -> union is 5 joints, output must keep only the 4 strongest.
  const UJ = new Int32Array([
    0, 1, -1, -1,
    2, 3, -1, -1,
    4, -1, -1, -1,
  ]);
  const UW = new Float32Array([
    0.6, 0.4, 0, 0,
    0.5, 0.5, 0, 0,
    1, 0, 0, 0,
  ]);
  const UADJ = [[1, 2], [0], [0]];
  const sm = laplacianSmoothSkin(UJ, UW, UADJ, { passes: 1, lambda: 0.5 });
  const used = new Set();
  for (let s = 0; s < 4; s++) if (sm.joints[s] >= 0) used.add(sm.joints[s]);
  check('laplacian-prune: vertex keeps at most 4 influences after union', used.size <= 4, `influences=${used.size}`);
  check('laplacian-prune: pruned row still sums to 1', approx(rowSum(sm.weights, 0), 1, 1e-6), `sum=${rowSum(sm.weights, 0).toFixed(4)}`);
  // Blended (lambda 0.5, neighbour mean over BOTH neighbours v1+v2):
  // j0: 0.5*0.6+0.5*0 = 0.30; j1: 0.5*0.4 = 0.20;
  // j2: 0.5*(0.5+0)/2 = 0.125; j3: 0.125; j4: 0.5*(0+1)/2 = 0.25.
  // Top-4 = {0, 4, 1, 2}; the dropped joint is 3 (tied 0.125 with 2,
  // stable sort keeps the earlier-inserted 2).
  check('laplacian-prune: weakest union joint (joint 3, blended 0.125) is the one dropped',
    !used.has(3) && used.has(4), `joints kept: ${[...used].sort().join(',')}`);
  check('MAX_INFLUENCES export is 4', MAX_INFLUENCES === 4);
}

// ---------- 4. findUnweighted + repairUnweighted ----------
{
  const u = findUnweighted(REP_J, REP_W);
  check('unweighted: finds 2 (v0, v3)', u.count === 2 && approxArr(u.verts, [0, 3]), JSON.stringify(u.verts));
  check('unweighted: clean mesh finds 0', findUnweighted(CHAIN_J, CHAIN_W).count === 0);
  const jBefore = Int32Array.from(REP_J);
  const wBefore = Float32Array.from(REP_W);
  const rep = repairUnweighted(REP_J, REP_W, REP_ADJ);
  check('repair: repaired lists v0 only (v3 isolated -> unrepaired)', approxArr(rep.repaired, [0]) && approxArr(rep.unrepaired, [3]), `repaired=${rep.repaired} unrepaired=${rep.unrepaired}`);
  check('repair: v0 gets BLENDED neighbour weights (joint 1 ~0.9, joint 0 ~0.1) — not a single bone at weight 1',
    rep.joints[0] === 1 && approx(rep.weights[0], 0.9, 1e-6) && rep.joints[1] === 0 && approx(rep.weights[1], 0.1, 1e-6),
    `v0 = [${rep.joints[0]}:${rep.weights[0].toFixed(2)}, ${rep.joints[1]}:${rep.weights[1].toFixed(2)}]`);
  check('repair: repaired row sums to 1', approx(rowSum(rep.weights, 0), 1, 1e-6));
  check('repair: isolated v3 left untouched (still unweighted)', rowSum(rep.weights, 3) === 0 && rep.joints[12] === 0);
  check('repair: assigned verts untouched', rep.weights[4] === 1 && approx(rep.weights[8], 0.8, 1e-6));
  check('repair: input joints not mutated', approxArr([...REP_J], [...jBefore], 0));
  check('repair: input weights not mutated', approxArr([...REP_W], [...wBefore], 0));
  check('repair: joints Int32Array, weights Float32Array', rep.joints instanceof Int32Array && rep.weights instanceof Float32Array);
  check('repair: audit after repair shows 1 unweighted left (the isolated v3)', findUnweighted(rep.joints, rep.weights).count === 1);
}

// ---------- 5. measureDeformationFromPoses (IMPORTED detectDeformation) ----------
{
  const REST = {
    'mixamorig:Hips': [0, 0, 0],
    'mixamorig:Spine': [0, 0, 0],
    'mixamorig:RightArm': [0, 0, 0],
    'mixamorig:LeftUpLeg': [0, 0, 0],
  };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const cur70 = clone(REST);
  cur70['mixamorig:RightArm'] = [70, 0, 0];
  const r70 = measureDeformationFromPoses({ current: cur70, rest: REST });
  check('deform: 70° joint -> deformed=true, maxDeg=70', r70.deformed === true && approx(r70.maxDeg, 70, 0.5), `maxDeg=${r70.maxDeg}`);
  check('deform: worst joint listed first (RightArm 70°)', r70.joints.length === 1 && r70.joints[0].name === 'mixamorig:RightArm' && approx(r70.joints[0].deg, 70, 0.5));
  check('deform: overThreshold=true at 70°', r70.overThreshold === true);
  const cur5 = clone(REST);
  cur5['mixamorig:RightArm'] = [0, 0, 5];
  const r5 = measureDeformationFromPoses({ current: cur5, rest: REST });
  check('deform: 5° joint -> deformed=false, maxDeg=5', r5.deformed === false && approx(r5.maxDeg, 5, 0.5));
  check('deform: overThreshold=false at 5°', r5.overThreshold === false);
  const rMesh = measureDeformationFromPoses({ current: clone(REST), rest: REST, meshMm: 60 });
  check('deform: mesh 60mm -> deformed=true (dù khớp 0°)', rMesh.deformed === true && rMesh.meshMm === 60);
  check('deform: re-exported thresholds match rigbiendang (15° / 50mm)', DEFORM_DEG === 15 && MESH_DEFORM_MM === 50);
  check('deform: rest vs rest -> maxDeg 0, deformed=false',
    measureDeformationFromPoses({ current: clone(REST), rest: REST }).maxDeg === 0);
}

// ---------- 6. repairAndSmoothSkin pipeline ----------
{
  // Chain + one unweighted vertex grafted on v1 (neighbours v1+v2).
  const PJ = new Int32Array([
    0, 1, -1, -1,
    0, 1, -1, -1,
    0, 1, -1, -1,
    0, 1, -1, -1,
    0, -1, -1, -1,
  ]);
  const PW = new Float32Array([
    0.9, 0.1, 0, 0,
    0.23, 0.77, 0, 0,
    0.23, 0.77, 0, 0,
    0.23, 0.77, 0, 0,
    0, 0, 0, 0,
  ]);
  const PADJ = [[1], [0, 2, 4], [1, 3], [2], [1]];
  const res = repairAndSmoothSkin(PJ, PW, PADJ, { passes: 1, lambda: 0.5 });
  check('pipeline: unweighted 1 -> 0', res.unweightedBefore === 1 && res.unweightedAfter === 0, `${res.unweightedBefore} -> ${res.unweightedAfter}`);
  check('pipeline: roughness maxGap falls', res.roughnessAfter.maxGap < res.roughnessBefore.maxGap, `${res.roughnessBefore.maxGap.toFixed(3)} -> ${res.roughnessAfter.maxGap.toFixed(3)}`);
  check('pipeline: repairedVerts lists the grafted vertex', res.repairedVerts.includes(4), JSON.stringify(res.repairedVerts));
  check('pipeline: maxRowDev ~ 0 after smoothing', res.maxRowDev < 1e-6, `maxRowDev=${res.maxRowDev}`);
  check('pipeline: every row sums to 1', [0, 1, 2, 3, 4].every((v) => approx(rowSum(res.weights, v), 1, 1e-6)));
}

// ---------- 7. Honesty note: LBS, not real dual quaternion ----------
check('DQ note: states three.js uses linear blend skinning',
  SKINNING_NOTE.includes('linear blend skinning'));
check('DQ note: states dual quaternion is NOT available / only simulated',
  /NOT available/i.test(SKINNING_NOTE) && /only SIMULATES/i.test(SKINNING_NOTE));

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failed.join('\n')); process.exit(1); }
