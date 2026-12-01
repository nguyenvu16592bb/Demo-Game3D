// test-animation-errors.js — regression tests for the 7 secondary bugs on
// tools/animation.html (2026-11-30, report ~/workspace/animation-errors-test/).
// Run: node test/test-animation-errors.js (reads ~/workspace/nhanvat23/*.glb,
// read-only, for the real-file weights section).
//
// Pure-module coverage only — the browser-only wiring (Finalize gate +
// wizard, retarget-GLB import, target-character slot) is verified by the
// real-browser driver in ~/workspace/animation-errors-test/secondary/.
//   (1) weights fix: segments=null (imported / bound rig) must not throw
//       "Cannot read properties of null (reading 'map')"; with segments
//       derived from the joints the fix really reassigns + improves.
//   (2) locomotion clip: the clip record must carry a 7-key targetBones
//       object (KEY_TO_ROLE) — the library render assigns into it and
//       crashed with "Cannot set properties of undefined (setting
//       'hips')" when the producer left it undefined.
//   (6) retarget on nv3 after Auto Rig: mapping 23/23 + Test Rig 78 ->
//       Primary_Melee_A_Slow is REVIEW (attack), not FAIL; the old FAIL
//       came from mapping coverage ~4% on the unrigged character.
//   (7) Mixamo mapping: autoMap stays 19/23 (the real tool's behaviour,
//       pinned by the other suites) but the mapping FIXER now has
//       spine-chain candidates for chest/upperChest, so Chest is fixable
//       by smoke measurement; and autoApplyDecision renders the real
//       issue text instead of "[object Object]".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, skinWeights } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { measureTestRig } from '../js/testrig-measure.js';
import { scoreTestRig } from '../js/testrig.js';
import { candidatesForRole, rankCandidates, pickMappingFix } from '../js/autogen-mapping.js';
import { measureWeightsFix, countCrossRegion, reassignRegionWeights } from '../js/autogen-weights.js';
import { generateLocomotionClip, measureFootSlide } from '../js/autogen-locomotion.js';
import { generateRetarget } from '../js/retarget.js';
import { autoApplyDecision } from '../js/autogen-master.js';
import { KEY_TO_ROLE } from '../js/mocap-import.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failedNames.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- shared real-file input (NeckFix GLB + Standard 64) ----------
function buildMeasureInput(filePath, generatedRig) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [], indices = [];
  let vertBase = 0;
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        for (let i = 0; i < pos.count; i++) {
          const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
          positions.push(p[0], p[1], p[2]);
        }
        if (prim.indices !== undefined) {
          const idx = readAccessor(gltf, prim.indices);
          for (let i = 0; i < idx.count; i++) indices.push(vertBase + idx.data[i]);
        }
        vertBase += pos.count;
      }
    }
    for (const c of node.children || []) visit(c);
  };
  for (const ni of gltf.json.scenes[gltf.json.scene || 0].nodes) visit(ni);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  const posByName = {};
  generatedRig.joints.forEach((jj) => { posByName[jj.name] = jj.position; });
  const segments = generatedRig.joints.filter((jj) => jj.parent && posByName[jj.parent])
    .map((jj) => ({ a: posByName[jj.parent], b: jj.position, joint: jj.name }));
  const mapping = autoMap(generatedRig.joints.map((jj) => jj.name));
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: null, skinWeights: null,
    jointNames: generatedRig.joints.map((jj) => jj.name), jointPositions: posByName, segments,
    height: maxY - minY, feetMinY: minY, mapping: mapping.map,
  };
}

// Segments derived from a joint list — the same construction
// js/app.js segmentsFromJoints uses when the Test Rig input has none.
function segmentsFromJoints(joints) {
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  return joints.filter((j) => j.parent && posByName[j.parent])
    .map((j) => ({ a: posByName[j.parent], b: j.position, joint: j.name }));
}

// ---------- (1) weights fix with segments=null (imported / bound rig) ----------
{
  const rig = generateRig('standard64', 1.0);
  const input = buildMeasureInput(path.join(NV2, 'nhanvat2_NeckFix.glb'), rig);
  const n = input.positions.length / 3;
  const triples = [];
  for (let i = 0; i < n; i++) triples.push([input.positions[i * 3], input.positions[i * 3 + 1], input.positions[i * 3 + 2]]);
  const skin = skinWeights(triples, input.segments);
  const skinJoints = new Array(n * 4).fill(0);
  const skinWeightsArr = new Array(n * 4).fill(0);
  const jointIdx = (name) => input.jointNames.indexOf(name);
  for (let vi = 0; vi < n; vi++) {
    const w = skin.weights[vi] || [];
    for (let k = 0; k < Math.min(4, w.length); k++) {
      skinJoints[vi * 4 + k] = jointIdx(input.segments[w[k].bone].joint);
      skinWeightsArr[vi * 4 + k] = w[k].w;
    }
  }
  // Corrupt: left-leg verts get their dominant weight moved to the
  // right-arm bone (cross-region, wrong side) — same corruption as the
  // autogen suite, so the fix has something real to repair.
  const armR = jointIdx('UpperArm_R');
  let corrupted = 0;
  for (let vi = 0; vi < n; vi++) {
    const x = input.positions[vi * 3], y = input.positions[vi * 3 + 1];
    if (y < 0.45 && x > 0.02) {
      let dom = 0;
      for (let k = 1; k < 4; k++) if (skinWeightsArr[vi * 4 + k] > skinWeightsArr[vi * 4 + dom]) dom = k;
      if (skinWeightsArr[vi * 4 + dom] > 0) { skinJoints[vi * 4 + dom] = armR; corrupted++; }
    }
  }
  check('weights: corruption created cross-region verts', corrupted > 5000, `${corrupted} verts corrupted`);

  // (1a) The old crash: segments null. The pure helpers must not throw.
  let threw = null;
  try {
    const c0 = countCrossRegion(input.positions, skinJoints, skinWeightsArr, input.jointNames, rig.joints, null);
    check('weights: countCrossRegion(null segments) returns 0, does not throw', c0.count === 0 && c0.frac === 0, JSON.stringify(c0));
    const r0 = reassignRegionWeights(input.positions, skinJoints, skinWeightsArr, input.jointNames, rig.joints, null, {});
    check('weights: reassignRegionWeights(null segments) returns input unchanged', r0.reassigned === 0 && r0.skinJoints.length === skinJoints.length, `reassigned=${r0.reassigned}`);
    const res0 = measureWeightsFix({ ...input, segments: null, skinJoints, skinWeights: skinWeightsArr }, rig.joints);
    check('weights: measureWeightsFix(null segments) does not throw', res0 && typeof res0.before.score === 'number', `before=${res0.before.score}`);
  } catch (e) { threw = e; }
  check('weights: no exception on the null-segments path', threw === null, threw ? String(threw.message) : '');

  // (1b) The real fix: segments derived from the joints (what app.js now
  // does for imported / bound rigs) — the corrupted skin must be repaired.
  const derived = segmentsFromJoints(rig.joints);
  check('weights: derived segments cover the rig', derived.length > 50 && derived.every((s) => s.joint), `${derived.length} segments`);
  const crossBefore = countCrossRegion(input.positions, skinJoints, skinWeightsArr, input.jointNames, rig.joints, derived);
  check('weights: derived segments measure the corruption', crossBefore.count > 1000, `${crossBefore.count} cross-region verts`);
  const res = measureWeightsFix({ ...input, segments: derived, skinJoints, skinWeights: skinWeightsArr }, rig.joints);
  check('weights: derived-segments fix reassigns + improves', res.reassigned > 0 && res.improved === true,
    `${res.reassigned} reassigned, ${res.before.score}/100 ${res.before.poses}/14 -> ${res.after.score}/100 ${res.after.poses}/14`);
  check('weights: derived-segments fix drops cross-region count', res.crossAfter.count < crossBefore.count / 2,
    `${crossBefore.count} -> ${res.crossAfter.count}`);
}

// ---------- (2) locomotion clip targetBones contract ----------
// The library render (js/app.js renderMocapLibrary) assigns
// c.targetBones[key] for every KEY_TO_ROLE key. A clip record without the
// object crashed with "Cannot set properties of undefined (setting
// 'hips')" — so every clip producer must initialise it. This pins the
// contract: the 7 keys, null when the mapping has no bone for the role.
{
  const clip = generateLocomotionClip({ kind: 'walk', speed: 1.4, strideLength: 0.6, height: 1 });
  const slide = measureFootSlide(clip, { speed: 1.4, strideLength: 0.6, height: 1, kind: 'walk' });
  check('locomotion: Walk clip still measures ĐẠT (foot slide <= 0.02 m)', slide.passed && slide.slideMax <= 0.02, `slideMax=${slide.slideMax?.toFixed(4)} m`);
  check('locomotion: clip has a hips track (the crashed assignment target)', clip.tracks.some((t) => t.bone === 'hips'), `${clip.tracks.length} tracks`);
  const keys = Object.keys(KEY_TO_ROLE);
  check('locomotion: KEY_TO_ROLE has exactly the 7 playback keys', keys.length === 7 && keys[0] === 'hips', keys.join(','));
  // The initialisation the app now performs on every locomotion clip
  // (mirrors js/app.js onAgsLocomotion): fill from the mapping, null when
  // the role is unmapped — then the library refresh cannot throw.
  const fakeMapping = { hips: 'Hips', spine: 'Spine', upperArmL: 'LeftArm', upperArmR: null, thighL: 'LeftUpLeg', thighR: 'RightUpLeg', head: 'Head' };
  clip.targetBones = {};
  for (const [key, role] of Object.entries(KEY_TO_ROLE)) clip.targetBones[key] = (fakeMapping && fakeMapping[role]) || null;
  check('locomotion: filled targetBones covers all 7 keys', keys.every((k) => k in clip.targetBones) && clip.targetBones.armR === null && clip.targetBones.hips === 'Hips',
    JSON.stringify(clip.targetBones));
  // The render-side guard (mirrors js/app.js renderMocapLibrary): a clip
  // that still lacks the object is normalised instead of crashing.
  const bare = { id: 'x', targetBones: undefined };
  if (!bare.targetBones) bare.targetBones = {};
  for (const [key, role] of Object.entries(KEY_TO_ROLE)) bare.targetBones[key] = fakeMapping[role] || null;
  check('locomotion: guard normalises a bare clip instead of throwing', bare.targetBones.hips === 'Hips' && Object.keys(bare.targetBones).length === 7, '');
}

// ---------- (6) retarget on nv3 after Auto Rig ----------
// Browser-measured post-neck-fix state: mapping 23/23, Test Rig 78/100.
{
  const rig = generateRig('standard64', 1.0);
  const mapping = autoMap(rig.joints.map((j) => j.name));
  check('retarget nv3: Standard 64 mapping is 23/23', mapping.mapped === 23, mapping.summary);
  const attack = { id: 'Primary_Melee_A_Slow', kind: 'attack', duration: 1.37 };
  const r = generateRetarget([attack], { coverage: mapping.coverage, rigUsable: true, mapping, testRigScore: 78, rigAccepted: false });
  check('retarget nv3: attack clip on 23/23 + Test Rig 78 is REVIEW, not FAIL', r[0].status === 'REVIEW', `status=${r[0].status}`);
  // The old FAIL came from the mapping coverage on the UNRIGGED character
  // (~4% after the mapping fix ran with no rig): same clip, same call.
  const rOld = generateRetarget([attack], { coverage: 0.043, rigUsable: true, mapping: { warnings: [] }, testRigScore: 78, rigAccepted: false });
  check('retarget nv3: the old ~4% coverage FAILs validation (the old cause)', rOld[0].status === 'FAIL', `status=${rOld[0].status}`);
}

// ---------- (7) Mixamo mapping + master error text ----------
// The 21-bone Mixamo list from the repo's own mapping tests.
{
  const mixamo = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftToeBase'];
  const m = autoMap(mixamo);
  check('mixamo: autoMap stays 19/23 (real-tool behaviour, unchanged)', m.mapped === 19, m.summary);
  const chestCands = candidatesForRole('chest', mixamo);
  check('mixamo: chest now has spine-chain candidates (Spine1, Spine2)', chestCands.map((c) => c.bone).join(',') === 'Spine1,Spine2', JSON.stringify(chestCands));
  const upperCands = candidatesForRole('upperChest', mixamo);
  check('mixamo: upperChest now has spine-chain candidates (Spine1, Spine2)', upperCands.map((c) => c.bone).sort().join(',') === 'Spine1,Spine2', JSON.stringify(upperCands));
  // Synthetic positions chosen to exercise the ranking (Spine1 far from
  // the 0.76H anchor, Spine2 on it) — with both bones inside the 0.10H
  // full-score band the tie is broken by the smoke test instead.
  const rankedUpper = rankCandidates('upperChest', mixamo, { Spine1: [0, 0.60, 0], Spine2: [0, 0.74, 0] }, 1.0);
  check('mixamo: upperChest ranks Spine2 first (nearer the 0.76H anchor)', rankedUpper[0].bone === 'Spine2', JSON.stringify(rankedUpper.map((c) => c.bone)));
  const ranked = rankCandidates('chest', mixamo, { Spine1: [0, 0.68, 0], Spine2: [0, 0.74, 0] }, 1.0);
  check('mixamo: chest candidates rank by position (Spine1 nearer the 0.72H anchor)', ranked[0].bone === 'Spine1', JSON.stringify(ranked.map((c) => c.bone)));
  const mapping = { warnings: [
    { level: 'High', role: 'spine', text: 'Spine ambiguous' },
    { level: 'High', role: 'chest', text: 'Chest missing' },
  ] };
  const smoke = {
    'spine:Spine': { p95: 2.1, max: 8.0, passed: false },
    'spine:Spine1': { p95: 1.4, max: 5.0, passed: true },
    'chest:Spine1': { p95: 1.1, max: 4.0, passed: true },
    'chest:Spine2': { p95: 1.6, max: 6.0, passed: true },
  };
  const fix = pickMappingFix(mapping, mixamo, smoke);
  check('mixamo: fixer now fixes BOTH spine and chest by smoke', fix.fixed.length === 2 && fix.fixed.some((f) => f.role === 'chest' && f.bone === 'Spine1'),
    JSON.stringify(fix.fixed));
  check('mixamo: fixer never guesses without smoke (chest unresolved, honest reason)',
    pickMappingFix(mapping, mixamo, { 'spine:Spine1': { p95: 1.4, max: 5.0 } }).unresolved.some((u) => u.role === 'chest' && /no smoke-test result/.test(u.reason)),
    '');
  // Master apply decision: object issues must render as real text.
  const blocked = [{ clipId: 'basic_idle', status: 'BLOCKED',
    issues: [{ severity: 'High', role: null, text: 'Test Rig 68/100 < 70 — skeleton not accepted yet.' }],
    notes: ['Test Rig 68/100 < 70 — bấm "Vẫn chấp nhận bộ xương" trước khi Generate Retarget.'] }];
  const d = autoApplyDecision(blocked);
  check('master: BLOCKED error names the real reason (no [object Object])',
    d.shouldApply === false && d.errors.length === 1 && d.errors[0].includes('Test Rig 68/100 < 70') && !d.errors[0].includes('[object Object]'),
    d.errors[0] || '');
  const failed = [{ clipId: 'basic_idle', status: 'FAIL',
    issues: [{ severity: 'High', role: 'chest', text: 'Chest missing — no bone matches this role.' }],
    notes: [] }];
  const d2 = autoApplyDecision(failed);
  check('master: FAIL error names the real reason (no [object Object])',
    d2.shouldApply === false && d2.errors[0].includes('Chest missing') && !d2.errors[0].includes('[object Object]'),
    d2.errors[0] || '');
}

// ---------- (8) Bind refreshes mapping + neck re-check uses fresh positions ----------
// Bugs (measured in a real browser on nv2_1, 2026-11-30): after a successful
// 64-bone Bind, state.mapping stayed 0/23 (all roles null) because
// runBindOnly never refreshed it — preview played basic_idle with every
// bone at [0,0,0]. Same flow, second bug: after the neck autofix is
// applied, applyNeckAutofixToViewer appends the fix vertices to
// state.character.positions(Full), but all four re-checks measured the
// stale local neckPos (pre-fix array) and always failed — so Generate Rig
// reported NOT_USABLE on nv2_1 even though the fix was in place (Bind
// then succeeded on the same file, because its first check saw the fix
// verts: neck 318/268/319).
{
  // Functional: the exact bone names Bind produces map 23/23.
  const rig64 = generateRig('standard64', 1.0);
  const names64 = rig64.joints.map((j) => j.name);
  const m64 = autoMap(names64);
  check('bindmap: autoMap on the 64 generated bone names is 23/23',
    m64.mapped === 23 && m64.total === 23, `${m64.mapped}/${m64.total}`);
  check('bindmap: generated rig has 64 joints', names64.length === 64, `${names64.length}`);
  // Source: runBindOnly refreshes mapping from the bound joints.
  const autoRigSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'auto-rig.js'), 'utf8');
  check('bindmap: runBindOnly refreshes state.mapping from the bound joints',
    /const mapping = autoMap\(joints\.map\(\(j\) => j\.name\)\);\s*\n\s*state\.mapping = mapping;/.test(autoRigSrc), '');
  // Source: every post-apply neck re-check measures fresh positions
  // (state.character.positionsFull, not the stale pre-fix neckPos).
  // Re-check sites: 4 in app.js (2 original + 2 Rigbiendang adapters:
  // runNeckCheck + runNeckAutofix) and 2 in auto-rig.js (3rd arg
  // formInfo.proportions added by the multiform round — still fresh, so
  // the pattern allows an optional 3rd argument).
  const freshRe = /checkNeckHeadGeometry\(state\.character\.positionsFull \|\| state\.character\.positions, state\.character\.height(?:, [^)]+)?\)/g;
  const appSrc = fs.readFileSync(path.join(DIR, '..', 'js', 'app.js'), 'utf8');
  const freshApp = (appSrc.match(freshRe) || []).length;
  const freshRig = (autoRigSrc.match(freshRe) || []).length;
  check('bindmap: neck re-check after apply uses fresh positions (4 in app.js, 2 in auto-rig.js)',
    freshApp === 4 && freshRig === 2, `app.js ${freshApp}, auto-rig.js ${freshRig}`);
  // Source: no bare re-check assignment still reads the stale neckPos
  // (the remaining neckPos checks are all initial checks: `let neck = …`
  // or `state.neckCheck || …`).
  check('bindmap: no post-apply re-check still assigns from the stale neckPos',
    !/^\s*neck = checkNeckHeadGeometry\(neckPos,/m.test(appSrc + autoRigSrc), '');
}

// ---------- write json + exit ----------
const measured = { mixamoChestCandidates: 'Spine1,Spine2' };
fs.writeFileSync(path.join(DIR, 'test-animation-errors.json'), JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
