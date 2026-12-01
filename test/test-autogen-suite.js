// test-autogen-suite.js — Auto Gen suite (rounds 6, items 1-8) + progress
// bar (retrofit). Node tests for the pure parts.
// Run: node test/test-autogen-suite.js (reads ~/workspace/nhanvat23/*.glb,
// read-only, for the real-file sections: async==sync Test Rig + weights
// fix on the deliberately corrupted NeckFix skin).
// The 6 mandatory contract checks:
//   (1) profile pick: 3 profiles, different scores -> highest wins.
//   (2) mapping fix: ambiguous Spine, 2 candidates -> lower-deformation one.
//   (3) weights fix: worst-region p95 drops after the fix (real file).
//   (4) LOD by budget: budget 25,000 -> chosen <= 25,000 tris, silhouette >= 95%.
//   (5) locomotion: foot slide <= 0.02 m at the given speed.
//   (6) face/fingers: solid-block hand -> cannot-separate, no fake finger bones.
// Plus: progress-bar math + cancel, master pipeline (full run / fail-stop /
// retry / cancel), auto-apply decision rule, async Test Rig == sync Test Rig,
// texture budget chooser, LOD async chooser == sync chooser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, skinWeights } from '../js/rig.js';
import { autoMap, applyManualFix } from '../js/mapping.js';
import { measureTestRig, measureTestRigAsync } from '../js/testrig-measure.js';
import { scoreTestRig } from '../js/testrig.js';
import { pickBestProfile, profileComparisonRows, winnerMargin } from '../js/autogen-profile.js';
import { candidatesForRole, rankCandidates, pickMappingFix, nameSimilarity } from '../js/autogen-mapping.js';
import { measureWeightsFix, worstRegionsFromMeasure, countCrossRegion } from '../js/autogen-weights.js';
import { chooseLODLevel, chooseLODLevelAsync, decimateToKeep, chooseTextureSetting } from '../js/autogen-budget.js';
import { locomotionParams, generateLocomotionClip, measureFootSlide } from '../js/autogen-locomotion.js';
import { faceBones, fingerBones, autoGenFaceAndFingers } from '../js/autogen-face.js';
import { createMasterPipeline, autoApplyDecision, MASTER_STEPS, DEFORM_STEP, masterSteps, runRigbiendangStep } from '../js/autogen-master.js';
import { clampPercent, computeETA, formatDuration, ProgressBar, createPipelineBar } from '../js/progress-bar.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failedNames.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- (1) best profile ----------
{
  const results = [
    { profileId: 'basic35', label: 'Basic 35', joints: 35, score: 70, poses: 12, posesTotal: 14 },
    { profileId: 'standard64', label: 'Standard 64', joints: 64, score: 83, poses: 13, posesTotal: 14 },
    { profileId: 'advanced133', label: 'Advanced 133', joints: 133, score: 80, poses: 13, posesTotal: 14 },
  ];
  const winner = pickBestProfile(results);
  check('profile: highest (poses, then score) wins', winner && winner.profileId === 'standard64', `winner=${winner?.profileId}`);
  const rows = profileComparisonRows(results);
  check('profile: comparison rows flag exactly one winner', rows.filter((r) => r.winner).length === 1 && rows.find((r) => r.winner).profileId === 'standard64');
  check('profile: losers say why', rows.filter((r) => !r.winner).every((r) => typeof r.reason === 'string' && r.reason.length > 0));
  const margin = winnerMargin(results);
  check('profile: margin over runner-up', margin.poses === 0 && margin.score === 3, `poses+${margin.poses} score+${margin.score}`);
  const tie = pickBestProfile([
    { profileId: 'a', joints: 64, score: 80, poses: 13 },
    { profileId: 'b', joints: 35, score: 80, poses: 13 },
  ]);
  check('profile: tie on poses+score -> fewest joints wins', tie.profileId === 'b');
  const withNull = pickBestProfile([
    { profileId: 'x', joints: 35, score: null, poses: null },
    { profileId: 'y', joints: 64, score: 60, poses: 10 },
  ]);
  check('profile: unmeasured profile can never win', withNull.profileId === 'y');
  check('profile: empty list -> null', pickBestProfile([]) === null);
}

// ---------- (2) mapping fix ----------
{
  const mixamo = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftToeBase'];
  check('mapping: Spine alias matches Spine + Spine1', nameSimilarity('spine', 'Spine') === 1 && nameSimilarity('spine', 'Spine1') === 1);
  const cands = candidatesForRole('spine', mixamo);
  check('mapping: spine candidates are Spine, Spine1, Spine2 (all spine bones)', cands.map((c) => c.bone).join(',') === 'Spine,Spine1,Spine2', cands.map((c) => c.bone).join(','));
  const mapping = { warnings: [
    { level: 'High', role: 'spine', text: 'Spine ambiguous' },
    { level: 'High', role: 'chest', text: 'Chest missing' },
  ] };
  const smoke = {
    'spine:Spine': { p95: 2.1, max: 8.0, passed: false },
    'spine:Spine1': { p95: 1.4, max: 5.0, passed: true },
  };
  const fix = pickMappingFix(mapping, mixamo, smoke);
  check('mapping: ambiguous Spine -> lower-deformation candidate Spine1',
    fix.fixed.length === 1 && fix.fixed[0].role === 'spine' && fix.fixed[0].bone === 'Spine1' && fix.fixed[0].p95 === 1.4,
    JSON.stringify(fix.fixed));
  // Chest on a Mixamo rig now HAS spine-chain candidates (Spine1/Spine2 —
  // the chest-level bones of that skeleton), but with no smoke measurement
  // for any of them it still stays unresolved: never guessed, only the
  // reason changed from "no candidate" to "no smoke-test result".
  check('mapping: Chest has chain candidates but stays unresolved without smoke (never guessed)',
    fix.unresolved.length === 1 && fix.unresolved[0].role === 'chest' && /no smoke-test result/.test(fix.unresolved[0].reason),
    JSON.stringify(fix.unresolved));
  check('mapping: chest candidates are the spine-chain bones Spine1, Spine2',
    candidatesForRole('chest', mixamo).map((c) => c.bone).join(',') === 'Spine1,Spine2',
    JSON.stringify(candidatesForRole('chest', mixamo)));
  check('mapping: chest is fixed once a smoke result exists (lowest p95 wins)',
    pickMappingFix(mapping, mixamo, { ...smoke, 'chest:Spine1': { p95: 1.1, max: 4.0 } }).fixed.some((f) => f.role === 'chest' && f.bone === 'Spine1'),
    '');
  check('mapping: fix table lists all 3 candidates with their smoke p95',
    fix.fixed[0].candidates.length === 3 && fix.fixed[0].candidates.some((c) => c.bone === 'Spine' && c.p95 === 2.1)
    && fix.fixed[0].candidates.some((c) => c.bone === 'Spine2' && c.p95 === null));
  const ranked = rankCandidates('spine', mixamo, { Spine: [0, 0.60, 0], Spine1: [0, 0.68, 0] }, 1.0);
  check('mapping: position score keeps Spine first when both sit on the anchor', ranked[0].bone === 'Spine' && ranked[0].posScore === 1);
}

// ---------- (2b) mapping fix on a Mixamo FBX rig: 20/23 -> 22/23 ----------
// The real FBX (nhanvat2_1_mixamo_202228, 41 joints) auto-maps 20/23 in the
// browser: every role maps except Spine (ambiguous) and Chest / UpperChest
// (missing). The 21-bone list above maps 19/23 only because it lacks the
// right toe bone; adding RightToeBase reproduces the FBX's 20/23 exactly.
// With a smoke result for BOTH High roles, the fixer must fix both —
// spine by smoke, chest by the spine-chain fallback (Spine1/Spine2) —
// and applying both fixes must land at 22/23 (UpperChest stays Medium).
{
  const mixamoFbx = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
  const mFbx = autoMap(mixamoFbx);
  check('mapping fbx: FBX bone set auto-maps 20/23 (Spine ambiguous, Chest + UpperChest missing)',
    mFbx.mapped === 20 && mFbx.warnings.filter((w) => w.level === 'High').map((w) => w.role).join(',') === 'spine,chest',
    mFbx.summary);
  const smokeFbx = {
    'spine:Spine': { p95: 2.1, max: 8.0, passed: false },
    'spine:Spine1': { p95: 1.4, max: 5.0, passed: true },
    'spine:Spine2': { p95: 1.8, max: 6.0, passed: true },
    'chest:Spine1': { p95: 1.1, max: 4.0, passed: true },
    'chest:Spine2': { p95: 1.6, max: 6.0, passed: true },
  };
  const fixFbx = pickMappingFix(mFbx, mixamoFbx, smokeFbx);
  check('mapping fbx: fixer fixes BOTH High roles (spine + chest) when both have smoke',
    fixFbx.fixed.length === 2 && fixFbx.fixed.some((f) => f.role === 'spine') && fixFbx.fixed.some((f) => f.role === 'chest') && fixFbx.unresolved.length === 0,
    JSON.stringify(fixFbx.fixed));
  let next = mFbx;
  for (const f of fixFbx.fixed) next = applyManualFix(next, f.role, f.bone);
  check('mapping fbx: applying both fixes lands at 22/23', next.mapped === 22 && Math.abs(next.coverage - 22 / 23) < 1e-9, next.summary);
  check('mapping fbx: only the Medium UpperChest warning remains', next.warnings.length === 1 && next.warnings[0].role === 'upperChest', JSON.stringify(next.warnings.map((w) => w.role)));
}

// ---------- (4) LOD by budget (synthetic bumpy grid, ~51k tris) ----------
const asyncLodEvents = [];
let measuredLodChosen = null;
let measuredWalkSlide = null;
function bumpyGrid(n = 160) {
  const positions = [], indices = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = i / n - 0.5, z = j / n - 0.5;
      const y = 0.1 * Math.sin(6 * Math.PI * x) * Math.cos(6 * Math.PI * z) + 0.05 * Math.sin(12 * Math.PI * x);
      positions.push(x, y, z);
    }
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  return { positions, indices };
}
{
  const grid = bumpyGrid();
  const origTris = Math.floor(grid.indices.length / 3);
  check('lod: synthetic grid has ~51k tris', origTris > 50000 && origTris < 52000, `${origTris} tris`);
  const lod = chooseLODLevel({
    triangles: origTris, budgetTris: 25000,
    decimateTo: (keep) => decimateToKeep(grid.positions, grid.indices, keep),
    refPositions: grid.positions, refIndices: grid.indices,
  });
  check('lod: budget 25,000 -> chosen level is within budget', lod.chosen.triangles <= 25000, `${lod.chosen.triangles} tris (keep ${lod.chosen.keep})`);
  measuredLodChosen = { keep: lod.chosen.keep, triangles: lod.chosen.triangles, silhouette: +lod.chosen.silhouette.toFixed(3) };
  check('lod: chosen level keeps silhouette >= 95%', lod.chosen.silhouette >= 0.95, `${(lod.chosen.silhouette * 100).toFixed(1)}%`);
  check('lod: all 8 levels tried', lod.tried.length === 8);
  check('lod: silhouette falls as the mesh shrinks (monotone-ish, first >= last)',
    lod.tried[0].silhouette >= lod.tried[lod.tried.length - 1].silhouette - 0.02,
    `${(lod.tried[0].silhouette * 100).toFixed(1)}% -> ${(lod.tried[lod.tried.length - 1].silhouette * 100).toFixed(1)}%`);
  const asyncLod = await chooseLODLevelAsync({
    triangles: origTris, budgetTris: 25000,
    decimateTo: (keep) => decimateToKeep(grid.positions, grid.indices, keep),
    refPositions: grid.positions, refIndices: grid.indices,
    onProgress: (d, t) => { asyncLodEvents.push([d, t]); },
  });
  check('lod async: same chosen level as sync', asyncLod.chosen.keep === lod.chosen.keep && asyncLod.chosen.triangles === lod.chosen.triangles,
    `sync keep ${lod.chosen.keep} vs async keep ${asyncLod.chosen.keep}`);
  check('lod async: progress reported for all 8 levels (2 events per level: start + done)',
    asyncLodEvents.length === 16 && asyncLodEvents[15][0] === 8 && asyncLodEvents[15][1] === 8, `${asyncLodEvents.length} events`);
  check('lod async: chosen geometry returned (no re-decimate needed)', asyncLod.chosenGeometry && asyncLod.chosenGeometry.triangles === asyncLod.chosen.triangles);
  const ctrl = new AbortController();
  let threwCancelled = false;
  try {
    await chooseLODLevelAsync({
      triangles: origTris, budgetTris: 25000,
      decimateTo: (keep) => decimateToKeep(grid.positions, grid.indices, keep),
      refPositions: grid.positions, refIndices: grid.indices,
      signal: ctrl.signal,
      onProgress: (d) => { if (d >= 2) ctrl.abort(); },
    });
  } catch (e) { threwCancelled = e.message === 'cancelled'; }
  check('lod async: cancel stops cleanly between levels', threwCancelled);
}

// ---------- texture budget ----------
{
  const r = chooseTextureSetting({ textures: [{ width: 1024, height: 1024, format: 'png', quality: 1 }], budgetBytes: 1000000 });
  check('texture: budget 1 MB -> chosen fits the budget', r.chosen.estBytes <= 1000000, `${r.chosen.estBytes} B (${r.chosen.format} ${r.chosen.maxDim}px q${r.chosen.quality})`);
  check('texture: chosen keeps quality proxy >= 95%', r.chosen.qualityProxy >= 0.95, r.chosen.qualityProxy.toFixed(3));
  check('texture: no downscale at 95% quality (proxy is honest about density)', r.chosen.maxDim === 1024, `maxDim=${r.chosen.maxDim}`);
  const r2 = chooseTextureSetting({ textures: [{ width: 1024, height: 1024, format: 'png', quality: 1 }], budgetBytes: 100000 });
  check('texture: unreachable budget is reported, not silently overshot',
    r2.chosen.fits === false && /not reachable/.test(r2.reason), r2.reason);
}

// ---------- (5) locomotion ----------
{
  const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, strideLength: 0.45, height: 1 });
  const mWalk = measureFootSlide(walk, { speed: 1.2, strideLength: 0.45, height: 1, kind: 'walk' });
  measuredWalkSlide = mWalk.slideMax == null ? null : +mWalk.slideMax.toFixed(5);
  check('locomotion: walk 1.2 m/s foot slide <= 0.02 m', mWalk.passed === true && mWalk.slideMax <= 0.02,
    `slideMax=${mWalk.slideMax?.toFixed(5)} m p95=${mWalk.slideP95?.toFixed(5)} m, stance frames=${mWalk.stanceFrames}`);
  check('locomotion: walk stance foot stays at ground height', mWalk.verticalMax <= 0.005, `verticalMax=${mWalk.verticalMax?.toFixed(5)} m`);
  const run = generateLocomotionClip({ kind: 'run', speed: 3.0, strideLength: 0.6, height: 1 });
  const mRun = measureFootSlide(run, { speed: 3.0, strideLength: 0.6, height: 1, kind: 'run' });
  check('locomotion: run 3.0 m/s foot slide <= 0.02 m', mRun.passed === true && mRun.slideMax <= 0.02,
    `slideMax=${mRun.slideMax?.toFixed(5)} m`);
  const legL = walk.tracks.find((t) => t.bone === 'legL');
  check('locomotion: clip loops seamlessly (last value = first value)',
    legL.values[legL.values.length - 1] === legL.values[0] && walk.frames >= 2, `${walk.frames} frames`);
  const p = locomotionParams({ kind: 'walk', speed: 1.2, strideLength: 0.45, height: 1 });
  check('locomotion: cycle duration = 2 steps / speed', approx(p.cycleDuration, (2 * 0.45) / 1.2), `${p.cycleDuration.toFixed(3)} s`);
  const clamped = locomotionParams({ kind: 'walk', speed: 1.2, strideLength: 2.0, height: 1 });
  check('locomotion: impossible stride is clamped, not faked', clamped.strideClamped === true && clamped.strideLength <= clamped.maxStride,
    `stride ${clamped.strideLength.toFixed(2)} <= max ${clamped.maxStride.toFixed(2)}`);
  check('locomotion: swing foot clearance is measured (rigid-leg limit, not hidden)',
    typeof mWalk.clearanceMin === 'number', `clearance p5=${mWalk.clearanceMin?.toFixed(4)} m`);
}

// ---------- (6) face + fingers ----------
function spherePoints(cx, cy, cz, r, count) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = (Math.PI * (1 + Math.sqrt(5))) * i;
    pts.push(cx + r * rad * Math.cos(th), cy + r * y, cz + r * rad * Math.sin(th));
  }
  return pts;
}
{
  const headPts = spherePoints(0, 0.9, 0, 0.09, 600);
  const face = faceBones(headPts, 1.0);
  check('face: smooth sphere head -> 5 face bones', face.bones.length === 5, face.bones.map((b) => b.name).join(','));
  check('face: no eye bumps -> confidence is estimated, not claimed measured', face.confidence === 'estimated' && face.eyes.found === false);
  check('face: head centre + radius measured from geometry (cap bias: the y>0.84H cut keeps only the upper cap, so the centroid sits above the sphere centre)',
    Math.abs(face.head.center[1] - 0.9) < 0.02 && Math.abs(face.head.radius - 0.09) < 0.02,
    `center y=${face.head.center[1].toFixed(3)} r=${face.head.radius.toFixed(3)}`);
  // Eye bumps: two protruding clusters -> measured eyes. The jitter is
  // kept inside one profile bin (±0.001 m) so each bump is a single strict
  // local maximum; wider jitter would split a bump across two bins and
  // kill the peak test (a real eye bump is one smooth cluster).
  const bumped = [...headPts];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 15; i++) {
      bumped.push(sx * 0.035 + (i % 3 - 1) * 0.001, 0.91 + (Math.floor(i / 3) % 3 - 1) * 0.001, 0.095);
    }
  }
  const face2 = faceBones(bumped, 1.0);
  check('face: symmetric eye bumps -> measured eyes', face2.confidence === 'measured' && face2.eyes.found === true,
    `eyeL=${JSON.stringify(face2.eyes.eyeL)}`);
  check('face: no head geometry -> no bones, honest reason', faceBones([], 1.0).bones.length === 0);

  // Solid-block (mitten) hand: one box, no separable fingers.
  const blockHand = [];
  for (let ix = 0; ix <= 8; ix++) for (let iy = 0; iy <= 8; iy++) for (let iz = 0; iz <= 4; iz++) {
    blockHand.push(-0.305 + (ix / 8) * 0.08, 0.41 + (iy / 8) * 0.08, -0.01 + (iz / 4) * 0.02);
  }
  const block = fingerBones(blockHand, 1.0, [-0.265, 0.49, 0], 'L');
  check('fingers: solid-block hand -> cannot separate, NO fake finger bones',
    block.separable === false && block.bones.length === 0 && /solid-block/.test(block.reason), block.reason);
  // 5-finger hand: 5 thin boxes with real gaps.
  const fiveHand = [];
  for (const fx of [-0.305, -0.285, -0.265, -0.245, -0.225]) {
    for (let ix = 0; ix < 3; ix++) for (let iy = 0; iy < 9; iy++) for (let iz = 0; iz < 3; iz++) {
      fiveHand.push(fx - 0.004 + (ix / 2) * 0.008, 0.41 + (iy / 8) * 0.08, -0.01 + (iz / 2) * 0.02);
    }
  }
  const five = fingerBones(fiveHand, 1.0, [-0.265, 0.49, 0], 'L');
  check('fingers: 5 separable fingers -> 10 finger bones (2 per finger)',
    five.separable === true && five.bones.length === 10, `${five.components} components, ${five.bones.length} bones`);
  const both = autoGenFaceAndFingers({ positions: [...headPts, ...fiveHand], height: 1.0 });
  check('face+fingers: orchestrator sums face + both hands', both.addedBones.length === both.summary.faceBones + both.summary.fingersLeft + both.summary.fingersRight,
    `${both.addedBones.length} bones total`);
  // Standard 64 rig names: the finger parent must be the rig's real hand
  // joint (Hand_L / Hand_R), not a made-up WristL/WristR.
  const withRig = autoGenFaceAndFingers({ positions: [...headPts, ...fiveHand], height: 1.0,
    jointPositions: { Hand_L: [-0.265, 0.49, 0], Hand_R: [0.265, 0.49, 0], Head: [0, 0.9, 0] } });
  // Finger chains: segment 2's parent is segment 1, so only the chain
  // ROOTS must hang off the hand joint — and no bone may use a made-up
  // WristL/WristR parent.
  check('face+fingers: Standard 64 hand joint resolves to Hand_L/Hand_R',
    withRig.handJointNames.L === 'Hand_L' && withRig.handJointNames.R === 'Hand_R' &&
    withRig.fingersL.bones.length > 0 && withRig.fingersL.bones[0].parent === 'Hand_L' &&
    withRig.fingersL.bones.every((b) => b.parent !== 'WristL' && b.parent !== 'WristR') &&
    (withRig.fingersR.bones.length === 0 || withRig.fingersR.bones[0].parent === 'Hand_R'),
    `L=${withRig.handJointNames.L} R=${withRig.handJointNames.R} rootParent=${withRig.fingersL.bones[0]?.parent}`);
}

// ---------- progress bar: pure math ----------
{
  check('progress: clampPercent bounds', clampPercent(-5) === 0 && clampPercent(150) === 100 && clampPercent(42.5) === 42.5 && clampPercent(NaN) === 0);
  check('progress: ETA null with no measurable rate', computeETA({ elapsedMs: 1000, done: 0, total: 10 }) === null && computeETA({ elapsedMs: 0, done: 2, total: 10 }) === null);
  check('progress: ETA = elapsed * remaining / done', computeETA({ elapsedMs: 1000, done: 2, total: 10 }) === 4000);
  check('progress: ETA 0 when done', computeETA({ elapsedMs: 500, done: 10, total: 10 }) === 0);
  check('progress: formatDuration', formatDuration(450) === '450 ms' && formatDuration(5000) === '5 s' && formatDuration(65000) === '1 ph 05 s' && formatDuration(null) === '—');
}

// ---------- progress bar: DOM class with a fake document ----------
class FakeEl {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.style = {}; this.textContent = '';
    this.className = ''; this.disabled = false; this.parentNode = null;
    this.classList = { _s: new Set(), add: (c) => this.classList._s.add(c), remove: (c) => this.classList._s.delete(c), contains: (c) => this.classList._s.has(c) };
    this._listeners = {};
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); }
  remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); this.parentNode = null; } }
  click() { (this._listeners.click || []).forEach((fn) => fn()); }
}
const fakeDoc = { createElement: (tag) => new FakeEl(tag) };
{
  const container = new FakeEl('div');
  const bar = new ProgressBar(container, { label: 'Test', doc: fakeDoc });
  check('progressbar: bar appended to its container', container.children.length === 1 && bar.root === container.children[0]);
  bar.setProgress(3, 10, 'Bước 3/10');
  check('progressbar: % = real fraction done/total', bar.fill.style.width === '30.0%' && bar.pctEl.textContent === '30%', `width=${bar.fill.style.width} pct=${bar.pctEl.textContent}`);
  check('progressbar: step label shown', bar.labelEl.textContent === 'Bước 3/10');
  bar.setProgress(10, 10);
  bar.complete('Xong');
  check('progressbar: complete -> 100% + finished', bar.pctEl.textContent === '100%' && bar.fill.style.width === '100.0%' && bar.finished === true);
  bar.destroy();

  let cancelled = false;
  const container2 = new FakeEl('div');
  const bar2 = new ProgressBar(container2, { label: 'Long', cancellable: true, doc: fakeDoc, onCancel: () => { cancelled = true; } });
  bar2.setProgress(1, 4);
  bar2.cancelBtn.click();
  check('progressbar: Cancel button marks cancelled + calls onCancel', bar2.cancelled === true && cancelled === true);
  check('progressbar: no progress after cancel', bar2.setProgress(4, 4) === bar2 && bar2.fill.style.width !== '100%');
  bar2.destroy();

  const container3 = new FakeEl('div');
  const { bar: bar3, signal } = createPipelineBar(container3, { label: 'Pipeline', doc: fakeDoc });
  bar3.cancelBtn.click();
  check('progressbar: createPipelineBar cancel aborts the signal', signal.aborted === true);
  bar3.destroy();

  const container4 = new FakeEl('div');
  const bar4 = new ProgressBar(container4, { label: 'Fail', doc: fakeDoc });
  bar4.fail('Lỗi bước 2: không có nhân vật');
  check('progressbar: fail keeps the bar + message', bar4.finished === true && bar4.labelEl.textContent === 'Lỗi bước 2: không có nhân vật');
  bar4.destroy();

  // start()/reset(): a finished bar must be reusable for the next run.
  const container5 = new FakeEl('div');
  const bar5 = new ProgressBar(container5, { label: 'Reuse', doc: fakeDoc });
  bar5.setProgress(5, 5);
  bar5.complete('Xong lần 1');
  check('progressbar: complete locks the bar', bar5.finished === true && bar5.pctEl.textContent === '100%');
  bar5.start(4, 'Lần 2');
  check('progressbar: start() resets a finished bar to 0%',
    bar5.finished === false && bar5.cancelled === false && bar5.pctEl.textContent === '0%' && bar5.labelEl.textContent === 'Lần 2',
    `finished=${bar5.finished} pct=${bar5.pctEl.textContent}`);
  bar5.setProgress(2, 4);
  check('progressbar: progress works again after start()', bar5.fill.style.width === '50.0%' && bar5.pctEl.textContent === '50%');
  bar5.complete('Xong lần 2');
  check('progressbar: second run completes', bar5.finished === true && bar5.pctEl.textContent === '100%');
  bar5.destroy();
}

// ---------- auto-apply decision rule (item 4) ----------
{
  check('autoapply: Ready -> apply', autoApplyDecision([{ clipId: 'a', status: 'Ready', issues: [] }]).shouldApply === true);
  check('autoapply: REVIEW with 0 issues -> apply', autoApplyDecision([{ clipId: 'a', status: 'REVIEW', issues: [] }]).shouldApply === true);
  check('autoapply: REVIEW with issues -> NEVER auto-apply',
    autoApplyDecision([{ clipId: 'a', status: 'REVIEW', issues: ['mapping 21/23'] }]).shouldApply === false);
  check('autoapply: FAIL -> never apply + lists the error',
    autoApplyDecision([{ clipId: 'a', status: 'FAIL', issues: ['Spine ambiguous'] }]).shouldApply === false
    && autoApplyDecision([{ clipId: 'a', status: 'FAIL', issues: ['Spine ambiguous'] }]).errors.length === 1);
  check('autoapply: empty results -> never apply', autoApplyDecision([]).shouldApply === false);
}

// ---------- master pipeline (item 1) with a fake api ----------
function fakeMasterApi(overrides = {}) {
  const calls = [];
  const api = {
    calls,
    log: () => {},
    runAutoRig: async () => { calls.push('rig'); return { ok: true, joints: 64 }; },
    measureTestRig: async () => { calls.push('testrig'); return { score: 65, posesPassed: 11, posesTotal: 14 }; },
    autoGenRefit: async () => { calls.push('autogen'); return { ok: true }; },
    fixMapping: async () => { calls.push('mapping'); return { ok: true, beforeCoverage: 19 / 23, afterCoverage: 1 }; },
    retargetBestClip: async () => { calls.push('retarget'); return { ok: true, clipId: 'basic_wave', clipName: 'Wave', status: 'Ready', result: { clipId: 'basic_wave', status: 'Ready', issues: [] } }; },
    autoApply: async () => { calls.push('apply'); return { ok: true }; },
    exportGLB: async () => { calls.push('export'); return { ok: true, bytes: 123456 }; },
    ...overrides,
  };
  return api;
}
{
  check('master: 7 steps in order', MASTER_STEPS.join(',') === 'rig,testrig,autogen,mapping,retarget,apply,export');
  const api = fakeMasterApi();
  const pipe = createMasterPipeline(api);
  const res = await pipe.runAll();
  check('master: full run reaches export', res.ok === true && api.calls.join(',') === 'rig,testrig,autogen,testrig,mapping,retarget,apply,export', api.calls.join(','));
  // (the second 'testrig' is the autogen step re-measuring after the refit)
  check('master: all steps done', MASTER_STEPS.every((s) => pipe.state.stepStatus[s] === 'done'));
  check('master: log has one entry per step or more', pipe.state.log.length >= 7);

  const api2 = fakeMasterApi({ retargetBestClip: async () => { api2.calls.push('retarget'); return { ok: false, reason: 'no clip selected' }; } });
  const pipe2 = createMasterPipeline(api2);
  const res2 = await pipe2.runAll();
  check('master: failing step stops the pipeline', res2.ok === false && res2.failedStep === 'retarget' && !api2.calls.includes('export'), `failed at ${res2.failedStep}, calls=${api2.calls.join(',')}`);
  api2.retargetBestClip = async () => { api2.calls.push('retarget'); return { ok: true, clipId: 'basic_wave', clipName: 'Wave', status: 'Ready', result: { clipId: 'basic_wave', status: 'Ready', issues: [] } }; };
  const res2b = await pipe2.retryFrom('retarget');
  check('master: retryFrom resumes at the failed step and finishes', res2b.ok === true && api2.calls.includes('export'));

  const api3 = fakeMasterApi({ score: 83 });
  api3.measureTestRig = async () => { api3.calls.push('testrig'); return { score: 83, posesPassed: 14, posesTotal: 14 }; };
  const pipe3 = createMasterPipeline(api3);
  await pipe3.runAll();
  check('master: autogen step skipped when Test Rig already >= 70', pipe3.state.stepStatus.autogen === 'skipped');

  const ctrl = new AbortController();
  const api4 = fakeMasterApi({ fixMapping: async () => { api4.calls.push('mapping'); ctrl.abort(); return { ok: true, beforeCoverage: 1, afterCoverage: 1 }; } });
  const pipe4 = createMasterPipeline(api4, { signal: ctrl.signal });
  const res4 = await pipe4.runAll();
  check('master: cancel between steps stops cleanly (no export, cancelled flag)',
    res4.ok === false && res4.cancelled === true && !api4.calls.includes('export') && !api4.calls.includes('retarget'),
    `calls=${api4.calls.join(',')}`);

  // S2: a 68/100 Mixamo rig — retarget is BLOCKED until the skeleton is
  // accepted, so the master stops at apply; retrying from 'apply' AFTER
  // accepting must re-run retarget (fresh verdict: REVIEW) and then
  // finish apply + export. Re-running apply alone against the stale
  // BLOCKED result would fail forever.
  let accepted5 = false;
  const api5 = fakeMasterApi({
    retargetBestClip: async () => {
      api5.calls.push('retarget');
      if (!accepted5) {
        return { ok: true, clipId: 'basic_idle', clipName: 'Idle', status: 'BLOCKED',
          result: { clipId: 'basic_idle', status: 'BLOCKED', issues: [{ severity: 'High', role: null, text: 'Test Rig 68/100 < 70 — skeleton not accepted yet.' }] } };
      }
      return { ok: true, clipId: 'basic_idle', clipName: 'Idle', status: 'REVIEW',
        result: { clipId: 'basic_idle', status: 'REVIEW', issues: [] } };
    },
  });
  const pipe5 = createMasterPipeline(api5);
  const res5 = await pipe5.runAll();
  check('master: BLOCKED retarget stops the pipeline at apply (never auto-applied, no export)',
    res5.ok === false && res5.failedStep === 'apply' && !api5.calls.includes('export'), `failed at ${res5.failedStep}, calls=${api5.calls.join(',')}`);
  check('master: apply error names the BLOCKED reason (no [object Object])',
    /Test Rig 68\/100 < 70/.test(res5.error || '') && !/\[object Object\]/.test(res5.error || ''), res5.error);
  accepted5 = true; // the user pressed "Vẫn chấp nhận bộ xương"
  const res5b = await pipe5.retryFrom('apply');
  check("master: retryFrom('apply') after accept re-runs retarget, then applies + exports",
    res5b.ok === true && api5.calls.filter((c) => c === 'retarget').length === 2 && api5.calls.includes('apply') && api5.calls.includes('export'),
    `calls=${api5.calls.join(',')}`);
  check("master: retryFrom('apply') leaves retarget + apply done (fresh REVIEW verdict)",
    pipe5.state.stepStatus.retarget === 'done' && pipe5.state.stepStatus.apply === 'done' && pipe5.state.stepDetail.retarget.status === 'REVIEW',
    `retarget=${pipe5.state.stepDetail.retarget.status}`);
}

// ---------- master pipeline: deform step (Rigbiendang, 2026-11-30) ----------
// Bước "Phát hiện + sửa biến dạng" đi ĐẦU pipeline khi công tắc
// "Tích vào Auto Gen" bật (includeDeformFix) — qua wrapper duy nhất
// runRigbiendangStep (AUTO-AI hook: 1 dòng đổi sang autoFix).
{
  check('deform: masterSteps(true) = 8 bước, deform đầu tiên', masterSteps(true).join(',') === 'deform,rig,testrig,autogen,mapping,retarget,apply,export');
  check('deform: masterSteps(false) = đúng 7 bước cũ', masterSteps(false).join(',') === MASTER_STEPS.join(','));
  check('deform: MASTER_STEPS không bị đổi (7 bước)', MASTER_STEPS.join(',') === 'rig,testrig,autogen,mapping,retarget,apply,export');

  // Wrapper gọi đúng fix được inject + trả kết quả của nó (không gọi module thật).
  const ctxSeen = [];
  const stubFix = async (ctx) => { ctxSeen.push(ctx); return { fixed: true, deformedAfter: false, jointsBefore: [{ name: 'RightArm', deg: 70 }] }; };
  const stubCtx = { getPose: () => ({}) };
  const wres = await runRigbiendangStep(stubCtx, { fix: stubFix });
  check('deform wrapper: gọi fix với đúng ctx, trả kết quả fix', wres.fixed === true && ctxSeen[0] === stubCtx);
  // Wrapper tôn trọng cancel trước khi chạy.
  const ctrlW = new AbortController(); ctrlW.abort();
  let threwCancelled = false;
  try { await runRigbiendangStep(stubCtx, { signal: ctrlW.signal, fix: stubFix }); } catch (e) { threwCancelled = e.message === 'cancelled'; }
  check('deform wrapper: signal đã hủy -> throw cancelled, không gọi fix', threwCancelled && ctxSeen.length === 1);

  const cleanFix = { fixed: true, deformedAfter: false, deformedBefore: true, jointsBefore: [{ name: 'mixamorig:RightArm', deg: 70 }], fixedJoints: ['mixamorig:RightArm'], joints: [], gates: { pass: true } };
  const gatesFailFix = { fixed: false, deformedAfter: false, deformedBefore: false, jointsBefore: [], fixedJoints: [], joints: [], gates: { pass: false, testRig: { score: 55, pass: false } } };

  // Deform chạy ĐẦU, pipeline đi hết tới export.
  const apiD = fakeMasterApi({ fixDeformation: async () => { apiD.calls.push('deform'); return cleanFix; } });
  const pipeD = createMasterPipeline(apiD, { includeDeformFix: true });
  const resD = await pipeD.runAll();
  check('deform: bật công tắc -> deform chạy đầu, pipeline xong hết', resD.ok === true && apiD.calls[0] === 'deform' && apiD.calls.includes('export'), apiD.calls.join(','));
  check('deform: stepStatus deform=done, state.steps có 8 bước', pipeD.state.stepStatus.deform === 'done' && pipeD.state.steps.length === 8);

  // Tư thế sạch nhưng gates còn FAIL (đo trước khi rig) -> pipeline vẫn tiếp tục.
  const apiG = fakeMasterApi({ fixDeformation: async () => { apiG.calls.push('deform'); return gatesFailFix; } });
  const resG = await createMasterPipeline(apiG, { includeDeformFix: true }).runAll();
  check('deform: tư thế sạch + gates FAIL trước khi rig -> vẫn tiếp tục tới export', resG.ok === true && apiG.calls.includes('export'));

  // Còn biến dạng sau sửa -> dừng ở deform, không export.
  const apiS = fakeMasterApi({ fixDeformation: async () => { apiS.calls.push('deform'); return { fixed: false, deformedAfter: true, joints: [{ name: 'mixamorig:RightArm', deg: 70 }], reason: 'Còn biến dạng sau sửa: mixamorig:RightArm 70°.' }; } });
  const resS = await createMasterPipeline(apiS, { includeDeformFix: true }).runAll();
  check('deform: còn biến dạng sau sửa -> dừng ở deform, không export', resS.ok === false && resS.failedStep === 'deform' && !apiS.calls.includes('export'), `failed at ${resS.failedStep}`);

  // Module chưa có -> bước skipped, pipeline chạy như cũ.
  const apiM = fakeMasterApi({ fixDeformation: async () => { apiM.calls.push('deform'); return { ok: true, skipped: true, reason: 'Module js/rigbiendang.js chưa tải được — bỏ qua bước sửa biến dạng.' }; } });
  const pipeM = createMasterPipeline(apiM, { includeDeformFix: true });
  const resM = await pipeM.runAll();
  check('deform: module chưa có -> bước skipped, pipeline vẫn xong', resM.ok === true && pipeM.state.stepStatus.deform === 'skipped');

  // autoFix shape: gates FAIL nhưng tư thế sạch (không có 'Còn lệch') -> tiếp tục.
  const apiA = fakeMasterApi({ fixDeformation: async () => { apiA.calls.push('deform'); return { fixed: false, rounds: 2, steps: [{ ok: true }], gates: { pass: false, testRig: { score: 55, pass: false } }, unfixable: [{ cause: 'skin-weight', reason: 'Test Rig 55 < 70 sau 2 vòng.' }], cancelled: false }; } });
  const resA = await createMasterPipeline(apiA, { includeDeformFix: true }).runAll();
  check('deform autoFix shape: gates FAIL + tư thế sạch -> vẫn tiếp tục', resA.ok === true && apiA.calls.includes('export'));

  // autoFix shape: còn lệch -> dừng ở deform.
  const apiA2 = fakeMasterApi({ fixDeformation: async () => { apiA2.calls.push('deform'); return { fixed: false, rounds: 2, steps: [], gates: { pass: false }, unfixable: [{ cause: 'pose-bake', reason: 'Còn lệch sau 2 vòng: mixamorig:RightArm 70°.' }], cancelled: false }; } });
  const resA2 = await createMasterPipeline(apiA2, { includeDeformFix: true }).runAll();
  check('deform autoFix shape: còn lệch -> dừng ở deform', resA2.ok === false && resA2.failedStep === 'deform');

  // retryFrom('deform'): lần đầu fail, lần sau fix xong -> chạy hết.
  let firstTry = true;
  const apiR = fakeMasterApi({ fixDeformation: async () => { apiR.calls.push('deform'); if (firstTry) { firstTry = false; return { fixed: false, deformedAfter: true, joints: [{ name: 'RightArm', deg: 70 }], reason: 'Còn biến dạng.' }; } return cleanFix; } });
  const pipeR = createMasterPipeline(apiR, { includeDeformFix: true });
  const resR1 = await pipeR.runAll();
  const resR2 = await pipeR.retryFrom('deform');
  check("deform: retryFrom('deform') sau khi fix xong -> chạy hết tới export", resR1.ok === false && resR2.ok === true && apiR.calls.includes('export'));

  // Tắt công tắc -> api.fixDeformation không được gọi (pipeline 7 bước cũ).
  const apiOff = fakeMasterApi({ fixDeformation: async () => { apiOff.calls.push('deform'); return cleanFix; } });
  const resOff = await createMasterPipeline(apiOff).runAll();
  check('deform: tắt công tắc -> không gọi fixDeformation, 7 bước cũ', resOff.ok === true && !apiOff.calls.includes('deform'));
}

// ---------- real file: async Test Rig == sync Test Rig ----------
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
let realFile = null;
{
  const rig = generateRig('standard64', 1.0);
  const input = buildMeasureInput(path.join(NV2, 'nhanvat2_NeckFix.glb'), rig);
  const sync = measureTestRig(input);
  const trSync = scoreTestRig(sync);
  const events = [];
  const asyncM = await measureTestRigAsync(input, { onProgress: (d, t, label) => events.push([d, t, label]) });
  const trAsync = scoreTestRig(asyncM);
  realFile = { input, rig, sync, trSync };
  check('testrig async: same score as sync on NeckFix', trAsync.score === trSync.score, `${trAsync.score} vs ${trSync.score}`);
  check('testrig async: same poses as sync', asyncM.poseChecks.passed === sync.poseChecks.passed, `${asyncM.poseChecks.passed}/14`);
  check('testrig async: same stretch p95/max', approx(asyncM.stretchP95, sync.stretchP95) && approx(asyncM.stretchMax, sync.stretchMax),
    `p95 ${asyncM.stretchP95?.toFixed(4)} max ${asyncM.stretchMax?.toFixed(2)}`);
  check('testrig async: same joints-inside + unmeasured list',
    asyncM.jointsInsideFrac === sync.jointsInsideFrac && JSON.stringify(asyncM.unmeasured) === JSON.stringify(sync.unmeasured));
  check('testrig async: progress reaches 23/23 with per-pose labels',
    events.length >= 23 && events[events.length - 1][0] === 23 && events[events.length - 1][1] === 23
    && events.some((e) => /tư thế 14\/14/.test(e[2])), `${events.length} events`);
  const ctrl = new AbortController();
  ctrl.abort();
  let threw = false;
  try { await measureTestRigAsync(input, { signal: ctrl.signal }); } catch (e) { threw = e.message === 'cancelled'; }
  check('testrig async: pre-aborted signal throws cancelled before measuring', threw);
}

// ---------- (3) weights fix on the real file (deliberately corrupted skin) ----------
{
  const { input, rig } = realFile;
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
  // Corrupt: left-leg verts (y < 0.45, x > 0.02) get their dominant weight
  // moved to the right-arm bone (cross-region, wrong side).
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
  const full = { ...input, skinJoints, skinWeights: skinWeightsArr };
  const crossBefore = countCrossRegion(input.positions, skinJoints, skinWeightsArr, input.jointNames, rig.joints, input.segments);
  const weightForBefore = (vi) => {
    const out = [];
    for (let k = 0; k < 4; k++) {
      const w = skinWeightsArr[vi * 4 + k] || 0;
      if (w <= 0) continue;
      const name = input.jointNames[skinJoints[vi * 4 + k]];
      if (name) out.push({ jointKey: name, w });
    }
    return out;
  };
  const worstBefore = worstRegionsFromMeasure({ positions: input.positions, weightFor: weightForBefore, jointPositions: input.jointPositions, mapping: input.mapping, joints: rig.joints });
  const maxP95Before = Math.max(...worstBefore.regions.map((r) => r.p95 ?? 0));
  const res = measureWeightsFix(full, rig.joints);
  check('weights: fix reassigns cross-region weights', res.reassigned > 0, `${res.reassigned} reassigned`);
  check('weights: cross-region count drops', res.crossAfter.count < crossBefore.count / 2, `${crossBefore.count} -> ${res.crossAfter.count}`);
  check('weights: Test Rig improves (poses + score)', res.improved === true && res.after.poses > res.before.poses,
    `${res.before.score}/100 ${res.before.poses}/14 -> ${res.after.score}/100 ${res.after.poses}/14`);
  const weightForAfter = (vi) => {
    const out = [];
    for (let k = 0; k < 4; k++) {
      const w = res.skinWeights[vi * 4 + k] || 0;
      if (w <= 0) continue;
      const name = input.jointNames[res.skinJoints[vi * 4 + k]];
      if (name) out.push({ jointKey: name, w });
    }
    return out;
  };
  const worstAfter = worstRegionsFromMeasure({ positions: input.positions, weightFor: weightForAfter, jointPositions: input.jointPositions, mapping: input.mapping, joints: rig.joints });
  const maxP95After = Math.max(...worstAfter.regions.map((r) => r.p95 ?? 0));
  check('weights: worst-region p95 drops after the fix', maxP95After < maxP95Before,
    `worst p95 ${maxP95Before.toFixed(3)} -> ${maxP95After.toFixed(3)}`);
}

// ---------- write json + exit ----------
const measured = {
  profileWinner: 'standard64',
  mappingSpineFix: 'Spine1',
  locomotionWalkSlideMax: measuredWalkSlide,
  lodBudget25000: measuredLodChosen,
  testRigAsyncScore: realFile ? realFile.trSync.score : null,
};
fs.writeFileSync(path.join(DIR, 'test-autogen-suite.json'), JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
