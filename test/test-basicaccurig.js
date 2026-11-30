// test-basicaccurig.js — Node tests for the AccuRIG page (tools/basicaccurig.html).
// Run: node test/test-basicaccurig.js
// Real files (read-only): ~/workspace/nhanvat23/nhanvat2_NeckFix.glb,
// nhanvat2_1.glb, soidown_NeckFix_v3_Rigged.glb (skipped cleanly if missing).
// No THREE, no DOM — pure modules + glb-read only.
// Format: one line per check, final summary line "N PASS / M FAIL".
import { existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { prepChecklist, autoFixPrep } from '../js/basicaccurig-prep.js';
import { detectHumanoid, DETECT_PARTS } from '../js/basicaccurig-detect.js';
import { ACCURIG_SKELETON, skeletonCoverage, ACCURIG_CORE_ROLES } from '../js/basicaccurig-skeleton.js';
import { clampPercent, overallPercent, formatElapsed, formatETA, estimateETA, createProgressTracker } from '../js/basicaccurig-progress.js';
import { EXTREME_POSES, measureExtremePose, runExtremeSuite, diagnoseExtremeDetails } from '../js/basicaccurig-extreme.js';
import { EXPORT_PRESETS, EXPORT_ROLES, listExportPresets, validatePreset, renameJointsToExport, presetBoneTable } from '../js/basicaccurig-export.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { computeAutoWeights } from '../js/auto-weights.js';
import { weightForFromSegments } from '../js/rig-autogen.js';
import { measureCollapse, buildCorrectiveKey } from '../js/basicai-corrective.js';

const MODELS = join(homedir(), 'workspace', 'nhanvat23');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failedNames.push(name); console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- synthetic point clouds (deterministic, no random) ----------
function pushBall(out, c, r, n = 24) {
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, u = ((i * 7) % n) / n * Math.PI;
    out.push(c[0] + r * Math.sin(u) * Math.cos(t), c[1] + r * Math.cos(u), c[2] + r * Math.sin(u) * Math.sin(t));
    out.push(c[0] + r * 0.5 * Math.sin(u) * Math.cos(t), c[1] + r * 0.5 * Math.cos(u), c[2] + r * 0.5 * Math.sin(u) * Math.sin(t));
  }
  out.push(c[0], c[1], c[2]); // centre — real meshes have interior verts near the axis
}
function pushLimb(out, a, b, r, n = 40) {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t, cz = a[2] + (b[2] - a[2]) * t;
    const ang = (i * 2.39996) % (Math.PI * 2); // golden angle — even ring coverage
    out.push(cx + r * Math.cos(ang), cy, cz + r * Math.sin(ang));
    if (i % 4 === 0) out.push(cx, cy, cz); // axis points — the detect counts verts near the centre line
  }
}
// Seeded LCG — deterministic "random" for dense synthetic clouds.
function makeRng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
// Dense filled cylinder: the detect counts verts inside a 0.05-radius
// ball per part (count/80 -> 100%), so a sparse ring cloud scores ~0 even
// on a perfect shape — a real mesh has thousands of verts.
function fillCylinder(out, a, b, r, n, rng) {
  for (let i = 0; i < n; i++) {
    const t = rng();
    const rr = Math.sqrt(rng()) * r, ang = rng() * Math.PI * 2;
    const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t, cz = a[2] + (b[2] - a[2]) * t;
    out.push(cx + rr * Math.cos(ang), cy, cz + rr * Math.sin(ang));
  }
}
function fillBall(out, c, r, n, rng) {
  for (let i = 0; i < n; i++) {
    const rr = Math.cbrt(rng()) * r, th = rng() * Math.PI * 2, ph = Math.acos(2 * rng() - 1);
    out.push(c[0] + rr * Math.sin(ph) * Math.cos(th), c[1] + rr * Math.cos(ph), c[2] + rr * Math.sin(ph) * Math.sin(th));
  }
}
function synthHumanoid() {
  const rng = makeRng(20261130);
  const p = [];
  fillCylinder(p, [0, 0.50, 0], [0, 0.85, 0], 0.10, 1200, rng); // torso
  fillBall(p, [0, 0.92, 0], 0.07, 600, rng); // head
  fillCylinder(p, [0, 0.80, 0], [0, 0.86, 0], 0.035, 300, rng); // neck
  fillCylinder(p, [0.10, 0.78, 0], [0.24, 0.78, 0], 0.035, 500, rng); // arm L (T-pose)
  fillCylinder(p, [-0.10, 0.78, 0], [-0.24, 0.78, 0], 0.035, 500, rng); // arm R
  fillBall(p, [0.25, 0.78, 0], 0.03, 200, rng); fillBall(p, [-0.25, 0.78, 0], 0.03, 200, rng); // hands
  fillCylinder(p, [0.06, 0.50, 0], [0.07, 0.06, 0], 0.05, 600, rng); // leg L
  fillCylinder(p, [-0.06, 0.50, 0], [-0.07, 0.06, 0], 0.05, 600, rng); // leg R
  fillBall(p, [0.07, 0.03, 0.05], 0.03, 200, rng); fillBall(p, [-0.07, 0.03, 0.05], 0.03, 200, rng); // feet touch y=0
  return p;
}
function synthQuadruped() {
  const p = [];
  pushLimb(p, [-0.80, 0.35, 0], [0.80, 0.35, 0], 0.22, 80); // long body
  pushBall(p, [0.95, 0.45, 0], 0.18, 30); // head
  pushLimb(p, [-0.60, 0.35, 0.12], [-0.60, 0.02, 0.12], 0.05, 24); // leg FL
  pushLimb(p, [-0.60, 0.35, -0.12], [-0.60, 0.02, -0.12], 0.05, 24); // leg FR
  pushLimb(p, [0.60, 0.35, 0.12], [0.60, 0.02, 0.12], 0.05, 24); // leg BL
  pushLimb(p, [0.60, 0.35, -0.12], [0.60, 0.02, -0.12], 0.05, 24); // leg BR
  pushLimb(p, [-0.95, 0.45, 0], [-1.20, 0.55, 0], 0.03, 16); // tail
  return p;
}
function bboxOf(positions) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}
function meshInput(positions, opts = {}) {
  const bbox = bboxOf(positions);
  return {
    positions, bbox, height: bbox.max[1] - bbox.min[1],
    meshes: opts.meshes ?? 1,
    indices: opts.indices ?? null,
    transform: opts.transform || { needsBake: false },
    materialCount: opts.materialCount ?? 1,
  };
}

// ---------- 1. progress ----------
check('progress: clampPercent clamps', clampPercent(-5) === 0 && clampPercent(150) === 100 && clampPercent(42.7) === 42.7);
check('progress: overallPercent averages', approx(overallPercent(3, 5), 60) && overallPercent(0, 0) === 0);
check('progress: formatElapsed seconds/minutes', formatElapsed(0) === '0s' && formatElapsed(45) === '45s' && formatElapsed(83) === '1m23s');
check('progress: formatETA null when unmeasurable', formatETA(null) === null && formatETA(NaN) === null && formatETA(-1) === null);
check('progress: formatETA returns text when measurable', formatETA(65) === 'còn ~1m05s');
check('progress: estimateETA halves the work', estimateETA(50, 100, 1000) === 1);
check('progress: estimateETA null when nothing done / nothing left / no time', estimateETA(0, 100, 1000) === null && estimateETA(100, 100, 1000) === null && estimateETA(50, 100, 0) === null);
check('progress: tracker steps advance the bar', (() => {
  let now = 1000;
  const t = createProgressTracker(4, () => now);
  t.start('Bước 1');
  t.setStep(1, 'Bước 2', 0.5);
  now += 2000;
  const s = t.snapshot();
  return approx(s.pct, 37.5) && s.stepLabel === 'Bước 2' && s.elapsedText === '2s' && s.etaSec != null;
})());
check('progress: tracker cancel flags cancelled', (() => {
  const t = createProgressTracker(2);
  t.start('x');
  t.cancel();
  return t.snapshot().cancelled === true;
})());

// ---------- 2. prep checklist ----------
{
  const good = meshInput(synthHumanoid());
  const res = prepChecklist(good);
  const checks = res.checks;
  check('prep: synthetic good mesh returns 15 checks', checks.length === 15, `n=${checks.length}`);
  const byId = Object.fromEntries(checks.map((c) => [c.id, c.status]));
  check('prep: good mesh pose = pass (T-pose arms out)', byId.pose === 'pass', `pose=${byId.pose}`);
  check('prep: good mesh limbs-separated = pass', byId['limbs-separated'] === 'pass', `limbs=${byId['limbs-separated']}`);
  check('prep: good mesh head-ratio = pass', byId['head-ratio'] === 'pass', `head=${byId['head-ratio']}`);
  check('prep: good mesh scale = pass (height ~1 m)', byId.scale === 'pass', `scale=${byId.scale}`);
  check('prep: good mesh origin = pass', byId.origin === 'pass', `origin=${byId.origin}`);
  check('prep: good mesh horizontal = pass', byId.horizontal === 'pass', `horiz=${byId.horizontal}`);
  check('prep: good mesh extra-limbs = pass', byId['extra-limbs'] === 'pass', `extra=${byId['extra-limbs']}`);
  check('prep: good mesh >= 12/15 pass (normals + freeze-scale warn, T-pose angle warns)', res.passed >= 12, `pass=${res.passed}/15`);
}
{
  const quad = meshInput(synthQuadruped());
  const res = prepChecklist(quad);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('prep: quadruped-like mesh fails horizontal (longer than tall)', byId.horizontal === 'fail', `horiz=${byId.horizontal}`);
  check('prep: quadruped-like mesh flags extra-limbs (tail)', byId['extra-limbs'] === 'fail' || byId['extra-limbs'] === 'warn', `extra=${byId['extra-limbs']}`);
  check('prep: bad mesh has >= 2 fails', res.failed >= 2, `fails=${res.failed}`);
}
{
  const small = meshInput(synthHumanoid().map((v, i) => (i % 3 === 1 ? v * 0.3 + 0.2 : v * 0.3)));
  const fixed = autoFixPrep(small);
  check('prep: autoFixPrep scales a 0.3 m mesh to ~1.0 m', approx(fixed.heightAfter, 1.0, 0.02), `height=${fixed.heightAfter.toFixed(3)}`);
  let minY = Infinity;
  for (let i = 1; i < fixed.positions.length; i += 3) minY = Math.min(minY, fixed.positions[i]);
  check('prep: autoFixPrep puts feet on y=0', approx(minY, 0, 0.01), `minY=${minY.toFixed(3)}`);
  check('prep: autoFixPrep reports the fixes it made', fixed.applied.length >= 1 && fixed.scale > 1, `fixes=${fixed.applied.join(' | ')}`);
}

// ---------- 3. humanoid auto-detect ----------
// detectHumanoid(positions, positionsArr, height, bbox) — positional args.
function triplesOf(positions) {
  const t = [];
  for (let i = 0; i < positions.length; i += 3) t.push([positions[i], positions[i + 1], positions[i + 2]]);
  return t;
}
function detectOn(positions) {
  const bbox = bboxOf(positions);
  return detectHumanoid(positions, triplesOf(positions), bbox.max[1] - bbox.min[1], bbox);
}
check('detect: 27 parts defined', DETECT_PARTS.length === 27, `n=${DETECT_PARTS.length}`);
{
  const d = detectOn(synthHumanoid());
  check('detect: synthetic biped = humanoid', d.kind === 'humanoid' && !d.refuse, `kind=${d.kind} overall=${d.overall}`);
  check('detect: synthetic biped overall confidence >= 50', d.overall >= 50, `overall=${d.overall}`);
  check('detect: head + neck confidence > 0 on a good mesh', d.confidence.head.confidence > 0 && d.confidence.neck.confidence > 0, `head=${d.confidence.head.confidence} neck=${d.confidence.neck.confidence}`);
  check('detect: facing is +Z on a front-facing mesh (toes forward)', d.facing.facing === '+Z', `facing=${d.facing.facing}`);
}
{
  const d = detectOn(synthQuadruped());
  check('detect: synthetic quadruped is REFUSED', d.refuse === true && d.kind === 'quadruped', `kind=${d.kind} refuse=${d.refuse}`);
  check('detect: refusal gives a reason + a suggestion', d.reason && d.reason.length > 5 && d.suggestion && d.suggestion.length > 5, d.reason);
}

// ---------- 4. AccuRIG standard skeleton ----------
check('skeleton: 44 standard joints defined', ACCURIG_SKELETON.length === 44, `n=${ACCURIG_SKELETON.length}`);
check('skeleton: 21 core roles defined', ACCURIG_CORE_ROLES.length === 21);
{
  const cov64 = skeletonCoverage(generateRig('standard64', 1.0).joints);
  check('skeleton: Standard 64 covers ALL 44 AccuRIG joints', cov64.covered === 44 && cov64.missing.length === 0, `covered=${cov64.covered}/44`);
  const cov133 = skeletonCoverage(generateRig('advanced133', 1.0).joints);
  check('skeleton: Advanced 133 covers ALL 44 AccuRIG joints', cov133.covered === 44, `covered=${cov133.covered}/44`);
  const cov35 = skeletonCoverage(generateRig('basic35', 1.0).joints);
  check('skeleton: Basic 35 misses only 2nd finger segments', cov35.missing.length === 10 && cov35.missing.every((m) => m.endsWith('2_L') || m.endsWith('2_R')), `missing=${cov35.missing.join(',')}`);
  check('skeleton: coverage of a 22-bone Mixamo rig is < 100% and honest', (() => {
    const mixamo = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].map((name) => ({ name }));
    const cov = skeletonCoverage(mixamo);
    // Mixamo's 22-bone skeleton has NO finger joints at all: 20 of the 44
    // standard joints (10 finger segments x 2 sides) are missing.
    return cov.covered === 24 && cov.missing.length === 20 && cov.missing.every((m) => /Thumb|Index|Middle|Ring|Pinky/.test(m));
  })(), 'Mixamo 22 bones -> 24/44 (no finger joints)');
}

// ---------- 5. Bone Heat ----------
{
  const rig = generateRig('standard64', 1.0);
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = rig.joints.map((j) => ({ a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name }));
  const positions = synthHumanoid();
  const triples = triplesOf(positions);
  const res = computeAutoWeights(triples, null, segments);
  check('boneheat: Bone Heat runs on synthetic verts', res.source === 'bone-heat', `source=${res.source}`);
  check('boneheat: 0 vertices unweighted', res.unweighted === 0, `unweighted=${res.unweighted}/${triples.length}`);
  check('boneheat: weights sum to ~1 per vertex', approx(res.maxDev, 0, 1e-6), `maxDev=${res.maxDev}`);
}

// ---------- 6. extreme poses + corrective (needs the real NeckFix rig) ----------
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
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]); minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const rigPositions = positions.map((v, i) => (i % 3 === 0 ? v - cx : i % 3 === 1 ? v - minY : v - cz));
  const indices = [];
  for (const p of prims) if (p.idx) for (let i = 0; i < p.idx.count; i++) indices.push(p.off + p.idx.data[i]);
  return { positions, rigPositions, indices, height: maxY - minY, bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }, verts: positions.length / 3 };
}
const measured = {};
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const rig = generateRig('standard64', an.height);
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = rig.joints.map((j) => ({ a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name }));
  const mapping = autoMap(rig.joints.map((j) => j.name)).map;
  const weightFor = weightForFromSegments(an.rigPositions, segments);
  const input = { positions: an.rigPositions, indices: an.indices.length ? an.indices : null, jointPositions: posByName, mapping, weightFor, height: an.height };

  const elbow = measureExtremePose(input, EXTREME_POSES[1], { cap: 1500 });
  check('extreme: elbow 90° pose measures p95/max', elbow.p95 != null && elbow.max != null, `p95=${elbow.p95?.toFixed(2)} max=${elbow.max?.toFixed(2)} passed=${elbow.passed}`);
  const suite = runExtremeSuite(input, { cap: 1500 });
  check('extreme: suite runs all 5 poses', suite.results.length === 5 && suite.total === 5, `passed=${suite.passed}/5 score=${suite.score}`);
  console.log('  extreme suite: ' + suite.results.map((r) => `${r.id} ${r.passed ? 'PASS' : 'FAIL'} p95=${r.p95?.toFixed(2)} max=${r.max?.toFixed(2)}`).join(' | '));
  const details = diagnoseExtremeDetails(input, { cap: 1500 });
  check('extreme: diagnostics return 6 detail checks', details.length === 6, `n=${details.length}`);
  const collapseL = details.find((d) => d.id === 'collapse-elbowL');
  check('extreme: left elbow collapse is measured', collapseL && collapseL.measured === true && collapseL.value != null, `collapse=${collapseL?.value?.toFixed(4)}`);
  // NOTE: no cap here on purpose — buildCorrectiveKey measures before/after
  // at its default cap (4000); passing a smaller cap would put the
  // corrected verts outside the re-measurement's sample set.
  const key = buildCorrectiveKey(input, 'elbowL');
  check('extreme: corrective shape key builds', key.ok === true, `verts=${key.verts} improved=${key.improved}`);
  if (key.ok) {
    check('extreme: corrective REDUCES elbow collapse', key.collapseAfter < key.collapseBefore, `before=${key.collapseBefore.toFixed(4)} after=${key.collapseAfter.toFixed(4)}`);
    measured.extreme = { suite: suite.results, collapseBefore: key.collapseBefore, collapseAfter: key.collapseAfter };
  }
  const cov = skeletonCoverage(rig.joints);
  check('extreme: Standard 64 rig on NeckFix covers AccuRIG skeleton', cov.covered === 44, `covered=${cov.covered}/44`);
} else {
  check('extreme: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}

// ---------- 7. real-file prep + detect ----------
if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_1.glb'));
  const d = detectHumanoid(an.positions, triplesOf(an.positions), an.height, an.bbox);
  check('real: nv2_1 neck confidence = 0 (real site neck error reproduced)', d.confidence.neck.confidence === 0, `neck=${d.confidence.neck.confidence}`);
  check('real: nv2_1 still detected as humanoid (not refused)', d.kind === 'humanoid' && d.refuse === false, `kind=${d.kind} overall=${d.overall}`);
  measured.nv2_1_detect = { overall: d.overall, neck: d.confidence.neck.confidence };
} else {
  check('real: nv2_1 file present', false, 'missing nhanvat2_1.glb');
}
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const d = detectHumanoid(an.positions, triplesOf(an.positions), an.height, an.bbox);
  check('real: NeckFix overall confidence >= 60 (measured 68)', d.overall >= 60, `overall=${d.overall}`);
  check('real: NeckFix head + neck confidence > 0', d.confidence.head.confidence > 0 && d.confidence.neck.confidence > 0, `head=${d.confidence.head.confidence} neck=${d.confidence.neck.confidence}`);
  const res = prepChecklist({ ...meshInput(an.positions), indices: an.indices.length ? an.indices : null });
  check('real: NeckFix prep checklist has 0 fails (warns are honest, not blocks)', res.failed === 0 && res.passed >= 7, `pass=${res.passed}/15 warn=${res.warned} fails=${res.checks.filter((c) => c.status === 'fail').map((c) => c.id).join(',') || 'none'}`);
  measured.neckfix_detect = { overall: d.overall, prepPass: res.passed };
} else {
  check('real: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}
if (existsSync(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'))) {
  const an = analyzeGLB(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'));
  const d = detectHumanoid(an.positions, triplesOf(an.positions), an.height, an.bbox);
  check('real: soidown REFUSED as quadruped (not rigged wrong)', d.refuse === true && d.kind === 'quadruped', `kind=${d.kind} refuse=${d.refuse}`);
  check('real: soidown refusal names the quadruped page (Hoạt ảnh)', d.suggestion && /Hoạt ảnh|Animation/.test(d.suggestion), d.suggestion);
  const res = prepChecklist(meshInput(an.positions));
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  check('real: soidown prep flags horizontal = fail', byId.horizontal === 'fail', `horiz=${byId.horizontal}`);
  measured.soidown_detect = { kind: d.kind, reason: d.reason };
} else {
  check('real: soidown file present', false, 'missing soidown_NeckFix_v3_Rigged.glb');
}

// ---------- 8. export presets ----------
check('export: 4 presets defined', listExportPresets().length === 4, listExportPresets().map((p) => p.id).join(','));
check('export: 23 roles defined', EXPORT_ROLES.length === 23);
for (const pid of ['unity', 'unreal', 'blender', 'iclone']) {
  const v = validatePreset(pid);
  check(`export: preset ${pid} maps all 23 roles, no unexplained dupes`, v.ok === true && v.missing.length === 0, v.note || `roles=${EXPORT_ROLES.length - v.missing.length}/23 dupes=${v.duplicates.length}`);
  check(`export: preset ${pid} has a post-import checklist (>= 5 items)`, EXPORT_PRESETS[pid].checklist.length >= 5, `items=${EXPORT_PRESETS[pid].checklist.length}`);
}
{
  const rig = generateRig('standard64', 1.0);
  const roleMap = autoMap(rig.joints.map((j) => j.name)).map;
  for (const pid of ['unity', 'unreal', 'blender', 'iclone']) {
    const renamed = renameJointsToExport(rig.joints, roleMap, pid);
    const names = renamed.map((j) => j.name);
    const unique = new Set(names);
    const allowed = pid === 'unity' || pid === 'blender' ? 2 : 0; // spine2/upperChest share a slot
    check(`export: rename to ${pid} keeps joints unique (except known shared slots)`, names.length - unique.size <= allowed, `joints=${names.length} unique=${unique.size}`);
    const table = presetBoneTable(pid, roleMap);
    check(`export: ${pid} bone table has 23 rows with export names`, table.length === 23 && table.every((t) => t.exportName), `rows=${table.length}`);
  }
}

// ---------- summary ----------
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) console.log('failed: ' + failedNames.join(', '));
const outPath = join(dirname(fileURLToPath(import.meta.url)), 'test-basicaccurig.json');
writeFileSync(outPath, JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log('wrote ' + outPath);
process.exit(fail ? 1 : 0);
