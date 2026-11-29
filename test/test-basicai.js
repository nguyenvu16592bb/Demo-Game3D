// test-basicai.js — Node tests for the Basic AI Studio page
// (tools/basicAI.html): pure modules js/basicai-*.js + real GLB files
// (read-only, ~/workspace/nhanvat23/) for the AI Rig best-profile pick.
// Run: node test/test-basicai.js
import { writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { generateRig } from '../js/rig.js';
import { checkNeckHeadGeometry } from '../js/rig.js';
import { computeNeckAutofix } from '../js/neck-autofix.js';
import { measureRig } from '../js/rig-autogen.js';
import { pickBestProfile, profileComparisonRows } from '../js/autogen-profile.js';
import { autoMap } from '../js/mapping.js';
import { generateProceduralClip } from '../js/packs.js';
import { detectQuadruped } from '../js/rig-quadruped.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { clampPercent, overallPercent, formatElapsed, formatETA, estimateETA, createProgressTracker } from '../js/basicai-progress.js';
import { measureCollapse, buildCorrectiveKey, applyShapeKeyDeltas, CORRECTIVE_JOINTS } from '../js/basicai-corrective.js';
import { switchParent, composeWorld, recordSwitch, parentAtTime } from '../js/basicai-parent.js';
import { solveThreeBoneIK, splineIKJoints, sampleCatmullRom, arcLengthResample } from '../js/basicai-splineik.js';
import { buildBoneChainFromCurve, presetCurves } from '../js/basicai-curve.js';
import { blendLayers, layerSummary } from '../js/basicai-layers.js';
import { splitRig, clipBonesMissingFromDeform, cleanHierarchy } from '../js/basicai-gamerig.js';
import { bakeClipToDeform, bakeCoverage } from '../js/basicai-bakery.js';
import { chooseAutoSettings, clipMotionEnergy, findActiveRange, trimToActiveRange, seamError, loopCrossfade, expandLandmarkFrames, BASICAI_VIDEOMOCAP_STEP_COUNT } from '../js/basicai-videomocap.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODELS = join(homedir(), 'workspace', 'nhanvat23');
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- 1. progress bar math (own module, never fabricated ETA) ----------
check('progress: clampPercent clamps', clampPercent(150) === 100 && clampPercent(-5) === 0 && clampPercent(42.5) === 42.5);
check('progress: overallPercent(1,4) = 25', overallPercent(1, 4) === 25);
check('progress: overallPercent(0 units) = 0 not 100', overallPercent(0, 0) === 0);
check('progress: formatElapsed 75s = 1m15s', formatElapsed(75) === '1m15s' && formatElapsed(9) === '9s');
check('progress: formatETA null when unmeasurable', formatETA(null) === null && formatETA(NaN) === null);
check('progress: estimateETA(1,4,1000ms) = 3s', approx(estimateETA(1, 4, 1000), 3));
check('progress: estimateETA null when nothing done', estimateETA(0, 4, 1000) === null && estimateETA(1, 4, 0) === null);
{
  let now = 0;
  const tr = createProgressTracker(4, () => now);
  tr.start('step 0');
  now = 1000;
  const s = tr.setStep(1, 'step 1', 0.5);
  check('progress: tracker pct 37.5% at step 1 + half', approx(s.pct, 37.5), `pct=${s.pct}`);
  check('progress: tracker ETA ~1.67s from measured speed', s.etaSec != null && Math.abs(s.etaSec - 1.6667) < 0.01, `eta=${s.etaSec}`);
  check('progress: tracker elapsed text 1s', s.elapsedText === '1s');
  const c = tr.cancel();
  check('progress: tracker cancel flag', c.cancelled === true);
}

// ---------- 2. best-profile pick ----------
{
  const results = [
    { profileId: 'basic35', poses: 13, score: 84, joints: 35 },
    { profileId: 'standard64', poses: 13, score: 83, joints: 64 },
    { profileId: 'advanced133', poses: 13, score: 90, joints: 133 },
  ];
  const best = pickBestProfile(results);
  check('profile: highest score wins (Advanced 133, 90)', best && best.profileId === 'advanced133', `winner=${best?.profileId}`);
  const tie = pickBestProfile([
    { profileId: 'a', poses: 12, score: 80, joints: 35 },
    { profileId: 'b', poses: 13, score: 70, joints: 64 },
  ]);
  check('profile: poses outrank score', tie && tie.profileId === 'b');
  const tie2 = pickBestProfile([
    { profileId: 'a', poses: 13, score: 85, joints: 133 },
    { profileId: 'b', poses: 13, score: 85, joints: 35 },
  ]);
  check('profile: equal poses+score -> fewer joints wins', tie2 && tie2.profileId === 'b');
  check('profile: empty list -> null', pickBestProfile([]) === null);
  const rows = profileComparisonRows(results);
  check('profile: comparison rows for all 3', Array.isArray(rows) && rows.length === 3, `rows=${rows?.length}`);
}

// ---------- 3. corrective shape keys (synthetic arm) ----------
// Cylinder along Y (x=0.3), elbow at y=0.5: verts above the elbow belong
// to UpperArm_L (stay), below to ForeArm_L (bend -90 deg about X).
// The boundary compresses on the inner side — the key must reduce it.
function syntheticArm() {
  const positions = [];
  const rings = 16, around = 10, r = 0.045;
  for (let ring = 0; ring < rings; ring++) {
    const y = 0.2 + ring * (0.6 / (rings - 1));
    for (let k = 0; k < around; k++) {
      const a = (k / around) * Math.PI * 2;
      positions.push(0.3 + r * Math.cos(a), y, r * Math.sin(a));
    }
  }
  const weightFor = (vi) => {
    const y = positions[vi * 3 + 1];
    return y > 0.5 ? [{ jointKey: 'UpperArm_L', w: 1 }] : [{ jointKey: 'ForeArm_L', w: 1 }];
  };
  const jointPositions = { UpperArm_L: [0.3, 0.8, 0], ForeArm_L: [0.3, 0.5, 0], Wrist_L: [0.3, 0.2, 0] };
  return { positions, weightFor, jointPositions, mapping: null, height: 1 };
}
{
  check('corrective: 4 joints defined (2 elbows + 2 knees)', Object.keys(CORRECTIVE_JOINTS).length === 4);
  const input = syntheticArm();
  const before = measureCollapse(input, 'elbowL');
  check('corrective: elbow bend measures real collapse', before.collapse != null && before.collapse > 0.02, `collapse=${before.collapse?.toFixed(4)} count=${before.count}`);
  const key = buildCorrectiveKey(input, 'elbowL');
  check('corrective: key builds OK with deltas', key.ok && key.deltas.length > 0, `verts=${key.verts} collapse ${key.collapseBefore?.toFixed(4)} -> ${key.collapseAfter?.toFixed(4)}`);
  check('corrective: collapse AFTER < collapse BEFORE', key.collapseAfter < key.collapseBefore, `${key.collapseBefore?.toFixed(4)} -> ${key.collapseAfter?.toFixed(4)}`);
  const restored = applyShapeKeyDeltas(input.positions, key.deltas);
  check('corrective: applyShapeKeyDeltas changes positions', restored.some((v, i) => v !== input.positions[i]));
  const unknown = measureCollapse(input, 'nope');
  check('corrective: unknown joint -> null collapse', unknown.collapse === null);
}

// ---------- 4. Parent / ChildOf switcher ----------
{
  const child = { name: 'Sword', position: [0, 0, 0], quaternion: [0, 0, 0, 1], worldPosition: [1, 2, 3], worldQuaternion: [0, 0, 0, 1] };
  const parents = { Hand_R: { position: [0.5, 0, 0], quaternion: [0, 0, 0, 1] } };
  const sw = switchParent(child, 'Hand_R', parents);
  check('parent: switch keeps world position (snap)', sw.ok && approx(sw.worldPosition[0], 1) && approx(sw.worldPosition[1], 2) && approx(sw.worldPosition[2], 3));
  check('parent: local = world - parent world', approx(sw.position[0], 0.5) && approx(sw.position[1], 2) && approx(sw.position[2], 3));
  const back = composeWorld(parents.Hand_R, { position: sw.position, quaternion: sw.quaternion });
  check('parent: compose back = original world', approx(back.position[0], 1) && approx(back.position[1], 2));
  const bad = switchParent(child, 'Missing', parents);
  check('parent: unknown parent -> not ok', bad.ok === false);
  let track = recordSwitch([], { time: 2, child: 'Sword', from: null, to: 'Hand_R' });
  check('parent: parentAtTime before switch = default', parentAtTime(track, 'Sword', 1, null) === null);
  check('parent: parentAtTime after switch = new parent', parentAtTime(track, 'Sword', 3, null) === 'Hand_R');
}

// ---------- 5. Spline IK + 3-bone IK (FABRIK) ----------
{
  const joints = [[0, 0, 0], [0.3, 0, 0], [0.6, 0, 0], [0.9, 0, 0]];
  const r = solveThreeBoneIK(joints, [0.5, 0.5, 0], [0.45, 0, -0.3]);
  check('splineik: 3-bone IK reaches target < 2mm', r.reached && r.error < 0.002, `error=${(r.error * 1000).toFixed(2)}mm iter=${r.iterations}`);
  check('splineik: end joint = target', Math.hypot(...r.positions[3].map((v, i) => v - [0.5, 0.5, 0][i])) < 0.002);
  const far = solveThreeBoneIK(joints, [2, 0, 0]);
  check('splineik: unreachable target reports honestly', far.reached === false && approx(far.error, 1.1, 0.01), `error=${far.error.toFixed(3)}`);
  const sp = splineIKJoints([[0, 0, 0], [0, 0.5, 0], [0, 1, 0]], 3);
  check('splineik: spline joints = boneCount+1', sp.joints.length === 4);
  check('splineik: spline endpoints = curve ends', approx(sp.joints[0].position[1], 0) && approx(sp.joints[3].position[1], 1, 0.01));
  check('splineik: spline length ~1.0', Math.abs(sp.length - 1) < 0.02, `len=${sp.length.toFixed(3)}`);
  const dense = sampleCatmullRom([[0, 0, 0], [1, 0, 0], [2, 0, 0]], 4);
  const res = arcLengthResample(dense, 5);
  check('splineik: arc resample gives equal spacing', res.length === 5 && Math.abs(res[1][0] - res[0][0] - 0.5) < 0.01, `step=${(res[1][0] - res[0][0]).toFixed(3)}`);
}

// ---------- 6. bone from curve ----------
{
  const chain = buildBoneChainFromCurve([[0, 0.9, 0], [0, 0.7, -0.15], [0, 0.5, -0.2]], { boneCount: 4, namePrefix: 'Ponytail' });
  check('curve: bone count = curve points rule (joints = boneCount+1)', chain.ok && chain.joints.length === 5, `joints=${chain.joints.length}`);
  check('curve: even arc-length spacing (ratio ~1)', chain.maxMinRatio < 1.05, `ratio=${chain.maxMinRatio}`);
  check('curve: chain is a parent chain', chain.joints[1].parent === chain.joints[0].name && chain.joints[4].parent === chain.joints[3].name);
  check('curve: start/end = control points', approx(chain.start[1], 0.9) && approx(chain.end[1], 0.5));
  const bad = buildBoneChainFromCurve([[0, 0, 0]]);
  check('curve: <2 points -> not ok', bad.ok === false);
  const presets = presetCurves(1);
  check('curve: 3 ready presets (ponytail/rope/tail)', presets.ponytail && presets.rope && presets.tail);
}

// ---------- 7. animation layers ----------
function synthClip(id, values) {
  return { id, name: id, duration: 2, fps: 24, frames: 48, procedural: true,
    tracks: [{ bone: 'armR', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [...values] }] };
}
{
  const base = synthClip('base', [0, 10, 0]);
  const layer = synthClip('layer', [0, 20, 0]);
  const add = blendLayers(base, [{ clip: layer, weight: 0.5, mode: 'additive' }]);
  check('layers: additive 0.5 -> 10 + 0.5*20 = 20', approx(add.clip.tracks[0].values[1], 20), `v=${add.clip.tracks[0].values[1]}`);
  const ovr = blendLayers(base, [{ clip: layer, weight: 0.5, mode: 'override' }]);
  check('layers: override 0.5 -> 15', approx(ovr.clip.tracks[0].values[1], 15), `v=${ovr.clip.tracks[0].values[1]}`);
  const zero = blendLayers(base, [{ clip: layer, weight: 0, mode: 'additive' }]);
  check('layers: weight 0 leaves base untouched', approx(zero.clip.tracks[0].values[1], 10));
  const extra = { ...layer, tracks: [{ bone: 'legL', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 30, 0] }] };
  const addNew = blendLayers(base, [{ clip: extra, weight: 1, mode: 'additive' }]);
  check('layers: additive new track is added (weighted)', addNew.clip.tracks.length === 2 && approx(addNew.clip.tracks.find((t) => t.bone === 'legL').values[1], 30));
  check('layers: base clip is not mutated', approx(base.tracks[0].values[1], 10));
  check('layers: summary names the layers', layerSummary(add).includes('layer') && layerSummary(add).includes('50%'));
}

// ---------- 8. control / deform split + hierarchy cleanup ----------
{
  const rig = generateRig('standard64', 1);
  const controlExtra = [{ name: 'IK_Arm_R', parent: 'UpperArm_R', position: [0.3, 0.5, 0] }];
  const split = splitRig(rig.joints, { skinBoneNames: rig.joints.map((j) => j.name), controlExtra });
  // Standard 64 itself carries 4 helper-named joints (Root, CenterOfMass,
  // IKFoot_L/R) — the deform rig must exclude them, not just the extra IK.
  check('gamerig: deform rig excludes helpers (64 - 4 = 60)', split.deformCount === 60, `deform=${split.deformCount}`);
  check('gamerig: control side holds the helpers + extra IK', split.controlCount === 5, `control=${split.controlCount}`);
  check('gamerig: rig helpers listed as removed', ['Root', 'CenterOfMass', 'IKFoot_L', 'IKFoot_R'].every((n) => split.removedHelpers.includes(n)), `removed=${split.removedHelpers.join(',')}`);
  check('gamerig: extra control bone lands on the control side', split.controlJoints.some((j) => j.name === 'IK_Arm_R'));
  const wave = generateProceduralClip({ id: 'wave', name: 'Wave', duration: 2, kind: 'wave' });
  const roleBoneMap = { hips: 'Pelvis', spine: 'Spine01', upperArmL: 'UpperArm_L', upperArmR: 'UpperArm_R', thighL: 'Thigh_L', thighR: 'Thigh_R', head: 'Head' };
  const full = clipBonesMissingFromDeform(wave, roleBoneMap, split.deformJoints.map((j) => j.name));
  check('gamerig: no clip lost on the actual deform rig', full.missing.length === 0, `missing=${full.missing.join(',')}`);
  const partial = clipBonesMissingFromDeform(wave, roleBoneMap, split.deformJoints.map((j) => j.name).filter((n) => n !== 'UpperArm_R'));
  check('gamerig: missing bone is reported, not hidden', partial.missing.includes('UpperArm_R'));
  const messy = [
    { name: 'Root', parent: null, position: [0, 0, 0] },
    { name: 'Pelvis', parent: 'Root', position: [0, 0.5, 0] },
    { name: 'Orphan', parent: 'NoSuchBone', position: [0.1, 0.4, 0] },
    { name: 'Zero', parent: 'Pelvis', position: [0, 0.5, 0] },
  ];
  const clean = cleanHierarchy(messy);
  check('gamerig: orphan reparented to root', clean.joints.find((j) => j.name === 'Orphan').parent === 'Root');
  check('gamerig: zero-length joint dropped', !clean.joints.some((j) => j.name === 'Zero') && clean.report.droppedZero.includes('Zero'));
}

// ---------- 9. action bakery ----------
{
  const wave = generateProceduralClip({ id: 'wave', name: 'Wave', duration: 2, kind: 'wave' });
  const deform = ['Pelvis', 'Spine01', 'UpperArm_L', 'UpperArm_R', 'Thigh_L', 'Thigh_R', 'Head'];
  const roleBoneMap = { hips: 'Pelvis', spine: 'Spine01', upperArmL: 'UpperArm_L', upperArmR: 'UpperArm_R', thighL: 'Thigh_L', thighR: 'Thigh_R', head: 'Head' };
  const baked = bakeClipToDeform(wave, deform, roleBoneMap, 24);
  check('bakery: frame count = duration*fps + 1', baked.frames === 49, `frames=${baked.frames}`);
  check('bakery: every track has frames*4 quats', baked.clip.tracks.every((t) => t.quats.length === baked.frames * 4));
  check('bakery: at least one bone baked', baked.bones >= 1, `bones=${baked.bones}`);
  check('bakery: unmoved deform bones are reported as skipped', baked.skipped.length + baked.bones === deform.length);
  const cov = bakeCoverage(wave, deform, roleBoneMap);
  check('bakery: coverage matches baked bones', cov.movedCount === baked.bones);
}

// ---------- 10. video-mocap pure helpers ----------
{
  check('videomocap: short video -> 15 fps', chooseAutoSettings(5).fps === 15);
  check('videomocap: medium video -> 10 fps', chooseAutoSettings(15).fps === 10);
  check('videomocap: long video -> 5 fps', chooseAutoSettings(30).fps === 5);
  check('videomocap: 9 steps in the pipeline', BASICAI_VIDEOMOCAP_STEP_COUNT === 9);
  const seamClip = { id: 's', name: 's', duration: 2, fps: 24, frames: 48,
    tracks: [{ bone: 'armR', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 10, 30] }] };
  check('videomocap: seam error measures first/last gap', approx(seamError(seamClip), 30));
  const looped = loopCrossfade(seamClip, 0.5);
  check('videomocap: loop crossfade closes the seam to ~0', looped.seamAfter < 0.01, `seam ${looped.seamBefore} -> ${looped.seamAfter}`);
  const energy = clipMotionEnergy({ tracks: [{ bone: 'armR', axis: 'x', unit: 'deg', times: [0, 1, 2, 3], values: [0, 0, 10, 10] }] });
  check('videomocap: motion energy is max |delta| per interval', energy.length === 3 && approx(energy[0], 0) && approx(energy[1], 10) && approx(energy[2], 0));
  const stillClip = { id: 't', name: 't', duration: 3, fps: 24, frames: 72,
    tracks: [{ bone: 'armR', axis: 'x', unit: 'deg', times: [0, 0.5, 1, 1.5, 2, 2.5, 3], values: [0, 0, 0, 20, 40, 40, 40] }] };
  const range = findActiveRange(stillClip);
  check('videomocap: active range finds motion start/end', range.trimmed && approx(range.cutStartSec, 1) && approx(range.cutEndSec, 1), `cut ${range.cutStartSec}s / ${range.cutEndSec}s`);
  const trimmed = trimToActiveRange(stillClip);
  check('videomocap: auto-trim cuts the still head/tail', trimmed.trimmed && approx(trimmed.clip.duration, 1, 0.01), `duration=${trimmed.clip.duration}`);
  const expanded = expandLandmarkFrames([{ time: 0, world: [[0, 0, 0, 1]] }, { time: 0.1, world: [[1, 2, 3, 0.9]] }]);
  check('videomocap: expand landmark frames round-trips', expanded.length === 2 && approx(expanded[1].world[0].x, 1) && approx(expanded[1].world[0].visibility, 0.9));
}

// ---------- 11. real files (read-only) ----------
// Same rig-space assembly as test/test-nv2.js: bake the mesh bbox to
// feet y=0, centered x/z, then generate + measure all 3 profiles.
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
  return { positions, rigPositions, indices, height: maxY - minY, feetY,
    bbox: { minX, maxX, minY, maxY, minZ, maxZ }, verts: positions.length / 3 };
}
const measured = {};
if (existsSync(join(MODELS, 'nhanvat2_NeckFix.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_NeckFix.glb'));
  check('real: NeckFix height ~1.0 m', Math.abs(an.height - 1) < 0.05, `height=${an.height.toFixed(3)}`);
  check('real: NeckFix verts 39,753', an.verts === 39753, `verts=${an.verts}`);
  const table = [];
  for (const pid of ['basic35', 'standard64', 'advanced133']) {
    const rig = generateRig(pid, an.height);
    const posByName = {};
    rig.joints.forEach((j) => { posByName[j.name] = j.position; });
    const segments = rig.joints.map((j) => ({
      a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name,
    }));
    const mapping = autoMap(rig.joints.map((j) => j.name)).map;
    const res = measureRig({ positions: an.rigPositions, indices: an.indices.length ? an.indices : null,
      joints: rig.joints, segments, height: an.height, feetMinY: 0, mapping,
      jointNames: rig.joints.map((j) => j.name) });
    table.push({ profileId: pid, score: res.score, poses: res.poses, posesTotal: res.posesTotal, joints: rig.jointCount });
    check(`real: ${pid} measures a score`, typeof res.score === 'number' && res.score >= 0, `score=${res.score} poses=${res.poses}/${res.posesTotal}`);
  }
  const best = pickBestProfile(table);
  measured.profileTable = table;
  measured.bestProfile = best ? best.profileId : null;
  check('real: AI Rig picks the best of 3 profiles', best != null && table.some((t) => t.profileId === best.profileId), `winner=${best?.profileId} ${best?.score}/100 ${best?.poses}/${best?.posesTotal}`);
  check('real: best profile Test Rig >= 70', best && best.score >= 70, `best=${best?.score}`);
  console.log('  profile table: ' + table.map((t) => `${t.profileId} ${t.score}/100 ${t.poses}/${t.posesTotal}`).join(' | '));
} else {
  check('real: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}
if (existsSync(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'))) {
  const an = analyzeGLB(join(MODELS, 'soidown_NeckFix_v3_Rigged.glb'));
  // detectQuadruped takes bbox {min,max} + positions as [x,y,z] triples.
  const triples = [];
  for (let i = 0; i < an.positions.length; i += 3) triples.push([an.positions[i], an.positions[i + 1], an.positions[i + 2]]);
  const q = detectQuadruped({ min: [an.bbox.minX, an.bbox.minY, an.bbox.minZ], max: [an.bbox.maxX, an.bbox.maxY, an.bbox.maxZ] }, triples);
  measured.soidown = q;
  check('real: soidown detected as quadruped', q.isQuadruped === true, `ratio=${q.ratio.toFixed(2)} ${q.reason}`);
} else {
  check('real: soidown file present', false, 'missing soidown_NeckFix_v3_Rigged.glb');
}
if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
  const an = analyzeGLB(join(MODELS, 'nhanvat2_1.glb'));
  // countVertsNear takes [x,y,z] TRIPLES (a flat array always counts 0) —
  // build triples from the flat rig positions for the neck check.
  const rigTriples = [];
  for (let i = 0; i < an.rigPositions.length; i += 3) rigTriples.push([an.rigPositions[i], an.rigPositions[i + 1], an.rigPositions[i + 2]]);
  const neck = checkNeckHeadGeometry(rigTriples, an.height);
  measured.nv2_1_neck = { usable: neck.usable, neckMax: neck.neck.max, headMax: neck.head.max };
  check('real: nv2_1 has NO usable neck (real error reproduced)', neck.usable === false && neck.neck.max === 0, `neck max=${neck.neck.max}`);
  // computeNeckAutofix also takes positions as [x,y,z] triples.
  const fix = computeNeckAutofix(rigTriples, an.height);
  check('real: neck auto-fix repairs nv2_1', fix.ok === true, `status=${fix.status} +${fix.addedVerts} verts`);
  if (fix.ok) measured.nv2_1_fix = { addedVerts: fix.addedVerts, minCount: fix.minCount };
} else {
  check('real: nv2_1 file present', false, 'missing nhanvat2_1.glb');
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-basicai.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2) + '\n');
if (fail) process.exitCode = 1;
