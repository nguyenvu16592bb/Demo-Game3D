// test-autorig-verify.js — tests for js/autorig-verify.js (CHECK + FIX loop:
// measure -> place-check -> fix -> re-measure, at most maxRounds rounds).
//
// Synthetic rig: generateRig('basic35', 1.8) + a humanoid mesh made of
// DISJOINT axis-aligned boxes (abutting, never overlapping — a joint inside
// two overlapping boxes gets an even ray-crossing count and reads as
// "outside"; abutting faces still double-count on one axis, but the 3-ray
// majority vote stays correct). Baseline measured on this rig (Node):
// score 99, joints-inside 35/35, poses 14/14, mapping 23/23, neck usable.
// Coverage:
//   1) clean rig passes every gate in round 1, nothing "fixed".
//   2) one joint displaced +150 mm is snapped back to the measured
//      landmark (remeasure stub) and the loop passes in round 2.
//   3) bad skin (half the verts unweighted) is re-bound with rig.js
//      skinWeights: unweighted 0.5 -> 0.
//   4) wrong mapping (head <-> foot swapped) is re-mapped by name.
//   5) maxRounds exhausted: stops after N rounds, unfixed with the real
//      reason, joint NOT silently moved.
//   6) no remeasure callback: the displaced joint is NOT invented —
//      position unchanged, unfixed reason 'no-remeasure'.
//   7) remeasure returning null: unfixed 'remeasure-returned-null'.
//   8) quadruped form routes to autoMapQuadruped (25 roles).
//   9) missing neck/head geometry: neck gate fails and is reported
//      unfixed as 'neck-geometry-missing' — never claimed fixed by a snap.
//  10) module hygiene: only the allowed read-only imports, no 'three',
//      no hard-coded Vietnamese strings.
// Run: node test/test-autorig-verify.js — writes test/test-autorig-verify.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRig } from '../js/rig.js';
import { autoMapWithFallbacks } from '../js/mapping.js';
import { verifyRig } from '../js/autorig-verify.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-autorig-verify.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const eq3 = (a, b, eps = 1e-9) => a && b && a.length === 3 && b.length === 3 &&
  Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps && Math.abs(a[2] - b[2]) <= eps;

// ---------- synthetic mesh: subdivided closed boxes ----------
function box(cx, cy, cz, hx, hy, hz, n = 3) {
  const pos = [], idx = [];
  const faces = [
    { u: [1, 0, 0], v: [0, 0, 1], c: [cx, cy + hy, cz] },
    { u: [1, 0, 0], v: [0, 0, 1], c: [cx, cy - hy, cz] },
    { u: [0, 0, 1], v: [0, 1, 0], c: [cx + hx, cy, cz] },
    { u: [0, 0, 1], v: [0, 1, 0], c: [cx - hx, cy, cz] },
    { u: [1, 0, 0], v: [0, 1, 0], c: [cx, cy, cz + hz] },
    { u: [1, 0, 0], v: [0, 1, 0], c: [cx, cy, cz - hz] },
  ];
  for (const f of faces) {
    const base = pos.length / 3;
    const uHalf = Math.abs(f.u[0]) ? hx : Math.abs(f.u[1]) ? hy : hz;
    const vHalf = Math.abs(f.v[0]) ? hx : Math.abs(f.v[1]) ? hy : hz;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const tu = -uHalf + (2 * uHalf * i) / n, tv = -vHalf + (2 * vHalf * j) / n;
      pos.push(f.c[0] + f.u[0] * tu + f.v[0] * tv, f.c[1] + f.u[1] * tu + f.v[1] * tv, f.c[2] + f.u[2] * tu + f.v[2] * tv);
    }
    // Outward winding: faces whose outward normal has a negative component
    // sum use the flipped triangle order (same rule as the probe script
    // that measured 35/35 joints-inside on this mesh).
    const flip = (f.c[0] - cx) + (f.c[1] - cy) + (f.c[2] - cz) < 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = base + i * (n + 1) + j, b = a + (n + 1), c = a + 1, d = b + 1;
      if (!flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  }
  return { pos, idx };
}
function merge(parts) {
  const pos = [], idx = [];
  for (const p of parts) { const b = pos.length / 3; pos.push(...p.pos); for (const i of p.idx) idx.push(b + i); }
  return { positions: pos, indices: idx };
}
function synthMesh({ withHead = true } = {}) {
  const B = (cx, cy, cz, hx, hy, hz) => box(cx, cy, cz, hx, hy, hz, 3);
  const parts = [
    B(0, 1.205, 0, 0.145, 0.215, 0.095),
    B(0, 0.93, 0, 0.10, 0.06, 0.085),
    B(0.27, 1.335, 0, 0.08, 0.085, 0.055),
    B(-0.27, 1.335, 0, 0.08, 0.085, 0.055),
    B(0.36, 1.125, 0, 0.06, 0.125, 0.05),
    B(-0.36, 1.125, 0, 0.06, 0.125, 0.05),
    B(0.396, 0.90, 0, 0.06, 0.10, 0.05),
    B(-0.396, 0.90, 0, 0.06, 0.10, 0.05),
    B(0.108, 0.75, 0, 0.06, 0.20, 0.07),
    B(-0.108, 0.75, 0, 0.06, 0.20, 0.07),
    B(0.126, 0.35, 0, 0.06, 0.20, 0.06),
    B(-0.126, 0.35, 0, 0.06, 0.20, 0.06),
    B(0.126, 0.075, 0.06, 0.06, 0.075, 0.12),
    B(-0.126, 0.075, 0.06, 0.06, 0.075, 0.12),
  ];
  if (withHead) parts.push(B(0, 1.46, 0, 0.05, 0.04, 0.05), B(0, 1.61, 0, 0.105, 0.11, 0.10));
  return merge(parts);
}

const rig = generateRig('basic35', 1.8);
const GOOD_POS = {};
for (const j of rig.joints) GOOD_POS[j.name] = [...j.position];
const mesh = synthMesh();
const baseInput = () => ({
  positions: mesh.positions, indices: mesh.indices,
  joints: rig.joints.map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] })),
  height: 1.8,
});
const remeasureStub = (name) => (GOOD_POS[name] ? [...GOOD_POS[name]] : null);
const findJoint = (res, name) => res.joints.find((j) => j.name === name);
const allGatesPass = (r) => r.gates.testRig && r.gates.mapping && r.gates.neck && r.gates.poses;

// ---------- 10) module hygiene (source-level, no execution needed) ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autorig-verify.js'), 'utf8');
  const imports = [...src.matchAll(/from\s+'(\.\/[^']+)'/g)].map((m) => m[1]);
  const allowed = ['./testrig-measure.js', './testrig.js', './mapping.js', './rig.js', './neck-autofix.js', './autorig-calibration.js'];
  check('hygiene: module imports only the allowed read-only modules',
    imports.length > 0 && imports.every((i) => allowed.includes(i)),
    `imports: ${imports.join(', ')}`);
  check('hygiene: module does not import three', !src.includes("'three'") && !src.includes('"three"'));
  check('hygiene: no hard-coded Vietnamese strings in js/autorig-verify.js',
    !/[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/.test(src),
    'diacritics scan');
  check('hygiene: module exports verifyRig', src.includes('export function verifyRig'));
}

// ---------- 1) clean rig ----------
const clean = verifyRig(baseInput());
check('clean: all 4 gates pass', allGatesPass(clean), JSON.stringify(clean.gates));
check('clean: testRig score >= 70', clean.testRig.score >= 70, `score=${clean.testRig.score}`);
check('clean: mapping 23/23', clean.mapping.mapped === 23 && clean.mapping.total === 23,
  `${clean.mapping.mapped}/${clean.mapping.total} (${clean.mapping.method})`);
check('clean: neck passes', clean.neck.pass === true);
check('clean: poses passed/total reported (14/14)', clean.testRig.poses.passed === 14 && clean.testRig.poses.total === 14,
  `${clean.testRig.poses.passed}/${clean.testRig.poses.total}`);
check('clean: passes in round 1 with no fixes', clean.rounds === 1 && clean.fixed.length === 0 && clean.unfixed.length === 0,
  `rounds=${clean.rounds} fixed=${clean.fixed.length} unfixed=${clean.unfixed.length}`);

// ---------- 2) one joint displaced +150 mm, snapped via remeasure ----------
const displaced = baseInput();
displaced.joints.find((j) => j.name === 'LeftForeArm').position[0] += 0.15;
const snapped = verifyRig(displaced, { remeasure: remeasureStub });
check('snap: all gates pass after the fix', allGatesPass(snapped), JSON.stringify(snapped.gates));
check('snap: loop took 2 rounds (measure -> snap -> re-measure)', snapped.rounds === 2, `rounds=${snapped.rounds}`);
{
  const fix = snapped.fixed.find((f) => f.joint === 'LeftForeArm' && f.action === 'snap-to-landmark');
  check('snap: fixed[] records the LeftForeArm snap with before/after',
    !!fix && eq3(fix.before, [0.51, 1.134, 0]) && eq3(fix.after, GOOD_POS.LeftForeArm),
    fix ? `before=[${fix.before}] after=[${fix.after}]` : 'no snap entry');
}
check('snap: final LeftForeArm position equals the measured landmark',
  eq3(findJoint(snapped, 'LeftForeArm').position, GOOD_POS.LeftForeArm),
  JSON.stringify(findJoint(snapped, 'LeftForeArm').position));
check('snap: nothing left unfixed', snapped.unfixed.length === 0, JSON.stringify(snapped.unfixed));

// ---------- 3) bad skin: half the verts unweighted -> re-bind ----------
{
  const bad = baseInput();
  const n = Math.floor(mesh.positions.length / 3);
  bad.skinJoints = []; bad.skinWeights = [];
  for (let vi = 0; vi < n; vi++) {
    if (vi < n / 2) { bad.skinJoints.push(0, 0, 0, 0); bad.skinWeights.push(1, 0, 0, 0); }
    else { bad.skinJoints.push(0, 0, 0, 0); bad.skinWeights.push(0, 0, 0, 0); }
  }
  const rebound = verifyRig(bad, { remeasure: remeasureStub });
  const fix = rebound.fixed.find((f) => f.role === 'skin-weights' && f.action === 'rebind-weights');
  check('rebind: fixed[] records the re-bind', !!fix, fix ? JSON.stringify(fix.after) : 'no rebind entry');
  check('rebind: unweighted fraction 0.5 -> 0', !!fix && fix.before.unweightedFrac === 0.5 && fix.after.unweightedFrac === 0,
    fix ? `${fix.before.unweightedFrac} -> ${fix.after.unweightedFrac}` : 'no rebind entry');
  check('rebind: all gates pass after the re-bind', allGatesPass(rebound), JSON.stringify(rebound.gates));
}

// ---------- 4) wrong mapping (head <-> foot swapped) -> re-mapped ----------
{
  const wrongMap = autoMapWithFallbacks(rig.joints.map((j) => j.name)).map;
  wrongMap.head = 'LeftFoot'; wrongMap.footL = 'Head';
  const remapped = verifyRig({ ...baseInput(), mapping: wrongMap });
  check('remap: final mapping puts head on Head and footL on LeftFoot',
    remapped.mapping.map.head === 'Head' && remapped.mapping.map.footL === 'LeftFoot',
    `head=${remapped.mapping.map.head} footL=${remapped.mapping.map.footL}`);
  check('remap: fixed[] records both role re-maps',
    remapped.fixed.filter((f) => f.action === 'remap-role').length === 2,
    remapped.fixed.map((f) => `${f.role}:${f.before}->${f.after}`).join(', '));
  check('remap: mapping gate 23/23', remapped.mapping.mapped === 23 && remapped.mapping.total === 23,
    `${remapped.mapping.mapped}/${remapped.mapping.total}`);
}

// ---------- 5) maxRounds exhausted ----------
{
  const inp = baseInput();
  inp.joints.find((j) => j.name === 'LeftForeArm').position[0] += 0.15;
  const capped = verifyRig(inp, { maxRounds: 1, remeasure: remeasureStub });
  check('maxRounds: stops after exactly 1 round', capped.rounds === 1, `rounds=${capped.rounds}`);
  check('maxRounds: LeftForeArm unfixed with reason max-rounds-reached',
    capped.unfixed.some((u) => u.joint === 'LeftForeArm' && u.reason === 'max-rounds-reached'),
    JSON.stringify(capped.unfixed));
  check('maxRounds: displaced joint NOT silently moved',
    eq3(findJoint(capped, 'LeftForeArm').position, [0.51, 1.134, 0]),
    JSON.stringify(findJoint(capped, 'LeftForeArm').position));
}

// ---------- 6) no remeasure: never invent a position ----------
{
  const inp = baseInput();
  inp.joints.find((j) => j.name === 'LeftForeArm').position[0] += 0.15;
  const noRe = verifyRig(inp);
  check('no-remeasure: displaced joint position unchanged',
    eq3(findJoint(noRe, 'LeftForeArm').position, [0.51, 1.134, 0]),
    JSON.stringify(findJoint(noRe, 'LeftForeArm').position));
  check("no-remeasure: unfixed reason is 'no-remeasure'",
    noRe.unfixed.some((u) => u.joint === 'LeftForeArm' && u.reason === 'no-remeasure'),
    JSON.stringify(noRe.unfixed));
  check('no-remeasure: no snap recorded for that joint',
    !noRe.fixed.some((f) => f.joint === 'LeftForeArm' && f.action === 'snap-to-landmark'));
}

// ---------- 7) remeasure returns null ----------
{
  const inp = baseInput();
  inp.joints.find((j) => j.name === 'LeftForeArm').position[0] += 0.15;
  const nullRe = verifyRig(inp, { remeasure: () => null });
  check("null-remeasure: unfixed reason is 'remeasure-returned-null'",
    nullRe.unfixed.some((u) => u.joint === 'LeftForeArm' && u.reason === 'remeasure-returned-null'),
    JSON.stringify(nullRe.unfixed));
  check('null-remeasure: joint unchanged',
    eq3(findJoint(nullRe, 'LeftForeArm').position, [0.51, 1.134, 0]));
}

// ---------- 8) quadruped form routes to autoMapQuadruped ----------
{
  const quadNames = ['Pelvis', 'Spine01', 'Spine02', 'Chest', 'Neck', 'Head',
    'Tail01', 'Tail02', 'Tail03', 'Shoulder_L', 'Shoulder_R',
    'FrontUpper_L', 'FrontUpper_R', 'FrontLower_L', 'FrontLower_R',
    'FrontPaw_L', 'FrontPaw_R', 'Hip_L', 'Hip_R',
    'HindUpper_L', 'HindUpper_R', 'HindLower_L', 'HindLower_R',
    'HindPaw_L', 'HindPaw_R'];
  const quadJoints = quadNames.map((name, i) => ({
    name, parent: i === 0 ? null : 'Pelvis', position: [0, 1.0 - i * 0.02, 0],
  }));
  const q = verifyRig({ positions: mesh.positions, indices: mesh.indices, joints: quadJoints, height: 1.8, form: 'quadruped' });
  check('quadruped: mapping uses the 25-role quadruped table',
    q.mapping.total === 25 && q.mapping.method === 'autoMapQuadruped',
    `${q.mapping.mapped}/${q.mapping.total} (${q.mapping.method})`);
  check('quadruped: all 25 roles mapped', q.mapping.mapped === 25, `${q.mapping.mapped}/25`);
}

// ---------- 9) missing neck/head geometry: honest unfixed, never "fixed" ----------
{
  const headless = synthMesh({ withHead: false });
  const r = verifyRig({ ...baseInput(), positions: headless.positions, indices: headless.indices });
  check('neck-missing: neck gate fails', r.gates.neck === false);
  check("neck-missing: unfixed has neck / 'neck-geometry-missing'",
    r.unfixed.some((u) => u.role === 'neck' && u.reason === 'neck-geometry-missing'),
    JSON.stringify(r.unfixed));
  check('neck-missing: no fixed entry claims the neck was fixed',
    !r.fixed.some((f) => f.role === 'neck'));
}

// ---------- 11) return shape + onProgress ----------
{
  const phases = [];
  const r = verifyRig(baseInput(), { onProgress: (p) => phases.push(p.phase) });
  check('shape: result has rounds/gates/testRig/mapping/neck/issues/fixed/unfixed/joints',
    ['rounds', 'gates', 'testRig', 'mapping', 'neck', 'issues', 'fixed', 'unfixed', 'joints']
      .every((k) => k in r));
  check('shape: gates has testRig/mapping/neck/poses booleans',
    ['testRig', 'mapping', 'neck', 'poses'].every((k) => typeof r.gates[k] === 'boolean'));
  check('shape: testRig.poses reports passed/total numbers',
    Number.isInteger(r.testRig.poses.passed) && Number.isInteger(r.testRig.poses.total));
  check('progress: onProgress saw measure + done phases',
    phases.includes('measure') && phases.includes('done'), phases.join(','));
}

const roundsToPass = [clean.rounds, snapped.rounds];
const avgRounds = +(roundsToPass.reduce((a, b) => a + b, 0) / roundsToPass.length).toFixed(2);
fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Auto Rig Pro Gen AI verify loop (js/autorig-verify.js): measure -> check -> fix -> re-measure, maxRounds 3. Synthetic rig: generateRig basic35 (1.8 m) + disjoint-box humanoid mesh. Baseline: score 99, joints-inside 35/35, poses 14/14, mapping 23/23, neck usable.',
  baseline: { score: clean.testRig.score, poses: clean.testRig.poses, mapping: `${clean.mapping.mapped}/${clean.mapping.total}`, rounds: clean.rounds },
  roundsToPass: { clean: clean.rounds, displaced150mm: snapped.rounds, average: avgRounds },
  gatesMostOftenFailing: 'joints-inside (single displaced joint) and skin weights (unweighted verts); the neck gate only fails when neck/head geometry is really missing, and the module cannot fix that by moving joints.',
  notDone: 'Real autorig-measure remeasure callback does not exist yet in this repo (js/autorig-measure.js / js/autorig-place.js belong to another builder and were absent at test time), so snapping was verified with a stub returning the known-good landmark. No real GLB was verified end-to-end here; the loop was only exercised on the synthetic rig.',
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
