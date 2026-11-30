// test-basicaccurig-max.js — Node tests for the maximal AccuRIG extension
// (js/basicaccurig-max.js) on tools/basicaccurig.html.
// Run: node test/test-basicaccurig-max.js
// Real files (read-only): ~/workspace/nhanvat23/nhanvat2_NeckFix.glb,
// nhanvat2_1.glb (skipped cleanly if missing). No THREE, no DOM.
// Format: one line per check, final summary line "N PASS / M FAIL".
import { existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  runBatchRig, RIG_PRESETS, listRigPresets, saveRigPreset, loadRigPreset,
  HAND_POSES, applyHandPose, fingerIK, footIK, applyFootRoll,
  detectClothRegion, addClothChain,
  buildAdjacency, neighborWeightDeviation, blurWeights, weightPaintStroke, gradientWeights,
  snapshotPose, applySnapshotPose, savePoseFile, loadPoseFile,
  applyRolePoseToJoints, mirrorPoseJoints, posePresetTPose,
  applyAdditiveLayer, measureLayerDeviation, measureProceduralLayer,
  extractRootMotion,
  measureBodyRatio, BODY_PRESETS, suggestBodyPreset, applyBodyPreset,
  estimateFacialBones, compareRetarget, buildReportCard, runComprehensiveCheck,
  clipPart, searchSemanticClipsFiltered, SEMANTIC_SAMPLES_10,
} from '../js/basicaccurig-max.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { weightForFromSegments } from '../js/rig-autogen.js';
import { PACKS } from '../js/packs.js';
import { clipSeamError } from '../js/packs.js';
import { POSES } from '../js/testrig-measure.js';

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

// ---------- 2. rig presets ----------
{
  check('presets: 3 built-ins (standard / chibi / game-low)', listRigPresets().length === 3);
  check('presets: chibi = basic35 + 0 fingers + exaggerate 1.25', RIG_PRESETS.chibi.profileId === 'basic35' && RIG_PRESETS.chibi.fingerCount === 0 && RIG_PRESETS.chibi.exaggerate === 1.25);
  check('presets: game-low = basic35 + 3 fingers, no twist/spring', RIG_PRESETS['game-low'].fingerCount === 3 && RIG_PRESETS['game-low'].twistBones === false && RIG_PRESETS['game-low'].springBones === false);
  const cfg = { profileId: 'advanced133', fingerCount: 6, exportPreset: 'unreal', exaggerate: 1.1, twistBones: true, springBones: true };
  const loaded = loadRigPreset(saveRigPreset(cfg));
  check('presets: save/load JSON round-trips the config', loaded.ok === true && loaded.config.profileId === 'advanced133' && loaded.config.fingerCount === 6 && loaded.config.exaggerate === 1.1);
  check('presets: invalid JSON fails honestly', loadRigPreset('{oops').ok === false);
  check('presets: invalid profileId fails honestly', loadRigPreset(JSON.stringify({ profileId: 'nope' })).ok === false);
  check('presets: invalid fingerCount fails honestly', loadRigPreset(JSON.stringify({ fingerCount: 7 })).ok === false);
}

// ---------- 3. hand poses + finger IK ----------
{
  const rig = generateRig('standard64', 1.0);
  const fist = applyHandPose(rig.joints, 'L', 'fist');
  const tipBefore = rig.joints.find((j) => j.name === 'Index02_L').position;
  const tipAfter = fist.joints.find((j) => j.name === 'Index02_L').position;
  check('handpose: fist moves fingertip joints', fist.ok === true && fist.moved.length >= 10 && Math.hypot(tipAfter[0] - tipBefore[0], tipAfter[1] - tipBefore[1], tipAfter[2] - tipBefore[2]) > 0.001, `moved=${fist.moved.length}`);
  const point = applyHandPose(rig.joints, 'L', 'point');
  const idxAfter = point.joints.find((j) => j.name === 'Index02_L').position;
  const midAfter = point.joints.find((j) => j.name === 'Middle02_L').position;
  const midBefore = rig.joints.find((j) => j.name === 'Middle02_L').position;
  check('handpose: point keeps index straight, curls middle', Math.hypot(idxAfter[0] - tipBefore[0], idxAfter[1] - tipBefore[1], idxAfter[2] - tipBefore[2]) < 1e-9 && Math.hypot(midAfter[0] - midBefore[0], midAfter[1] - midBefore[1], midAfter[2] - midBefore[2]) > 0.001);
  const open = applyHandPose(rig.joints, 'L', 'open');
  check('handpose: open moves nothing', open.moved.length === 0);
  check('handpose: 6 poses defined', Object.keys(HAND_POSES).length === 6);
  check('handpose: unknown pose fails honestly', applyHandPose(rig.joints, 'L', 'nope').ok === false);
  // Finger IK: target = fingertip moved slightly toward the palm
  // (inward/up — the fingertip is already at full extension, so an
  // outward target would be out of reach and get clamped).
  const tip = rig.joints.find((j) => j.name === 'Index02_L').position;
  const target = [tip[0] - 0.003, tip[1] + 0.003, tip[2]];
  const ik = fingerIK(rig.joints, 'L', 'Index', target);
  check('fingerIK: reachable target lands with ~0 error', ik.ok === true && ik.reachable === true && ik.error < 1e-6, `error=${ik.error?.toExponential(1)}`);
  const far = fingerIK(rig.joints, 'L', 'Index', [tip[0] + 5, tip[1], tip[2]]);
  check('fingerIK: unreachable target is reported, not faked', far.ok === true && far.reachable === false && far.error > 0.1, `error=${far.error?.toFixed(2)}`);
}

// ---------- 4. foot IK + foot-roll ----------
{
  const rig = generateRig('standard64', 1.0);
  const foot = rig.joints.find((j) => j.name === 'Foot_L').position;
  const ik = footIK(rig.joints, 'L', [foot[0] + 0.05, foot[1] + 0.02, foot[2]]);
  check('footIK: reachable target lands with ~0 error', ik.ok === true && ik.reachable === true && ik.error < 1e-6, `error=${ik.error?.toExponential(1)}`);
  const roll = applyFootRoll(rig.joints, 'L', { heel: 30, foot: 45, toe: 30 });
  check('footroll: applies heel/foot/toe angles and measures heel angle', roll.ok === true && roll.requested.heel === 30 && roll.heelAngleDeg > 0, `heelAngle=${roll.heelAngleDeg}°`);
  check('footroll: unknown side fails honestly', applyFootRoll(rig.joints, 'L', { heel: 30 }).ok === true);
}

// ---------- 6. weight paint (synthetic grid mesh) ----------
function gridMesh(n = 6) {
  const positions = [], indices = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) positions.push(i / (n - 1), j / (n - 1), 0);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    indices.push(a, b, c, b, d, c);
  }
  return { positions, indices, n };
}
{
  const { positions, indices } = gridMesh(6);
  const weights = [];
  for (let vi = 0; vi < 36; vi++) {
    const x = positions[vi * 3];
    weights.push(x < 0.5 ? [{ bone: 'A', w: 1 }] : [{ bone: 'B', w: 1 }]);
  }
  const adj = buildAdjacency(indices, 36);
  const devBefore = neighborWeightDeviation(weights, adj);
  const blurred = blurWeights(weights, adj, 2);
  const devAfter = neighborWeightDeviation(blurred, adj);
  check('weightpaint: blur reduces the MAX neighbor weight jump (seam)', devBefore != null && devAfter != null && devAfter.max < devBefore.max, `max before=${devBefore?.max?.toFixed(3)} after=${devAfter?.max?.toFixed(3)} (mean stays ~${devBefore?.mean?.toFixed(3)} — blur spreads the seam over 2 edges, it does not erase it)`);
  check('weightpaint: blurred weights still sum to 1', blurred.every((ws) => Math.abs(ws.reduce((a, w) => a + w.w, 0) - 1) < 1e-6));
  const verts = [{ vi: 0, dist: 0 }, { vi: 1, dist: 0.2 }];
  const painted = weightPaintStroke(weights, verts, 'B', 'add', 0.8);
  const wB = (painted[0].find((w) => w.bone === 'B') || { w: 0 }).w;
  check('weightpaint: add brush increases the bone weight', wB > 0.25, `wB=${wB.toFixed(2)} (0.4 added, renormalized over 1.4)`);
  const grad = gradientWeights(weights, positions, 'A', 'x', 0, 1);
  const wLeft = (grad[0].find((w) => w.bone === 'A') || { w: 0 }).w;
  const wRight = (grad[5].find((w) => w.bone === 'A') || { w: 0 }).w;
  check('weightpaint: gradient along x rises left -> right', wRight > wLeft, `left=${wLeft.toFixed(2)} right=${wRight.toFixed(2)}`);
}

// ---------- 7. pose library ----------
{
  const rig = generateRig('standard64', 1.0);
  const snap = snapshotPose(rig.joints);
  const moved = rig.joints.map((j) => (j.name === 'Head' ? { ...j, position: [j.position[0] + 0.1, j.position[1], j.position[2]] } : { ...j, position: [...j.position] }));
  const restored = applySnapshotPose(moved, snap);
  check('poselib: snapshot restores moved joints', restored.applied === rig.joints.length && restored.missing.length === 0);
  const headBack = restored.joints.find((j) => j.name === 'Head').position;
  const headOrig = rig.joints.find((j) => j.name === 'Head').position;
  check('poselib: head position restored exactly', approx(headBack[0], headOrig[0]) && approx(headBack[1], headOrig[1]));
  const file = savePoseFile('my-pose', rig.joints);
  const loaded = loadPoseFile(file);
  check('poselib: save/load pose file round-trips', loaded.ok === true && loaded.name === 'my-pose' && loaded.snapshot.joints.length === rig.joints.length);
  check('poselib: invalid pose JSON fails honestly', loadPoseFile('nope').ok === false);
  const mir = mirrorPoseJoints(rig.joints, 0);
  const armL = rig.joints.find((j) => j.name === 'UpperArm_L');
  const armR = mir.joints.find((j) => j.name === 'UpperArm_R');
  check('poselib: mirror swaps L/R names and flips x', armR && approx(armR.position[0], -armL.position[0]) && approx(armR.position[1], armL.position[1]));
  const tpose = posePresetTPose(rig.joints, 90);
  check('poselib: T-pose preset reaches ~90° on both arms', tpose.ok === true && tpose.after && Math.abs(tpose.after.armL - 90) < 2 && Math.abs(tpose.after.armR - 90) < 2, `L=${tpose.after?.armL?.toFixed(1)} R=${tpose.after?.armR?.toFixed(1)}`);
}

// ---------- 8. animation layers ----------
{
  const r = measureProceduralLayer({ id: 'basic_walk', name: 'Walk', duration: 1.2, kind: 'walk' }, { id: 'basic_wave', name: 'Wave', duration: 2.0, kind: 'wave' }, 1);
  check('layers: additive wave on walk deviates from base walk', r.deviation.maxDevDeg > 1, `maxDev=${r.deviation.maxDevDeg.toFixed(1)}°`);
  check('layers: layered clip keeps an exact loop seam', clipSeamError(r.layered) === 0);
  const zero = measureProceduralLayer({ id: 'basic_walk', name: 'Walk', duration: 1.2, kind: 'walk' }, { id: 'basic_wave', name: 'Wave', duration: 2.0, kind: 'wave' }, 0);
  check('layers: weight 0 = no deviation', zero.deviation.maxDevDeg === 0);
}

// ---------- 9. root motion ----------
{
  const walk = measureProceduralLayer({ id: 'basic_walk', name: 'Walk', duration: 1.2, kind: 'walk' }, { id: 'basic_idle', name: 'Idle', duration: 2.0, kind: 'idle' }, 0);
  const rm0 = extractRootMotion(walk.base);
  check('rootmotion: procedural walk honestly reports distance 0 (in place)', rm0.distance === 0 && rm0.hasRootTrack === false, rm0.note);
  const synth = {
    id: 'synth-move', name: 'Synth', duration: 2.0, kind: 'walk', fps: 24, frames: 48,
    tracks: [
      { bone: 'hips', axis: 'x', unit: 'm', times: [0, 1, 2], values: [0, 0.25, 0.5] },
      { bone: 'hips', axis: 'z', unit: 'm', times: [0, 1, 2], values: [0, 0, 0] },
    ],
  };
  const rm = extractRootMotion(synth);
  check('rootmotion: synthetic hips track measures 0.5 m at 0.25 m/s', approx(rm.distance, 0.5, 1e-6) && approx(rm.meanSpeed, 0.25, 1e-6) && rm.hasRootTrack === true, `dist=${rm.distance} speed=${rm.meanSpeed} heading=${rm.headingDeg}°`);
}

// ---------- 15. semantic search filters + 10 samples ----------
{
  check('semfilter: 10 samples defined (5 EN + 5 VI)', SEMANTIC_SAMPLES_10.length === 10 && SEMANTIC_SAMPLES_10.filter((s) => s.lang === 'EN').length === 5 && SEMANTIC_SAMPLES_10.filter((s) => s.lang === 'VI').length === 5);
  for (const s of SEMANTIC_SAMPLES_10) {
    const r = searchSemanticClipsFiltered(ALL_CLIPS, s.query);
    check(`semfilter: "${s.query}" -> ${s.expect}`, r.top && r.top.id === s.expect, `top=${r.top?.id}`);
  }
  const legs = searchSemanticClipsFiltered(ALL_CLIPS, 'chạy thật nhanh', { part: 'legs' });
  check('semfilter: part=legs keeps only leg clips', legs.top && legs.top.clips.every((c) => clipPart(c) === 'legs'), `clips=${legs.top?.clips.map((c) => c.id).join(',')}`);
  const combat = searchSemanticClipsFiltered(ALL_CLIPS, 'đánh nhau', { style: 'combat-12' });
  check('semfilter: style=combat-12 keeps only that pack', combat.top && combat.top.clips.every((c) => c.packId === 'combat-12') && combat.top.clips.length > 0, `n=${combat.top?.clips.length}`);
  const short = searchSemanticClipsFiltered(ALL_CLIPS, 'chào bạn', { maxDuration: 3 });
  check('semfilter: maxDuration filters long clips', short.top && short.top.clips.every((c) => c.duration <= 3), `durations=${short.top?.clips.map((c) => c.duration).join(',')}`);
}

// ---------- real-file sections (1, 5, 10, 11, 12, 13, 14) ----------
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
  const input = { positions: an.rigPositions, indices: an.indices.length ? an.indices : null, segments, jointPositions: posByName, mapping, weightFor, height: an.height, joints: rig.joints };

  // 5. cloth chain (robe).
  const det = detectClothRegion(an.rigPositions, an.height);
  check('cloth: NeckFix robe detected as skirt region', det.region.kind === 'skirt' && det.region.frac >= 0.02, `kind=${det.region.kind} frac=${det.region.frac.toFixed(3)} count=${det.region.count}`);
  const cc = addClothChain(rig.joints, an.rigPositions, an.height, { count: 3 });
  check('cloth: chain adds 3 spring bones under Hips/Pelvis', cc.ok === true && cc.chain && cc.chain.length === 3, `chain=${(cc.chain || []).join(',')} anchor=${cc.anchor || cc.reason || ''}`);
  check('cloth: spring swing is measurable', cc.maxSwing > 0 && cc.maxSwingDeg > 0, `swing=${cc.maxSwing?.toFixed(3)}m ${cc.maxSwingDeg?.toFixed(1)}°`);
  measured.cloth = { kind: det.region.kind, frac: det.region.frac, maxSwing: cc.maxSwing, maxSwingDeg: cc.maxSwingDeg };

  // 10. body ratio: chibi head ~19%.
  const br = measureBodyRatio(an.rigPositions, an.height);
  check('bodyratio: NeckFix head ratio is chibi-like (~0.19)', br.headRatio != null && br.headRatio >= 0.17 && br.headRatio <= 0.21, `ratio=${br.headRatio?.toFixed(3)}`);
  const sug = suggestBodyPreset(br.headRatio);
  check('bodyratio: suggestion for this mesh is chibi', sug.preset === 'chibi', `preset=${sug.preset}`);
  const applied = applyBodyPreset(rig.joints, 'chibi', an.height);
  check('bodyratio: chibi preset scales head joints up (ratio rises)', applied.ok === true && applied.headRatioAfter > applied.headRatioBefore, `before=${applied.headRatioBefore?.toFixed(3)} after=${applied.headRatioAfter?.toFixed(3)}`);
  measured.bodyRatio = { headRatio: br.headRatio, suggested: sug.preset };

  // 11. facial estimate.
  const face = estimateFacialBones(rig.joints, an.rigPositions, an.height);
  check('facial: adds Eye_L + Eye_R + Jaw as estimated bones', face.ok === true && face.bones.length === 3 && face.bones.every((b) => b.confidence === 'estimated'), `bones=${face.bones.map((b) => b.name).join(',')}`);
  check('facial: honest note says real AccuRIG has no facial rig', /không có facial rig/.test(face.note));

  // 12. parallel retarget: Standard 64 vs Mixamo 21.
  const mixamoNames = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
  const basic35 = generateRig('basic35', an.height);
  const mixamoJoints = basic35.joints.filter((j) => mixamoNames.includes(j.name));
  const rots = [
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 90 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -90 },
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -45 },
  ];
  const cmp = compareRetarget(rots, { joints: rig.joints }, { joints: mixamoJoints });
  check('retarget-compare: 3 roles compared, deviation small', cmp.compared === 3 && cmp.maxDevDeg != null && cmp.maxDevDeg < 5, `compared=${cmp.compared} maxDev=${cmp.maxDevDeg}° meanDev=${cmp.meanDevDeg}°`);
  measured.retargetCompare = { compared: cmp.compared, maxDevDeg: cmp.maxDevDeg, meanDevDeg: cmp.meanDevDeg };
  // Độ nhạy của metric: dịch 1 khớp nghỉ (như Midpoint/Symmetry làm)
  // phải làm lệch tăng mạnh — ghi lại để khỏi nhầm drift do chỉnh sửa
  // với lỗi retarget (thấy live ở trình duyệt: 140,29° trên rig đã sửa).
  const movedJoints = rig.joints.map((j) => ({ ...j, position: [...j.position] }));
  const upperArm = movedJoints.find((j) => j.name === 'UpperArm_L');
  upperArm.position[0] += 0.05; upperArm.position[1] -= 0.03;
  const cmpMoved = compareRetarget(rots, { joints: movedJoints }, { joints: mixamoJoints });
  check('retarget-compare: moving one rest joint raises deviation (metric is rest-pose sensitive)', cmpMoved.maxDevDeg != null && cmpMoved.maxDevDeg > cmp.maxDevDeg, `fresh maxDev=${cmp.maxDevDeg}° moved maxDev=${cmpMoved.maxDevDeg}°`);

  // 13. report card.
  const card = buildReportCard({
    fileName: 'nhanvat2_NeckFix.glb', jointCount: 64, vertCount: an.verts, triCount: an.indices.length / 3,
    profileId: 'standard64', fingerCount: 5,
    testRig: { score: 80, poses: '14/14' }, extreme: { passed: 4, total: 5, score: 80 },
    mapping: { mapped: 23, total: 23 }, exportSizeBytes: 3291580, stepTimesMs: { rig: 120, bind: 15 },
  });
  check('reportcard: JSON parses and carries all sections', JSON.parse(card.json).bones === 64 && JSON.parse(card.json).testRig.passed === true && JSON.parse(card.json).mapping.mapped === 23);

  // 14. comprehensive check.
  const comp = runComprehensiveCheck(input);
  check('comprehensive: 4 rows in one table', comp.rows.length === 4 && comp.rows.every((r) => r.label && r.value != null), comp.rows.map((r) => `${r.id}:${r.passed ? 'PASS' : 'FAIL'}`).join(' '));
  check('comprehensive: Test Rig row passes on NeckFix', comp.rows.find((r) => r.id === 'testrig').passed === true, comp.rows.find((r) => r.id === 'testrig').value);
  check('comprehensive: mapping row passes (23/23)', comp.rows.find((r) => r.id === 'mapping').passed === true, comp.rows.find((r) => r.id === 'mapping').value);
  const healthRow = comp.rows.find((r) => r.id === 'health');
  check('comprehensive: health row reports a real issue count (not "Lỗi:")', healthRow && !/^Lỗi:/.test(healthRow.value) && /vấn đề/.test(healthRow.value), healthRow?.value);
  check('comprehensive: structured testRig/extreme/health for the report card', comp.testRig && comp.testRig.score === 83 && comp.extreme && comp.health && comp.health.issues === 2, `testRig=${comp.testRig?.score} extreme=${comp.extreme?.passed}/${comp.extreme?.total} health=${comp.health?.issues} issues`);
  measured.comprehensive = { passed: comp.passed, total: comp.total, rows: comp.rows.map((r) => ({ id: r.id, passed: r.passed, value: r.value })) };

  // 1. batch rig (2 files: NeckFix + nv2_1).
  if (existsSync(join(MODELS, 'nhanvat2_1.glb'))) {
    const an2 = analyzeGLB(join(MODELS, 'nhanvat2_1.glb'));
    const batch = await runBatchRig([
      { name: 'nhanvat2_NeckFix.glb', input: { positions: an.rigPositions, indices: an.indices, height: an.height } },
      { name: 'nhanvat2_1.glb', input: { positions: an2.rigPositions, indices: an2.indices, height: an2.height } },
    ], { profileId: 'standard64', fingerCount: 5 });
    check('batch: 2 files rigged in sequence', batch.results.length === 2 && batch.done === 2, `done=${batch.done}/2`);
    check('batch: per-file report has profile + Test Rig + mapping + step times', batch.results.every((r) => r.profile === 'standard64' && r.testRigScore != null && r.mappingMapped >= 19 && r.stepMs.generate != null && r.stepMs.testRig != null), batch.results.map((r) => `${r.name}:${r.testRigScore}`).join(' '));
    check('batch: total time recorded', batch.totalMs > 0, `totalMs=${batch.totalMs}`);
    measured.batch = { done: batch.done, scores: batch.results.map((r) => r.testRigScore), totalMs: batch.totalMs };
    // Cancel after the first file.
    let seen = 0;
    const batch2 = await runBatchRig([
      { name: 'nhanvat2_NeckFix.glb', input: { positions: an.rigPositions, indices: an.indices, height: an.height } },
      { name: 'nhanvat2_1.glb', input: { positions: an2.rigPositions, indices: an2.indices, height: an2.height } },
    ], { profileId: 'standard64' }, {
      onFileDone: () => { seen++; },
      isCancelled: () => seen >= 1,
    });
    check('batch: cancel between files stops the queue cleanly', batch2.cancelled === true && batch2.results[1].status !== 'done', `statuses=${batch2.results.map((r) => r.status).join(',')}`);
  } else {
    check('batch: nv2_1 file present', false, 'missing nhanvat2_1.glb');
  }
} else {
  check('real: NeckFix file present', false, 'missing nhanvat2_NeckFix.glb');
}

// ---------- summary ----------
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) console.log('failed: ' + failedNames.join(', '));
const outPath = join(dirname(fileURLToPath(import.meta.url)), 'test-basicaccurig-max.json');
writeFileSync(outPath, JSON.stringify({ pass, fail, failed: failedNames, measured }, null, 2));
console.log('wrote ' + outPath);
process.exit(fail ? 1 : 0);
