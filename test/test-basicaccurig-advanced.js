// test-basicaccurig-advanced.js — Node tests for the AccuRIG Nâng cao
// (Character Creator) panel on tools/basicaccurig.html.
// Run: node test/test-basicaccurig-advanced.js
// Real file (read-only): ~/workspace/nhanvat23/nhanvat2_NeckFix.glb
// (skipped cleanly if missing). No THREE, no DOM — pure modules + glb-read.
// Format: one line per check, final summary line "N PASS / M FAIL".
import { existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  versionCompareRows, RIG_REGIONS, regionOf, selectRigRegions,
  optimizeDecimate, measureDecimateDeformation,
  addPhysicsSpring, measureSymmetryDeviation, forceSymmetry,
  filterFingersExtended, rotateThumb, setJointAxis, midpointPlace,
  applyPoseOffset, exaggeratePose, measureFootGap, fixFootGround,
  addTwistBones, measureWristTwist, measurePreserveVolume,
  maskJoints, maskedWeightFor, measureMaskedDeformation,
  searchSemanticClips, SEMANTIC_SAMPLES, normalizeSearchText,
} from '../js/basicaccurig-advanced.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { weightForFromSegments } from '../js/rig-autogen.js';
import { PACKS } from '../js/packs.js';

const MODELS = join(homedir(), 'workspace', 'nhanvat23');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failedNames.push(name); console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const measured = {};
const ALL_CLIPS = PACKS.flatMap((p) => p.clips.map((c) => ({ ...c, packId: p.id })));

// ---------- 1. version comparison ----------
{
  const rows = versionCompareRows();
  check('version: 12 comparison rows', rows.length === 12, `n=${rows.length}`);
  check('version: 8 CC-only features flagged advancedOnly', rows.filter((r) => r.advancedOnly).length === 8, `n=${rows.filter((r) => r.advancedOnly).length}`);
  check('version: facial + creature are "Không" on BOTH versions (honest)', rows.find((r) => r.id === 'facial').free === 'Không' && rows.find((r) => r.id === 'creature').cc.startsWith('Không'), 'facial/creature: no on both');
  check('version: free selective rigging = "Không", CC = "Có"', rows.find((r) => r.id === 'selective').free === 'Không' && rows.find((r) => r.id === 'selective').cc.startsWith('Có'));
}

// ---------- 2. selective rigging ----------
{
  const rig = generateRig('standard64', 1.0);
  check('selective: regionOf maps Standard 64 names', regionOf('UpperArm_L') === 'armL' && regionOf('Thigh_R') === 'legR' && regionOf('Head') === 'head' && regionOf('Chest') === 'torso' && regionOf('Thumb01_L') === 'handL');
  check('selective: regionOf maps Basic 35 names', regionOf('LeftArm') === 'armL' && regionOf('RightUpLeg') === 'legR' && regionOf('LeftHandThumb1') === 'handL');
  const sel = selectRigRegions(rig.joints, ['armL', 'armR']);
  check('selective: arms-only keeps arm joints + anchors', sel.joints.some((j) => j.name === 'UpperArm_L') && sel.joints.some((j) => j.name === 'Root') && !sel.joints.some((j) => j.name === 'Thigh_L'));
  check('selective: legs are reported removed', sel.removed.includes('Thigh_L') && sel.removed.includes('Calf_R'));
  check('selective: per-region counts add up', sel.perRegion.reduce((a, r) => a + r.before, 0) + sel.anchorsKept >= rig.joints.length - 2, `before-sum=${sel.perRegion.reduce((a, r) => a + r.before, 0)} anchors=${sel.anchorsKept} total=${rig.joints.length}`);
  check('selective: 8 regions defined', RIG_REGIONS.length === 8);
}

// ---------- 3. physics & spring bones ----------
{
  const rig = generateRig('standard64', 1.0);
  const s = addPhysicsSpring(rig.joints, 'Head', { count: 3 });
  check('spring: adds 3 spring joints to Head', s.joints.length === rig.joints.length + 3 && s.spring.joints.length === 3, `+${s.joints.length - rig.joints.length}`);
  check('spring: swing is measurable (> 0)', s.maxSwing > 0 && s.maxSwingDeg > 0, `swing=${s.maxSwing.toFixed(3)}m ${s.maxSwingDeg.toFixed(1)}°`);
  check('spring: unknown anchor reports an error, no crash', addPhysicsSpring(rig.joints, 'NoSuchBone').error != null);
  measured.spring = { maxSwing: s.maxSwing, maxSwingDeg: s.maxSwingDeg };
}

// ---------- 4. force symmetry ----------
{
  const rig = generateRig('standard64', 1.0);
  const cx = 0;
  const before = measureSymmetryDeviation(rig.joints, cx);
  check('symmetry: generated rig is already near-symmetric', before.maxDev < 0.01, `maxDev=${before.maxDev.toFixed(4)} pairs=${before.pairs}`);
  const perturbed = rig.joints.map((j) => (j.name === 'UpperArm_L' ? { ...j, position: [j.position[0] + 0.05, j.position[1], j.position[2]] } : { ...j, position: [...j.position] }));
  const devBefore = measureSymmetryDeviation(perturbed, cx);
  check('symmetry: +0.05 m perturbation is detected', devBefore.maxDev >= 0.049, `maxDev=${devBefore.maxDev.toFixed(4)}`);
  const fixed = forceSymmetry(perturbed, cx);
  check('symmetry: forceSymmetry drives deviation to ~0', fixed.after.maxDev < 1e-9, `after=${fixed.after.maxDev.toExponential(1)}`);
  check('symmetry: joint count preserved', fixed.joints.length === rig.joints.length);
}

// ---------- 5. hand rig ----------
{
  const rig = generateRig('standard64', 1.0);
  const f4 = filterFingersExtended(rig.joints, 4);
  check('fingers: count 4 keeps Ring, drops Pinky', f4.joints.some((j) => j.name === 'Ring01_L') && !f4.joints.some((j) => j.name === 'Pinky01_L') && f4.removed.length === 4);
  const f3 = filterFingersExtended(rig.joints, 3);
  check('fingers: count 3 keeps only Thumb/Index/Middle', f3.joints.filter((j) => /^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)).every((j) => /^(Thumb|Index|Middle)/.test(j.name)) && f3.removed.length === 8);
  const f6 = filterFingersExtended(rig.joints, 6);
  check('fingers: count 6 adds Extra01/Extra02 on both sides', f6.added.length === 4 && f6.added.includes('Extra01_L') && f6.added.includes('Extra02_R'));
  const f0 = filterFingersExtended(rig.joints, 0);
  check('fingers: count 0 removes all finger joints', !f0.joints.some((j) => /^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)) && f0.removed.length === 20);
  const rot = rotateThumb(rig.joints, 'L', 30);
  check('thumb: rotateThumb moves thumb joints, keeps base fixed', rot.rotated.length >= 2 && rot.rotated.includes('Thumb01_L'));
  const baseBefore = rig.joints.find((j) => j.name === 'Thumb01_L').position;
  const baseAfter = rot.joints.find((j) => j.name === 'Thumb01_L').position;
  check('thumb: thumb base does not move', approx(baseAfter[0], baseBefore[0]) && approx(baseAfter[1], baseBefore[1]) && approx(baseAfter[2], baseBefore[2]));
  const ax = setJointAxis(rig.joints, 'UpperArm_L', [0, 0, 1]);
  check('axis: setJointAxis stores the axis', ax.ok === true && ax.joints.find((j) => j.name === 'UpperArm_L').axis.join(',') === '0,0,1');
  check('axis: unknown joint fails honestly', setJointAxis(rig.joints, 'Nope', [1, 0, 0]).ok === false);
}

// ---------- 6. pose offset / foot ground ----------
{
  const rig = generateRig('standard64', 1.0);
  const off = applyPoseOffset(rig.joints, { Root: [0, 0.01, 0] }, 2);
  const hips = off.joints.find((j) => j.name === 'Root');
  const hips0 = rig.joints.find((j) => j.name === 'Root');
  check('pose-offset: exaggerate 2x doubles the delta', approx(hips.position[1] - hips0.position[1], 0.02), `dy=${(hips.position[1] - hips0.position[1]).toFixed(3)}`);
  const ex = exaggeratePose(rig.joints, 1.2, 'Root');
  const head0 = rig.joints.find((j) => j.name === 'Head');
  const head1 = ex.joints.find((j) => j.name === 'Head');
  const root1 = ex.joints.find((j) => j.name === 'Root');
  const d0 = Math.hypot(head0.position[0] - hips0.position[0], head0.position[1] - hips0.position[1], head0.position[2] - hips0.position[2]);
  const d1 = Math.hypot(head1.position[0] - root1.position[0], head1.position[1] - root1.position[1], head1.position[2] - root1.position[2]);
  check('pose-offset: cartoon exaggerate 1.2x scales head distance', approx(d1 / d0, 1.2, 0.01), `ratio=${(d1 / d0).toFixed(3)}`);
  const gap0 = measureFootGap(rig.joints, 0);
  const lifted = rig.joints.map((j) => ({ ...j, position: [j.position[0], j.position[1] + 0.05, j.position[2]] }));
  const gap = measureFootGap(lifted, 0);
  check('foot-gap: +0.05 m lift is measured (on top of the rig-frame baseline)', gap.gap != null && approx(gap.gap, (gap0.gap ?? 0) + 0.05, 0.005), `gap=${gap.gap?.toFixed(3)} baseline=${gap0.gap?.toFixed(3)} foot=${gap.foot}`);
  const fixed = fixFootGround(lifted, 0);
  check('foot-gap: fixFootGround brings feet back to ground', fixed.gapAfter != null && Math.abs(fixed.gapAfter) < 0.002, `gapAfter=${fixed.gapAfter?.toFixed(4)}`);
}

// ---------- 7. twist bones + preserve volume (needs real NeckFix) ----------
// ---------- 8. joint masking (needs real NeckFix) ----------
// ---------- 9. midpoint placement (needs real NeckFix) ----------
// ---------- 10. decimate (needs real NeckFix) ----------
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
  return { positions, rigPositions, indices, height: maxY - minY, verts: positions.length / 3 };
}
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  const rig = generateRig('standard64', an.height);
  const posByName = {};
  rig.joints.forEach((j) => { posByName[j.name] = j.position; });
  const segments = rig.joints.map((j) => ({ a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name }));
  const mapping = autoMap(rig.joints.map((j) => j.name)).map;
  const weightFor = weightForFromSegments(an.rigPositions, segments);
  const input = { positions: an.rigPositions, indices: an.indices.length ? an.indices : null, jointPositions: posByName, mapping, weightFor, height: an.height };

  // Twist bones: Standard 64 already has them; Basic 35 gets 8.
  const tw64 = addTwistBones(rig.joints);
  check('twist: Standard 64 already has all 8 twist bones', tw64.added.length === 0, `added=${tw64.added.length}`);
  const rig35 = generateRig('basic35', an.height);
  const tw35 = addTwistBones(rig35.joints);
  check('twist: Basic 35 gains exactly 8 twist bones', tw35.added.length === 8, `added=${tw35.added.join(',')}`);
  const wBefore = measureWristTwist(input, 'L', { cap: 1500 });
  const wAfter = measureWristTwist(input, 'L', { cap: 1500, twistBone: 'ForeArmTwist_L' });
  check('twist: wrist 90° measured on both sides of the comparison', wBefore.p95 != null && wAfter.p95 != null && wBefore.count > 0, `before p95=${wBefore.p95?.toFixed(3)} after p95=${wAfter.p95?.toFixed(3)} count=${wBefore.count}`);
  check('twist: half-angle twist bone REDUCES wrist collapse (Standard 64 skin)', wAfter.p95 < wBefore.p95, `before=${wBefore.p95?.toFixed(3)} after=${wAfter.p95?.toFixed(3)}`);
  measured.wrist = { before: wBefore.p95, after: wAfter.p95, count: wBefore.count };

  // Preserve volume via corrective key.
  const pv = measurePreserveVolume(input, 'elbowL');
  check('volume: preserve-volume measurement runs', pv.ok === true && pv.before != null && pv.after != null, `before=${pv.before?.toFixed(4)} after=${pv.after?.toFixed(4)}`);
  check('volume: corrective key reduces elbow collapse', pv.after < pv.before, `improvement=${pv.improvementPct?.toFixed(1)}%`);
  measured.preserveVolume = { before: pv.before, after: pv.after, improvementPct: pv.improvementPct };

  // Joint masking: mask the whole left arm, rotate it 120° — skin must not follow.
  const leftArm = rig.joints.filter((j) => /_L$/.test(j.name) && /UpperArm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Twist/.test(j.name)).map((j) => j.name);
  const masked = maskJoints(rig.joints, leftArm);
  check('mask: left arm masked (17 joints)', masked.masked.length === 17 && masked.joints.length === rig.joints.length - 17, `masked=${masked.masked.length} kept=${masked.joints.length}`);
  const md = measureMaskedDeformation(input, leftArm, [{ role: 'upperArmL', axis: [0, 0, 1], angleDeg: 120 }]);
  check('mask: masked region deformation = 0 when the arm rotates 120°', md.ok === true && md.maxDisp === 0 && md.count > 0, `maxDisp=${md.maxDisp} verts=${md.count}`);
  measured.masked = { maxDisp: md.maxDisp, count: md.count };
  const wf = maskedWeightFor(weightFor, leftArm);
  check('mask: maskedWeightFor drops masked bones and renormalizes', (() => {
    for (let vi = 0; vi < 2000; vi += 7) {
      const ws = wf(vi);
      if (ws.some((w) => leftArm.includes(w.jointKey))) return false;
      const sum = ws.reduce((a, w) => a + w.w, 0);
      if (ws.length && Math.abs(sum - 1) > 1e-6) return false;
    }
    return true;
  })());

  // Midpoint placement: push 3 joints outside the mesh, pull them back in.
  // (Baseline: the stock height-ratio Standard 64 rig already has some
  // joints outside this chibi mesh — midpointPlace fixes ALL of them.)
  const baseMp = midpointPlace(rig.joints, an.rigPositions, an.indices);
  const pushed = rig.joints.map((j) => {
    if (j.name === 'Hand_L') return { ...j, position: [j.position[0] + 0.3, j.position[1], j.position[2]] };
    if (j.name === 'Foot_L') return { ...j, position: [j.position[0], j.position[1], j.position[2] + 0.3] };
    if (j.name === 'Head') return { ...j, position: [j.position[0], j.position[1] + 0.2, j.position[2]] };
    return { ...j, position: [...j.position] };
  });
  const mp = midpointPlace(pushed, an.rigPositions, an.indices);
  const alreadyOut = ['Hand_L', 'Foot_L', 'Head'].filter((n) => baseMp.moved.some((m) => m.name === n)).length;
  check('midpoint: pushed joints are detected outside (baseline + newly pushed)', mp.outsideBefore === baseMp.outsideBefore + (3 - alreadyOut), `before=${mp.outsideBefore} baseline=${baseMp.outsideBefore} alreadyOut=${alreadyOut}`);
  check('midpoint: 0 joints outside after placement', mp.outsideAfter === 0, `after=${mp.outsideAfter} still=${(mp.stillOutside || []).join(',')}`);
  check('midpoint: moved list includes the 3 pushed joints', ['Hand_L', 'Foot_L', 'Head'].every((n) => mp.moved.some((m) => m.name === n)) && mp.moved.length === mp.outsideBefore, `moved=${mp.moved.length}`);
  measured.midpoint = { baseline: baseMp.outsideBefore, before: mp.outsideBefore, after: mp.outsideAfter };

  // Decimate: 52,016 tris -> 25,000 with deformation delta <= 0.5.
  const dec = optimizeDecimate(an.rigPositions, an.indices, 25000);
  check('decimate: tris drop 52,016 -> ~25,000', dec.beforeTris === 52016 && dec.afterTris > 20000 && dec.afterTris <= 26000, `${dec.beforeTris} -> ${dec.afterTris}`);
  check('decimate: honest note says NOT real InstaLOD', /KHÔNG phải InstaLOD/.test(dec.note));
  const dd = measureDecimateDeformation(input, segments, 25000);
  check('decimate: elbow p95 does not grow past +0.5 after decimation', dd.ok === true && dd.delta != null && dd.delta <= 0.5, `before=${dd.beforeP95?.toFixed(3)} after=${dd.afterP95?.toFixed(3)} delta=${dd.delta?.toFixed(3)}`);
  measured.decimate = { beforeTris: dd.beforeTris, afterTris: dd.afterTris, delta: dd.delta };
} else {
  check('real: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}

// ---------- 11. semantic search ----------
{
  check('semantic: normalize strips VI diacritics', normalizeSearchText('Lén lút rình rập!') === 'len lut rinh rap');
  check('semantic: 6 samples defined (3 EN + 3 VI)', SEMANTIC_SAMPLES.length === 6 && SEMANTIC_SAMPLES.filter((s) => s.lang === 'EN').length === 3 && SEMANTIC_SAMPLES.filter((s) => s.lang === 'VI').length === 3);
  for (const s of SEMANTIC_SAMPLES) {
    const r = searchSemanticClips(ALL_CLIPS, s.query);
    check(`semantic: "${s.query}" -> ${s.expect}`, r.top && r.top.id === s.expect, `top=${r.top?.id} score=${r.top?.score}`);
  }
  const empty = searchSemanticClips(ALL_CLIPS, '');
  check('semantic: empty query returns no groups', empty.groups.length === 0 && empty.top === null);
  const hurt = searchSemanticClips(ALL_CLIPS, 'ouch');
  check('semantic: "ouch" group is flagged nearest (no dedicated pain clip)', hurt.top && hurt.top.nearest === true, `nearest=${hurt.top?.nearest}`);
  const unknown = searchSemanticClips(ALL_CLIPS, 'quantum chromodynamics');
  check('semantic: unknown query returns no groups', unknown.groups.length === 0);
  measured.semanticSamples = SEMANTIC_SAMPLES.map((s) => ({ q: s.query, top: searchSemanticClips(ALL_CLIPS, s.query).top?.id }));
}

// ---------- summary ----------
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) console.log('failed: ' + failedNames.join(', '));
const outPath = join(dirname(fileURLToPath(import.meta.url)), 'test-basicaccurig-advanced.json');
writeFileSync(outPath, JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log('wrote ' + outPath);
process.exit(fail ? 1 : 0);
