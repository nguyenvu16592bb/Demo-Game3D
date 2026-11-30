// test-basicrig-human.js — Humanoid Nâng cao for the Basic Rig page.
// Tests the PURE module js/basicrig-human.js (no THREE, no DOM) + real
// GLB checks on nv2 files (read-only, ~/workspace/nhanvat23).
// Run: node test/test-basicrig-human.js — writes test/test-basicrig-human.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRig } from '../js/rig.js';
import { buildAdjacency } from '../js/basicrig-weights.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  fkWorldPositions, eulerToQuat, quatMul, quatRotate, angleBetween,
  measureProportions, suggestPreset, applyPresetToRig, proportionReport, BODY_PRESETS,
  humanSkeleton, countSkeleton, humanSkeletonCoverage, filterFingerCount,
  faceBonesForRig, EXPRESSIONS, expressionPose, blendExpressions,
  bendVolume, correctiveShapeKey,
  detectAccessoryRegions, addAccessoryChain, previewAccessorySwing,
  solveSpineFabrik, footRollAngles, headLookAt, ikChainReport,
  HUMAN_POSES, getPose, validatePose, poseToTracks, serializePose, parsePoseJson,
  humanLocomotion, retargetReport, retargetDeviation, RETARGET_SAMPLE_POSES,
  paintWeightsFalloff, paintWeightsDeltaMap, blurWeights, neighbourVarianceBeforeAfter,
  mirrorWeights, mirrorBoneName,
  breathingLayer, sampleProcTrack, additiveBlend,
  HAND_POSES, handPoseAngles, fingerIK,
  spineBendAngles, EXPORT_NAME_MAPS, renameJoints,
} from '../js/basicrig-human.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-basicrig-human.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

function analyzeGLB(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  gltf.json.nodes.forEach((node, ni) => {
    if (node.mesh == null) return;
    const world = worlds[ni];
    if (!world) return;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const base = positions.length;
      for (let i = 0; i < pos.count; i++) {
        positions.push(applyMat(world, [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      }
      if (prim.indices != null) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(idx.data[i] + base);
      } else {
        for (let i = 0; i < pos.count; i += 3) indices.push(base + i, base + i + 1, base + i + 2);
      }
    }
  });
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { positions, indices, bbox: { min, max }, height: max[1] - min[1],
    verts: positions.length, tris: indices.length / 3 };
}

const neckfix = analyzeGLB(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const nv2 = analyzeGLB(path.join(NV2, 'nhanvat2_1.glb'));
console.log(`NeckFix: ${neckfix.verts} verts, height ${neckfix.height.toFixed(3)} m`);
console.log(`nv2_1: ${nv2.verts} verts, height ${nv2.height.toFixed(3)} m`);
// World -> rig space, same as the page's toRig(): feet at y=0, centred x/z.
function toRigSpace(a) {
  const cx = (a.bbox.min[0] + a.bbox.max[0]) / 2;
  const cz = (a.bbox.min[2] + a.bbox.max[2]) / 2;
  const feetY = a.bbox.min[1];
  return a.positions.map((p) => [p[0] - cx, p[1] - feetY, p[2] - cz]);
}

// ================= 0. FK (quat + forward kinematics) =================
{
  const rig = generateRig('standard64', 1.0);
  const fk0 = fkWorldPositions(rig.joints, {});
  const err0 = Math.max(...rig.joints.map((j) => {
    const p = fk0.positions[j.name];
    return Math.hypot(p[0] - j.position[0], p[1] - j.position[1], p[2] - j.position[2]);
  }));
  check('fk: no rotation -> positions equal bind pose', err0 < 1e-6, `max err ${err0.toExponential(1)}`);
  const fkT = fkWorldPositions(rig.joints, { UpperArm_R: [0, 0, -90] });
  const sh = fkT.positions.UpperArm_R, hand = fkT.positions.Hand_R;
  check('fk: arm raised 90 deg -> hand moves outward (x) at shoulder height',
    hand[0] < sh[0] - 0.1 && Math.abs(hand[1] - sh[1]) < 0.1,
    `hand=[${hand.map((v) => v.toFixed(2))}] shoulder=[${sh.map((v) => v.toFixed(2))}]`);
  const tpose = getPose('tpose');
  const fkPose = fkWorldPositions(rig.joints, Object.fromEntries(
    Object.entries(tpose.joints).map(([k, v]) => [k, v])));
  const footY = Math.min(fkPose.positions.Foot_L[1], fkPose.positions.Foot_R[1]);
  check('fk: T-pose feet stay on the ground', footY > 0.02 && footY < 0.12, `foot y ${footY.toFixed(3)}`);
  const q = eulerToQuat([90, 0, 0]);
  const v = quatRotate(q, [0, -1, 0]);
  check('quat: +90 deg about x turns -y into -z', approx(v[0], 0) && approx(v[1], 0) && approx(v[2], -1),
    `v=[${v.map((x) => x.toFixed(2))}]`);
  check('quat: angleBetween parallel vectors is 0', approx(angleBetween([1, 0, 0], [2, 0, 0]), 0));
  check('quat: angleBetween perpendicular vectors is 90', approx(angleBetween([1, 0, 0], [0, 1, 0]), 90));
}

// ================= 1. Proportions =================
{
  const chibiM = { headUnits: 3.5, shoulderHip: 1.25, armSpanRatio: 0.85, legRatio: 0.42 };
  const maleM = { headUnits: 7.5, shoulderHip: 1.35, armSpanRatio: 1.0, legRatio: 0.53 };
  check('preset: chibi measurements suggest chibi', suggestPreset(chibiM).preset.id === 'chibi');
  check('preset: male measurements suggest male', suggestPreset(maleM).preset.id === 'male');
  const m = measureProportions(neckfix.positions, neckfix.height, neckfix.bbox);
  results.neckfixProportions = m;
  check('proportions: NeckFix headUnits measurable (2..9)', m.headUnits != null && m.headUnits > 2 && m.headUnits < 9,
    `headUnits ${m.headUnits != null ? m.headUnits.toFixed(2) : 'null'}`);
  check('proportions: NeckFix shoulder/hip measurable', m.shoulderHip != null && m.shoulderHip > 0.5 && m.shoulderHip < 3,
    `shoulder/hip ${m.shoulderHip != null ? m.shoulderHip.toFixed(2) : 'null'}`);
  const sug = suggestPreset(m);
  check('proportions: suggestion is a known preset', sug && Object.keys(BODY_PRESETS).includes(sug.preset.id),
    `suggested ${sug ? sug.preset.id : 'none'}`);
  const rows = proportionReport(m);
  check('proportions: report has 5 rows with a verdict each',
    rows.length === 5 && rows.every((r) => ['chuẩn', 'lệch', 'không đo được'].includes(r.verdict)));
  const rig = generateRig('standard64', 1.0);
  const applied = applyPresetToRig(rig.joints, BODY_PRESETS.chibi, 1.0, { headUnits: m.headUnits || 5 });
  check('preset: apply chibi -> shoulder scale finite + head scale > 1',
    Number.isFinite(applied.scaleFactors.shoulder) && applied.scaleFactors.head > 1,
    `shoulder x${applied.scaleFactors.shoulder.toFixed(2)} head x${applied.scaleFactors.head.toFixed(2)} changes=${applied.changes.length}`);
  check('preset: without mesh widths it falls back to rig landmarks',
    applied.scaleFactors.shoulderSource === 'rig');
  const appliedMesh = applyPresetToRig(rig.joints, BODY_PRESETS.chibi, 1.0, m);
  const expectScale = (1.25 * m.hipWidth) / m.shoulderWidth;
  check('preset: with mesh widths it scales from the measured silhouette',
    appliedMesh.scaleFactors.shoulderSource === 'mesh'
    && Math.abs(appliedMesh.scaleFactors.shoulder - expectScale) < 0.02,
    `shoulder x${appliedMesh.scaleFactors.shoulder.toFixed(2)} (expect ${expectScale.toFixed(2)})`);
  // Head cap: advanced133's highest head joint (Brow 0.925H) must stay at
  // or below the measured head top — the uncapped chibi head scale (1.81)
  // would push it to 1.03H, above the mesh.
  const rig133 = generateRig('advanced133', 1.0);
  const applied133 = applyPresetToRig(rig133.joints, BODY_PRESETS.chibi, 1.0, m);
  const headRe = /^(Head|Neck0?[123]?|Jaw|Eye|Brow|Cheek|MouthCorner|Tongue|Eyelid)/;
  const maxHeadY = Math.max(...applied133.joints.filter((j) => headRe.test(j.name)).map((j) => j.position[1]));
  check('preset: chibi head scale is capped at the measured head top',
    applied133.scaleFactors.headCapped === true && maxHeadY <= m.headTopY + 0.001,
    `head x${applied133.scaleFactors.head.toFixed(2)} (uncapped ${(m.headUnits / BODY_PRESETS.chibi.headUnits).toFixed(2)}) maxHeadY ${maxHeadY.toFixed(3)} vs top ${m.headTopY.toFixed(3)}`);
  check('preset: applied rig keeps the same joint count', applied.joints.length === rig.joints.length);
}

// ================= 2. Skeleton =================
{
  const b35 = humanSkeleton('basic35', 1.0);
  const s64 = humanSkeleton('standard64', 1.0);
  const a133 = humanSkeleton('advanced133', 1.0);
  check('skeleton: Basic 35 has 35 joints', b35.counts.total === 35, `${b35.counts.total}`);
  check('skeleton: Standard 64 has 64 joints', s64.counts.total === 64, `${s64.counts.total}`);
  check('skeleton: Advanced 133 has 133 joints', a133.counts.total === 133, `${a133.counts.total}`);
  check('skeleton: standard64 has 20 finger bones', s64.counts.fingers === 20, `${s64.counts.fingers}`);
  check('skeleton: advanced133 has 40 finger bones', a133.counts.fingers === 40, `${a133.counts.fingers}`);
  check('skeleton: advanced133 has face bones', a133.counts.face >= 8, `${a133.counts.face}`);
  check('skeleton: standard64 has 8 twist bones', s64.counts.twists === 8, `${s64.counts.twists}`);
  const f0 = humanSkeleton('standard64', 1.0, { fingers: 0 });
  check('skeleton: fingers=0 removes all finger bones', f0.counts.fingers === 0 && f0.removed.length === 20);
  const f3 = humanSkeleton('standard64', 1.0, { fingers: 3 });
  check('skeleton: fingers=3 keeps Thumb/Index/Middle only', f3.counts.fingers === 12, `${f3.counts.fingers}`);
  const ff = filterFingerCount(s64.rig.joints, 3);
  check('skeleton: filterFingerCount keeps non-finger joints untouched',
    ff.joints.length === s64.rig.joints.length - 8 && ff.counts.fingers === 12, `removed ${ff.removed.length}`);
  const nt = humanSkeleton('standard64', 1.0, { toes: false });
  check('skeleton: toes=false removes Toe/ToeTip, keeps Ball', nt.counts.toes === 2, `${nt.counts.toes}`);
  const cov = humanSkeletonCoverage(a133.rig.joints, toRigSpace(neckfix), neckfix.height);
  results.neckfixCoverage = cov;
  check('skeleton: Advanced 133 covers > 75% of NeckFix verts within 15 cm',
    cov.coverage15 > 0.75, `5cm ${(cov.coverage * 100).toFixed(0)}% / 10cm ${(cov.coverage10 * 100).toFixed(0)}% / 15cm ${(cov.coverage15 * 100).toFixed(0)}%, median ${cov.medianDist} m`);
}

// ================= 3. Face + expressions =================
{
  const s64 = generateRig('standard64', 1.0);
  const est = faceBonesForRig(neckfix.positions, neckfix.height, s64.joints);
  check('face: standard64 -> estimated face bones from geometry',
    est.source === 'estimated' && est.bones.length === 5, `bones=${est.bones.length} conf=${est.confidence}`);
  const a133 = generateRig('advanced133', 1.0);
  const rigFace = faceBonesForRig(neckfix.positions, neckfix.height, a133.joints);
  check('face: advanced133 -> face bones come from the rig',
    rigFace.source === 'rig' && rigFace.bones.length >= 3, `bones=${rigFace.bones.length}`);
  check('face: 5 expressions defined', Object.keys(EXPRESSIONS).length === 5);
  // Every expression offset must name a real bone on the advanced133 rig
  // (BrowL/EyeL without underscore missed: the rig uses Brow_L/Eye_L).
  const a133Names = new Set(a133.joints.map((j) => j.name));
  for (const id of Object.keys(EXPRESSIONS)) {
    const e = expressionPose(id);
    const missing = Object.keys(e.offsets).filter((k) => !a133Names.has(k));
    check(`face: expression ${id} offsets all exist on advanced133`,
      missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${Object.keys(e.offsets).length} bones`);
  }
  check('face: estimated bones use the rig naming (Eye_L/Brow_L)',
    est.bones.every((b) => !/^(Eye|Brow)[LR]$/.test(b.name)), est.bones.map((b) => b.name).join(','));
  for (const id of Object.keys(EXPRESSIONS)) {
    const e = expressionPose(id);
    const mx = Math.max(...Object.values(e.offsets).flat().map(Math.abs));
    check(`face: expression ${id} offsets within +-25 deg`, mx <= 25, `max ${mx} deg`);
  }
  const blend = blendExpressions(expressionPose('vui'), expressionPose('gian'), 0.5);
  check('face: blend vui->gian at 50% averages the jaw', approx(blend.offsets.Jaw[0], 6.5),
    `jaw ${blend.offsets.Jaw[0]}`);
  check('face: unknown expression returns null', expressionPose('khongco') === null);
}

// ================= 4. Muscle bulge + corrective =================
{
  const v0 = bendVolume(0.13, 0.035, 0);
  check('bulge: 0 deg -> 100% volume, no bulge', v0.retainedPct === 100 && v0.bulgeMm === 0);
  const v90 = bendVolume(0.13, 0.035, 90);
  check('bulge: 90 deg -> volume lost 5..25%, bulge 1..30 mm',
    v90.retainedPct > 75 && v90.retainedPct < 100 && v90.bulgeMm > 1 && v90.bulgeMm < 30,
    `retained ${v90.retainedPct}% bulge ${v90.bulgeMm} mm`);
  const v120 = bendVolume(0.13, 0.035, 120);
  check('bulge: 120 deg loses more volume than 90 deg', v120.retainedPct < v90.retainedPct,
    `${v120.retainedPct}% < ${v90.retainedPct}%`);
  for (const j of ['elbow', 'knee', 'shoulder', 'hip']) {
    const c = correctiveShapeKey(j, 90, 1.0);
    check(`corrective: ${j} 90 deg -> collapse > 0, bulge > 0, restored to 0`,
      c && c.collapseBeforePct > 0 && c.bulgeMm > 0 && c.collapseAfterPct === 0,
      `collapse ${c.collapseBeforePct}% bulge ${c.bulgeMm} mm`);
  }
  check('corrective: unknown joint returns null', correctiveShapeKey('tail', 90, 1.0) === null);
}

// ================= 5. Accessory chains =================
{
  const regions = detectAccessoryRegions(neckfix.positions, neckfix.height, neckfix.bbox);
  results.neckfixRegions = regions;
  check('accessory: NeckFix robe detected as skirt region', regions.skirt.found && regions.skirt.vertCount >= 20,
    `${regions.skirt.vertCount} verts`);
  check('accessory: NeckFix back-of-head hair region found', regions.hair.found && regions.hair.vertCount >= 20,
    `${regions.hair.vertCount} verts`);
  const s64 = generateRig('standard64', 1.0);
  for (const kind of ['hair', 'skirt', 'cape']) {
    const added = addAccessoryChain(s64.joints, kind, 1.0);
    check(`accessory: ${kind} chain adds 3-4 spring joints`,
      added && added.joints.length >= s64.joints.length + 3,
      `+${added ? added.joints.length - s64.joints.length : 0} joints, anchor ${added ? added.anchor : '-'}`);
    const swing = previewAccessorySwing(added.spring, 0.1, 2, 2);
    check(`accessory: ${kind} swing preview > 0`, swing.maxSwing > 0 && swing.maxSwingDeg > 0 && swing.maxSwingDeg < 90,
      `maxSwing ${swing.maxSwing.toFixed(3)} m / ${swing.maxSwingDeg.toFixed(1)} deg`);
  }
  check('accessory: unknown kind returns null', addAccessoryChain(s64.joints, 'wings', 1.0) === null);
}

// ================= 6. Full-body IK =================
{
  const s64 = generateRig('standard64', 1.0);
  const neckPos = s64.joints.find((j) => j.name === 'Neck01').position;
  const fab = solveSpineFabrik(s64.joints, [neckPos[0] + 0.05, neckPos[1] - 0.02, neckPos[2]]);
  check('ik: spine FABRIK converges to a small lean (err < 1 mm)',
    fab && fab.converged && fab.endErrorMm < 1, `err ${fab ? fab.endErrorMm : '?'} mm, ${fab ? fab.iterations : '?'} iters`);
  const far = solveSpineFabrik(s64.joints, [5, 5, 5]);
  check('ik: spine FABRIK honestly fails on an unreachable target',
    far && !far.converged && far.endErrorMm > 100, `err ${far ? far.endErrorMm : '?'} mm`);
  const roll = footRollAngles(70, 20, -5);
  check('ik: foot-roll clamps to 0..60 deg', roll.Heel[0] === 60 && roll.Ball[0] === 20 && roll.Toe[0] === 0 && roll.total === 80);
  const la0 = headLookAt([0, 0.9, 0], [0, 0.9, 1]);
  check('ik: head look-at straight ahead -> yaw 0, pitch 0', approx(la0.yawDeg, 0) && approx(la0.pitchDeg, 0));
  const laR = headLookAt([0, 0.9, 0], [1, 0.9, 0]);
  check('ik: head look-at right -> yaw 90', approx(laR.yawDeg, 90));
  const laU = headLookAt([0, 0.9, 0], [0, 1.4, 1]);
  check('ik: head look-at up-forward -> pitch ~26.6 deg', Math.abs(laU.pitchDeg - 26.57) < 0.1, `pitch ${laU.pitchDeg}`);
  const rep = ikChainReport(s64.joints, {});
  check('ik: chain report has 4 chains, all exact at rest',
    rep.style === 'standard64' && rep.chains.length === 4 && rep.chains.every((c) => c.endErrorMm === 0),
    rep.chains.map((c) => `${c.chain}:${c.endErrorMm}mm`).join(' '));
  const repFar = ikChainReport(s64.joints, { armR: [0.9, 0.7, 0] });
  const armR = repFar.chains.find((c) => c.chain === 'armR');
  check('ik: armR to a 0.9 m target is unreachable with end error > 0',
    armR && !armR.reachable && armR.endErrorMm > 0, `err ${armR ? armR.endErrorMm : '?'} mm`);
}

// ================= 7. Pose library =================
{
  check('poses: library has 21 human poses', HUMAN_POSES.length === 21, `${HUMAN_POSES.length}`);
  const s64 = generateRig('standard64', 1.0);
  const names = s64.joints.map((j) => j.name);
  for (const p of HUMAN_POSES) {
    const v = validatePose(p, names);
    check(`pose: ${p.id} validates on standard64`, v.ok, v.missing.length ? `missing ${v.missing.join(',')}` : '');
  }
  const sit = getPose('sit');
  const tracks = poseToTracks(sit, 0);
  check('poses: sit has thigh rotation + Pelvis rootY track',
    tracks.Thigh_L && tracks.Thigh_L.rot[0].v[0] === 80 && tracks.Pelvis && tracks.Pelvis.pos[0].v[1] === -0.35);
  const json = serializePose('test-pose', tracks);
  const parsed = parsePoseJson(json);
  check('poses: save/load round-trips', parsed.ok && parsed.name === 'test-pose'
    && parsed.tracks.Thigh_L.rot[0].v[0] === 80);
  check('poses: bad JSON is rejected', !parsePoseJson('not json').ok);
  check('poses: JSON without tracks is rejected', !parsePoseJson('{"name":"x"}').ok);
  check('poses: unknown pose returns null', getPose('khongco') === null);
}

// ================= 8. Locomotion =================
{
  const walk = humanLocomotion('walk', 1.2, 1.0);
  results.walk12 = walk.measure;
  check('loco: walk 1.2 m/s foot slide <= 0.02 m',
    walk.measure.slideMax != null && walk.measure.slideMax <= 0.02 && walk.measure.passed === true,
    `slideMax ${walk.measure.slideMax != null ? walk.measure.slideMax.toFixed(4) : 'null'} m`);
  const run = humanLocomotion('run', 3.0, 1.0);
  results.run30 = run.measure;
  check('loco: run 3.0 m/s foot slide <= 0.02 m',
    run.measure.slideMax != null && run.measure.slideMax <= 0.02 && run.measure.passed === true,
    `slideMax ${run.measure.slideMax != null ? run.measure.slideMax.toFixed(4) : 'null'} m`);
  const jump = humanLocomotion('jump', 2.0, 1.0);
  check('loco: jump clip has hips lift > 0', jump.measure.hipsAmpM > 0, `hips amp ${jump.measure.hipsAmpM} m`);
}

// ================= 9. Mixamo retarget =================
{
  const s64 = generateRig('standard64', 1.0);
  const b35 = generateRig('basic35', 1.0);
  const rep = retargetReport(s64.joints.map((j) => j.name), b35.joints.map((j) => j.name));
  results.retargetStdToBasic = { mapped: rep.mapped, total: rep.total, twistLoss: rep.twistLoss };
  check('retarget: standard64 -> basic35 maps >= 19/23 roles', rep.mapped >= 19, `${rep.mapped}/${rep.total}`);
  check('retarget: basic35 loses twist bones (armL/armR/legL/legR)',
    rep.twistLoss.includes('upperArmL') && rep.twistLoss.includes('thighL'), rep.twistLoss.join(','));
  const dev = retargetDeviation(s64.joints, b35.joints, RETARGET_SAMPLE_POSES);
  results.retargetDeviation = dev;
  check('retarget: FK deviation <= 0.01 deg on same-rest-pose rigs',
    dev.maxDeviationDeg != null && dev.maxDeviationDeg <= 0.01, `max ${dev.maxDeviationDeg} deg`);
  // Reverse direction (the browser's: basic35 source -> advanced133 target).
  // Before the fix the source rotations were silently skipped (basic35 has
  // no Spine01/UpperArm_R) and the deviation read ~92 deg.
  const a133 = generateRig('advanced133', 1.0);
  const devRev = retargetDeviation(b35.joints, a133.joints, RETARGET_SAMPLE_POSES);
  results.retargetDeviationReverse = devRev;
  check('retarget: basic35 -> advanced133 FK deviation <= 5 deg',
    devRev.maxDeviationDeg != null && devRev.maxDeviationDeg <= 5, `max ${devRev.maxDeviationDeg} deg`);
  const rep2 = retargetReport(b35.joints.map((j) => j.name), s64.joints.map((j) => j.name));
  check('retarget: basic35 -> standard64 also maps >= 19/23', rep2.mapped >= 19, `${rep2.mapped}/${rep2.total}`);
}

// ================= 10. Advanced weight paint (synthetic symmetric grid) =================
{
  // 5x5 grid, spacing 0.1, z = 0; triangles per quad.
  const xs = [-0.2, -0.1, 0, 0.1, 0.2], ys = [0.1, 0.3, 0.5, 0.7, 0.9];
  const positions = [];
  for (const y of ys) for (const x of xs) positions.push([x, y, 0]);
  const indices = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    const a = r * 5 + c, b = a + 1, d = a + 5, e = d + 1;
    indices.push(a, b, d, b, e, d);
  }
  const boneNames = ['Thigh_L', 'Thigh_R'];
  const weights = positions.map(([x]) => x < 0 ? [{ bone: 0, w: 1 }]
    : x > 0 ? [{ bone: 1, w: 1 }] : [{ bone: 0, w: 0.5 }, { bone: 1, w: 0.5 }]);
  const adj = buildAdjacency(indices, positions.length);
  const blurred = blurWeights(weights, adj, 3);
  const varRes = neighbourVarianceBeforeAfter(weights, blurred, indices);
  results.weightVariance = varRes;
  check('paint: blur reduces neighbour weight variance',
    varRes.after < varRes.before, `${varRes.before} -> ${varRes.after}`);
  const hit = [0.2, 0.5, 0];
  const painted = paintWeightsFalloff(weights, positions, hit, 0, 0.5, 0.15, 'smooth');
  const hitVi = positions.findIndex(([x, y]) => x === 0.2 && y === 0.5);
  const hitW = painted[hitVi].find((e) => e.bone === 0);
  check('paint: smooth falloff brush adds weight at the hit vertex',
    hitW && hitW.w > 0.2, `bone0 weight ${hitW ? hitW.w.toFixed(2) : 'none'}`);
  const farVi = positions.findIndex(([x, y]) => x === -0.2 && y === 0.5);
  const farW = painted[farVi].find((e) => e.bone === 0);
  check('paint: brush does not touch verts outside the radius',
    farW && approx(farW.w, 1), `bone0 weight ${farW ? farW.w.toFixed(2) : 'none'}`);
  const delta = paintWeightsDeltaMap(weights, [{ vi: 0, delta: 0.5 }], 1);
  const dW = delta[0].find((e) => e.bone === 1);
  check('paint: per-vertex delta map adds weight', dW && dW.w > 0.2, `bone1 weight ${dW ? dW.w.toFixed(2) : 'none'}`);
  const mirrored = mirrorWeights(weights, positions, boneNames, 0);
  check('paint: mirror L<->R mirrors 20 verts, 5 centre verts unmatched',
    mirrored.mirroredCount === 20 && mirrored.unmatchedCount === 5,
    `${mirrored.mirroredCount} mirrored, ${mirrored.unmatchedCount} unmatched`);
  // A symmetric rig mirrors to itself, so observe the flip with an
  // asymmetric weight map: every vert on bone 0 -> right verts gain bone 1.
  const allLeft = positions.map(() => [{ bone: 0, w: 1 }]);
  const mirrored2 = mirrorWeights(allLeft, positions, boneNames, 0);
  const rightVi = positions.findIndex(([x, y]) => x === 0.2 && y === 0.5);
  const rightW = mirrored2.weights[rightVi].find((e) => e.bone === 1);
  check('paint: mirrored right vert now carries the right bone',
    rightW && approx(rightW.w, 1), `bone1 weight ${rightW ? rightW.w.toFixed(2) : 'none'}`);
  // Mirror is an involution on a symmetric mesh: mirroring twice restores it.
  const mirroredBack = mirrorWeights(mirrored2.weights, positions, boneNames, 0);
  const backVi = positions.findIndex(([x, y]) => x === 0.2 && y === 0.5);
  const backW = mirroredBack.weights[backVi].find((e) => e.bone === 0);
  check('paint: mirroring twice restores the original weights',
    backW && approx(backW.w, 1), `bone0 weight ${backW ? backW.w.toFixed(2) : 'none'}`);
  check('paint: mirrorBoneName swaps _L/_R and Left/Right',
    mirrorBoneName('UpperArm_L') === 'UpperArm_R' && mirrorBoneName('LeftHandThumb1') === 'RightHandThumb1');
}

// ================= 12. Breathing layer =================
{
  const layer = breathingLayer({ ratePerMin: 12, chestAmpDeg: 2, hipsAmpM: 0.004, duration: 4, fps: 24 });
  check('breath: layer has 4 tracks (spine, hips, armL, armR)', layer.tracks.length === 4);
  const seam = Math.max(...layer.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
  check('breath: layer loops exactly (seam 0)', seam === 0, `seam ${seam}`);
  const walk = humanLocomotion('walk', 1.2, 1.0).clip;
  const blended = additiveBlend(walk, layer, 1);
  check('breath: blended clip keeps the base duration', blended.duration === walk.duration);
  const bseam = Math.max(...blended.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
  check('breath: blended clip loops exactly (seam 0)', bseam === 0, `seam ${bseam}`);
  const spineTrack = layer.tracks.find((t) => t.bone === 'spine');
  check('breath: spine track peaks at the chest amp (2 deg)',
    Math.abs(Math.max(...spineTrack.values) - 2) < 1e-9, `peak ${Math.max(...spineTrack.values)}`);
  check('breath: sampleProcTrack at t=0 returns the first value',
    approx(sampleProcTrack(spineTrack, 0), spineTrack.values[0]));
}

// ================= 13. Detailed hands =================
{
  for (const id of Object.keys(HAND_POSES)) {
    const a = handPoseAngles(id, 'L');
    check(`hands: pose ${id} has 10 finger joints per side`, a && Object.keys(a).length === 10);
  }
  const fist = handPoseAngles('fist', 'L');
  check('hands: fist curls every finger 80 deg', Object.values(fist).every((v) => v[0] === 80 || v[0] === 50));
  const point = handPoseAngles('point', 'R');
  check('hands: point keeps Index straight, curls the rest',
    point.Index01_R[0] === 0 && point.Middle01_R[0] === 80);
  const basic = handPoseAngles('fist', 'L', 'basic35');
  check('hands: basic35 naming uses LeftHandThumb1', basic.LeftHandThumb1 && basic.LeftHandMiddle1);
  const ik = fingerIK({ base: [0, 0.5, 0], mid: [0, 0.4, 0], tip: [0, 0.3, 0] }, [0.05, 0.35, 0]);
  check('hands: finger IK reaches a target within reach (< 1 mm)',
    ik.reachable && ik.endErrorMm < 1, `err ${ik.endErrorMm} mm`);
  check('hands: finger IK returns solved base/mid/tip positions',
    ik.positions && Array.isArray(ik.positions.mid) && Array.isArray(ik.positions.tip)
    && Math.hypot(ik.positions.tip[0] - 0.05, ik.positions.tip[1] - 0.35) < 0.001);
}

// ================= 14. Multi-segment spine =================
{
  const s = spineBendAngles(20, 10);
  const sum = ['Spine01', 'Spine02', 'Chest', 'UpperChest'].reduce((a, n) => a + s[n][0], 0);
  const sumTw = ['Spine01', 'Spine02', 'Chest', 'UpperChest'].reduce((a, n) => a + s[n][1], 0);
  check('spine: bend splits evenly over 4 segments (20 deg total)',
    approx(sum, 20) && approx(s.Spine01[0], 5), `sum ${sum}`);
  check('spine: twist splits evenly over 4 segments (10 deg total)',
    approx(sumTw, 10) && approx(s.Chest[1], 2.5), `sum ${sumTw}`);
}

// ================= 16. Export name presets =================
{
  const s64 = generateRig('standard64', 1.0);
  const mx = renameJoints(s64.joints, 'mixamo');
  check('export: Mixamo rename has no duplicate target names', mx.duplicates.length === 0,
    mx.duplicates.length ? JSON.stringify(mx.duplicates) : '');
  check('export: Mixamo maps >= 30 joints', mx.mapping.length >= 30, `${mx.mapping.length}`);
  check('export: Mixamo leaves twists + UpperChest unmapped',
    mx.unmapped.includes('UpperArmTwist_L') && mx.unmapped.includes('UpperChest'));
  check('export: Mixamo maps Pelvis -> Hips and Thigh_L -> LeftUpLeg',
    mx.mapping.find((m) => m.from === 'Pelvis' && m.to === 'Hips')
    && mx.mapping.find((m) => m.from === 'Thigh_L' && m.to === 'LeftUpLeg'));
  const un = renameJoints(s64.joints, 'unity');
  check('export: Unity maps >= 20 joints', un.mapping.length >= 20, `${un.mapping.length}`);
  check('export: unknown preset returns null', renameJoints(s64.joints, 'nope') === null);
  check('export: name maps expose mixamo + unity', 'mixamo' in EXPORT_NAME_MAPS && 'unity' in EXPORT_NAME_MAPS);
}

// ================= Real GLB: nv2_1 (mesh-only chibi) =================
{
  const m = measureProportions(nv2.positions, nv2.height, nv2.bbox);
  results.nv2Proportions = m;
  check('glb: nv2_1 headUnits measurable (2..9)', m.headUnits != null && m.headUnits > 2 && m.headUnits < 9,
    `headUnits ${m.headUnits != null ? m.headUnits.toFixed(2) : 'null'}`);
  const face = faceBonesForRig(nv2.positions, nv2.height, generateRig('standard64', nv2.height).joints);
  check('glb: nv2_1 face bones estimated (5 bones)', face.bones.length === 5, `bones=${face.bones.length} conf=${face.confidence}`);
  const regions = detectAccessoryRegions(nv2.positions, nv2.height, nv2.bbox);
  check('glb: nv2_1 robe detected as skirt region', regions.skirt.found, `${regions.skirt.vertCount} verts`);
  const cov = humanSkeletonCoverage(generateRig('advanced133', nv2.height).joints, toRigSpace(nv2), nv2.height);
  check('glb: Advanced 133 covers > 75% of nv2_1 verts within 15 cm', cov.coverage15 > 0.75,
    `5cm ${(cov.coverage * 100).toFixed(0)}% / 15cm ${(cov.coverage15 * 100).toFixed(0)}%, median ${cov.medianDist} m`);
}

results.pass = pass; results.fail = fail;
fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
process.exit(fail ? 1 : 0);
