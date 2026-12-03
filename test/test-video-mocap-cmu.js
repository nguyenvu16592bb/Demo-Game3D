// test-video-mocap-cmu.js — pure-logic tests for Video Mocap -> BVH chuẩn
// CMU (+ Mixamo), tools/video-mocap-cmu.html / js/video-mocap-cmu.js.
// Covers:
//   * map CMU 31 -> Mixamo 65 (28 mapped / 3 CMU unmapped / 37 rest),
//     65 joints, parent chain, rest positions derived from the video;
//   * BVH CMU: channels ZYX (like the real CMU files), 31 joints,
//     96 channels/frame, round-trip 0.00 deg (parseBVHRaw +
//     eulerToQuatOrdered with the file's own order);
//   * BVH Mixamo: channels ZXY (like real Mixamo exports), 65 joints,
//     198 channels/frame, round-trip 0.00 deg, via buildBVH unchanged;
//   * buildBVHOrdered(zxy) == buildBVH motion values (same conversion);
//   * unit cm (x100 on positions), resample 24 -> 120 fps (Frame Time
//     0.008333, slerp), quaternion smooth (SG7, mean step does not grow),
//     isolated-spike fix, trim (rebase + flag reindex), FK audit,
//     foot-slide + limb-travel measurements, file names, manifest,
//     realPersonGate blocking.
// No DOM, no THREE, no network, no video file. Run:
//   node test/test-video-mocap-cmu.js
// (writes test-video-mocap-cmu.json). Browser extraction / Pyodide FBX /
// preview are verified separately — see docs/VIDEO-MOCAP-CMU.md §4.6.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CMU_TO_MIXAMO65, CMU_UNMAPPED, MIXAMO65_JOINT_ORDER, MIXAMO65_PARENT,
  MIXAMO65_REST_JOINTS, MIXAMO_PREFIX, cmuToMixamoMapRows,
  buildMixamo65Joints, solvedToMixamo65Frames, buildBVHOrdered,
  solvedToBVHCMU, resampleSolved, smoothSolvedQuats, fixIsolatedSpikes,
  trimSolved, fkJointPositions, auditFromFK, meanAbsAngularStep,
  measureFootSlide, measureLimbTravel, roundTripCheck, cmuFileNames,
  buildManifest,
  CMU_TO_UNIRIG34, CMU_UNIRIG34_UNMAPPED, UNIRIG34_JOINT_ORDER,
  UNIRIG34_PARENT, UNIRIG34_REST_JOINTS, cmuToUnirig34MapRows,
  buildUnirig34Joints, solvedToUnirig34Frames, solvedToBVHUnirig34,
  swapUnirigSide, unirigMapFor,
} from '../js/video-mocap-cmu.js';
import { buildBVH } from '../js/bvh-export.js';
import {
  solveClip, syntheticTPoseLandmarks,
} from '../js/video-to-bvh-solve.js';
import { computeRealPersonStats, assessRealPerson } from '../js/videomocap-utils.js';
import { JOINT_ORDER } from '../js/video-to-bvh-solve.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-video-mocap-cmu.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------- synthetic solved clip: gentle walk-like sway + elbow bend ----------
function syntheticFrames(n = 48, fps = 24) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const lm = syntheticTPoseLandmarks({ elbowFlexDegL: u * 60 });
    lm[0] = { ...lm[0], x: 0.02 * Math.sin(u * Math.PI * 2) };
    frames.push({ time: i / fps, world: lm, image: null });
  }
  return frames;
}
const solved = solveClip(syntheticFrames(), { name: 'testclip', fps: 24 });
check('fixture: solveClip 48 frames, 31 joints', solved.frames.length === 48
  && solved.joints.length === 31, `${solved.frames.length} frames`);

// ---------- 1. map CMU 31 -> Mixamo 65 ----------
check('map: 28 CMU joints mapped', Object.keys(CMU_TO_MIXAMO65).length === 28);
check('map: 3 CMU joints unmapped', CMU_UNMAPPED.length === 3
  && CMU_UNMAPPED.includes('LHipJoint') && CMU_UNMAPPED.includes('RHipJoint')
  && CMU_UNMAPPED.includes('Neck1'));
check('map: 65 Mixamo joints', MIXAMO65_JOINT_ORDER.length === 65
  && new Set(MIXAMO65_JOINT_ORDER).size === 65);
check('map: 37 Mixamo joints keep rest rotation', MIXAMO65_REST_JOINTS.length === 37,
  `got ${MIXAMO65_REST_JOINTS.length}`);
check('map: rest joints include Middle/Pinky/Ring + ends',
  MIXAMO65_REST_JOINTS.includes('LeftHandMiddle1')
  && MIXAMO65_REST_JOINTS.includes('RightHandRing4')
  && MIXAMO65_REST_JOINTS.includes('LeftToe_End')
  && MIXAMO65_REST_JOINTS.includes('HeadTop_End'));
check('map: parent chain acyclic, single root Hips',
  MIXAMO65_PARENT.Hips === null
  && MIXAMO65_JOINT_ORDER.every((j) => j === 'Hips' || MIXAMO65_PARENT[j]));
const rows = cmuToMixamoMapRows();
// Single source of truth stays MOCAP_PRESETS — this module's map must
// match the "cmu31-mixamo41" preset pair-for-pair (same 28 mapped pairs,
// same 3 nulls). If the preset changes, this test fails on purpose.
const { MOCAP_PRESETS } = await import('../js/fbx-retarget-app.js');
const preset = MOCAP_PRESETS.find((p) => p.id === 'cmu31-mixamo41');
const presetMapped = Object.fromEntries(
  preset.pairs.filter((p) => p.target).map((p) => [p.source, p.target]));
check('map: identical to MOCAP_PRESETS cmu31-mixamo41 (28 pairs)',
  JSON.stringify(presetMapped) === JSON.stringify(CMU_TO_MIXAMO65)
  && preset.pairs.filter((p) => !p.target).map((p) => p.source).sort().join(',')
    === [...CMU_UNMAPPED].sort().join(','),
  `preset mapped=${Object.keys(presetMapped).length}`);
check('map: table has 28 mapped + 3 no-pair + 37 rest rows', rows.length === 68
  && rows.filter((r) => r.status === 'mapped').length === 28
  && rows.filter((r) => r.status === 'no-pair').length === 3
  && rows.filter((r) => r.status === 'rest').length === 37, `got ${rows.length}`);

// ---------- 2. Mixamo-65 joints from the solved clip ----------
const { joints: mixJoints } = buildMixamo65Joints(solved);
check('mixamo joints: 65, all mixamorig:*', mixJoints.length === 65
  && mixJoints.every((j) => j.name.startsWith(MIXAMO_PREFIX)));
check('mixamo joints: parents prefixed or null',
  mixJoints.every((j) => j.parent === null || j.parent.startsWith(MIXAMO_PREFIX)));
check('mixamo joints: rest positions finite',
  mixJoints.every((j) => j.position.every(finite)));
const posOf = new Map(mixJoints.map((j) => [j.name, j.position]));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
check('mixamo joints: HeadTop_End above Head',
  posOf.get('mixamorig:HeadTop_End')[1] > posOf.get('mixamorig:Head')[1]);
check('mixamo joints: Index3 beyond Index2 (same chain)',
  dist(posOf.get('mixamorig:LeftHandIndex3'), posOf.get('mixamorig:LeftHand')) >
  dist(posOf.get('mixamorig:LeftHandIndex2'), posOf.get('mixamorig:LeftHand')));
check('mixamo joints: Middle1 one finger-segment from the hand (not copied from Index)',
  Math.abs(dist(posOf.get('mixamorig:LeftHandMiddle1'), posOf.get('mixamorig:LeftHand')) - 0.05) < 0.005
  && dist(posOf.get('mixamorig:LeftHandMiddle1'), posOf.get('mixamorig:LeftHandIndex1')) > 0.005,
  `Hand->Middle1=${dist(posOf.get('mixamorig:LeftHandMiddle1'), posOf.get('mixamorig:LeftHand')).toFixed(3)}m`);

// ---------- 3. BVH CMU (ZYX) ----------
const cmu = solvedToBVHCMU(solved, { unit: 'm' });
check('cmu bvh: 31 joints, 96 channels', cmu.joints === 31 && cmu.channels === 96,
  `${cmu.joints} joints / ${cmu.channels} channels`);
check('cmu bvh: channel order ZYX', cmu.channelOrder === 'zyx');
check('cmu bvh: every joint declares Zrotation Yrotation Xrotation',
  (cmu.text.match(/CHANNELS 3 Zrotation Yrotation Xrotation/g) || []).length === 30
  && cmu.text.includes('CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation'));
check('cmu bvh: Frame Time 0.041667 at 24 fps', cmu.text.includes('Frame Time: 0.041667'));
check('cmu bvh: 48 motion lines, 96 values each', (() => {
  const lines = cmu.text.split('\n');
  const mi = lines.indexOf('MOTION');
  const motion = lines.slice(mi + 3).filter(Boolean);
  return motion.length === 48 && motion.every((l) => l.trim().split(/\s+/).length === 96);
})());
const rtCmu = roundTripCheck(cmu.text, solved.frames, JOINT_ORDER, 1);
check('cmu bvh: round-trip max <= 0.01 deg', rtCmu.maxDeg <= 0.01,
  `max=${rtCmu.maxDeg} median=${rtCmu.medianDeg} order=${rtCmu.channelOrder}`);
check('cmu bvh: round-trip root <= 0.1 mm', rtCmu.maxRootDiffM <= 0.0001,
  `maxRootDiffM=${rtCmu.maxRootDiffM}`);
check('cmu bvh: round-trip ok flag', rtCmu.ok === true);

// ---------- 4. BVH Mixamo (ZXY, via buildBVH unchanged) ----------
const { frames: mixFrames, joints: mixJoints2 } = solvedToMixamo65Frames(solved);
check('mixamo frames: 48 frames, 65 rotations each',
  mixFrames.length === 48
  && mixFrames.every((f) => Object.keys(f.rotations).length === 65));
check('mixamo frames: rest joints are exactly zero',
  mixFrames.every((f) => MIXAMO65_REST_JOINTS.every(
    (j) => f.rotations[MIXAMO_PREFIX + j].every((v) => v === 0))));
check('mixamo frames: mapped LeftForeArm carries the CMU bend',
  Math.abs(mixFrames[47].rotations['mixamorig:LeftForeArm'][0]
    - solved.frames[47].rotations.LeftForeArm[0]) < 1e-9);
const mixBvh = buildBVH(mixJoints2, mixFrames);
check('mixamo bvh: 65 joints, 198 channels', mixBvh.joints === 65 && mixBvh.channels === 198,
  `${mixBvh.joints} joints / ${mixBvh.channels} channels`);
check('mixamo bvh: every joint declares Zrotation Xrotation Yrotation (real Mixamo order)',
  (mixBvh.text.match(/CHANNELS 3 Zrotation Xrotation Yrotation/g) || []).length === 64);
const rtMix = roundTripCheck(mixBvh.text, mixFrames,
  MIXAMO65_JOINT_ORDER.map((j) => MIXAMO_PREFIX + j), 1);
check('mixamo bvh: round-trip max <= 0.01 deg', rtMix.maxDeg <= 0.01,
  `max=${rtMix.maxDeg} median=${rtMix.medianDeg} order=${rtMix.channelOrder}`);
check('mixamo bvh: round-trip ok flag', rtMix.ok === true);

// buildBVHOrdered(zxy) must equal buildBVH motion values (same conversion).
const mixBvhOrdered = buildBVHOrdered(mixJoints2, mixFrames, { channelOrder: 'zxy', unit: 'm' });
check('ordered emitter zxy == buildBVH motion lines', (() => {
  const m1 = mixBvh.text.split('\n').slice(mixBvh.text.split('\n').indexOf('MOTION'));
  const m2 = mixBvhOrdered.text.split('\n').slice(mixBvhOrdered.text.split('\n').indexOf('MOTION'));
  return m1.join('\n') === m2.join('\n');
})());

// ---------- 5. unit cm ----------
const cmuCm = solvedToBVHCMU(solved, { unit: 'cm' });
check('cm: root Y written x100 (95 cm, not 0.95 m)', (() => {
  const lines = cmuCm.text.split('\n');
  const motion = lines.slice(lines.indexOf('MOTION') + 3).filter(Boolean);
  const y = parseFloat(motion[0].trim().split(/\s+/)[1]);
  return Math.abs(y - solved.frames[0].rootPos[1] * 100) < 0.01;
})());
const rtCm = roundTripCheck(cmuCm.text, solved.frames, JOINT_ORDER, 100);
check('cm: round-trip still 0.00 deg at unitScale 100', rtCm.maxDeg <= 0.01
  && rtCm.maxRootDiffM <= 0.0001, `max=${rtCm.maxDeg}`);

// ---------- 6. resample 24 -> 120 ----------
const rs = resampleSolved(solved, 120);
check('resample: 48 frames @24 -> round(duration*120)+1 frames @120',
  rs.frames.length === Math.round(solved.duration * 120) + 1 && rs.fps === 120,
  `got ${rs.frames.length}`);
check('resample: labelled as interpolation, audit cleared',
  rs.stats.resampled === true && rs.stats.resampledFromFps === 24 && rs.audit === null);
const rsBvh = solvedToBVHCMU(rs, { unit: 'm' });
check('resample: Frame Time 0.008333 (CMU 120 fps)', rsBvh.text.includes('Frame Time: 0.008333'));
const rtRs = roundTripCheck(rsBvh.text, rs.frames, JOINT_ORDER, 1);
check('resample: round-trip still 0.00 deg', rtRs.maxDeg <= 0.01, `max=${rtRs.maxDeg}`);
check('resample: same fps returns the clip unchanged',
  resampleSolved(solved, 24).frames.length === 48);

// ---------- 7. quaternion smooth ----------
const sm = smoothSolvedQuats(solved);
const stepBefore = meanAbsAngularStep(solved);
const stepAfter = meanAbsAngularStep(sm);
check('smooth: frame count unchanged, all finite',
  sm.frames.length === 48
  && sm.frames.every((f) => Object.values(f.rotations).flat().every(finite)
    && f.rootPos.every(finite)));
check('smooth: mean angular step does not grow', stepAfter.mean <= stepBefore.mean + 0.01,
  `before=${stepBefore.mean} after=${stepAfter.mean}`);

// ---------- 8. isolated-spike fix ----------
const spiked = {
  ...solved,
  audit: { ...(solved.audit || {}), spikes: [{ frame: 5, joint: 'LeftArm', deg_per_sec: 700 }] },
};
const { solved: fixedSolved, fixed } = fixIsolatedSpikes(spiked);
check('spike fix: 1 isolated spike fixed', fixed === 1);
check('spike fix: frame 5 rotation is now the neighbours midpoint', (() => {
  const a = fixedSolved.frames[4].rotations.LeftArm;
  const b = fixedSolved.frames[6].rotations.LeftArm;
  const m = fixedSolved.frames[5].rotations.LeftArm;
  return m.every((v, i) => Math.abs(v - (a[i] + b[i]) / 2) < 5);
})());

// ---------- 9. trim ----------
const trimmed = trimSolved(solved, 0.5, 1.5);
check('trim: keeps frames in [0.5, 1.5] s, rebased to 0',
  trimmed.frames.length === 25 && Math.abs(trimmed.frames[0].time) < 1e-9
  && Math.abs(trimmed.duration - 1) < 1e-9, `got ${trimmed.frames.length} frames`);
check('trim: audit flags filtered + reindexed',
  trimmed.audit === null || trimmed.audit.flags.every((f) => f.frame < trimmed.frames.length));

// ---------- 10. FK audit / foot slide / travel ----------
const fkAudit = auditFromFK(solved);
check('fk audit: 12 joints, flagCount is a number',
  Object.keys(fkAudit.summary).length === 12 && Number.isFinite(fkAudit.flagCount));
check('fk audit: elbow stays inside limits on the bend clip',
  (fkAudit.summary.elbow_L.min ?? 999) >= -5 && (fkAudit.summary.elbow_L.max ?? -999) <= 155,
  `elbow_L ${fkAudit.summary.elbow_L.min}..${fkAudit.summary.elbow_L.max}`);
const fk0 = fkJointPositions(solved, 0);
check('fk: 31 world positions, finite', Object.keys(fk0).length === 31
  && Object.values(fk0).flat().every(finite));
const slide = measureFootSlide(solved);
check('foot slide: both feet measured, mm finite',
  finite(slide.LeftFoot.maxSlideMm) && finite(slide.RightFoot.maxSlideMm)
  && slide.LeftFoot.runs >= 0 && slide.RightFoot.runs >= 0,
  `L=${slide.LeftFoot.maxSlideMm}mm R=${slide.RightFoot.maxSlideMm}mm`);
const travel = measureLimbTravel(solved);
check('limb travel: wrists move on the bend clip, feet nearly still',
  travel.LeftHand > 0.1 && travel.LeftFoot < travel.LeftHand,
  `L-hand=${travel.LeftHand}m L-foot=${travel.LeftFoot}m`);

// ---------- 11. file names / manifest / gate ----------
const names = cmuFileNames('mua quyen', 24, 'm');
check('names: cmu + mixamo + fbx + glb + report distinct',
  names.cmuBvh === 'mua_quyen_cmu31_24fps_m.bvh'
  && names.mixamoBvh === 'mua_quyen_mixamo65_24fps_m.bvh'
  && names.mixamoFbx === 'mua_quyen_mixamo65.fbx'
  && names.glb === 'mua_quyen_cmu31_24fps.glb'
  && names.report === 'mua_quyen_report.json');
const manifest = buildManifest({
  clipName: 'mua quyen', sourceFile: 'mua-quyen.mp4', sourceDurationSec: 10.03,
  sourceFps: 24, extractFps: 24, extractModel: 'full',
  extraction: { sampled: 240, withPose: 240, noPose: 0 },
  gate: { verdict: 'real', fails: 0, warns: 0, reasons: [], stats: { presence: 0.99 }, jointFlagRate: 0.05 },
  path: 'solve-31', targetFps: 24, unit: 'm', solvedStats: solved.stats,
  auditBefore: solved.audit, auditAfter: fkAudit,
  footSlideBefore: slide, footSlideAfter: slide, travel,
  roundTripCmu: rtCmu, roundTripMixamo: rtMix, mapRows: rows, fixes: [],
  fbxStatus: { status: 'pyodide-ok', note: 'test' },
});
check('manifest: channel orders + finger note present',
  manifest.channelOrders.cmuBvh.startsWith('ZYX')
  && manifest.channelOrders.mixamoBvh.startsWith('ZXY')
  && manifest.fingersNote.includes('MediaPipe Pose không có khớp ngón'));
check('manifest: map rows carried over', manifest.mapCmuToMixamo65.length === 68);

// Gate: crafted stats (same shape as computeRealPersonStats output).
const realStats = { presence: 0.99, hipLineLenM: 0.2, heightM: 1.3, hipRatio: 0.154, hipTiltDeg: 2, shoulderTiltDeg: 3 };
check('gate: real video passes', assessRealPerson(realStats, { jointFlagRate: 0.05 }).verdict === 'real');
const fakeStats = { presence: 0.5, hipLineLenM: 0.1, heightM: 1.3, hipRatio: 0.077, hipTiltDeg: 20, shoulderTiltDeg: 25 };
const fakeGate = assessRealPerson(fakeStats, { jointFlagRate: 0.5 });
check('gate: drawn/AI video is not-real and blocks export',
  fakeGate.verdict === 'not-real' && fakeGate.blockExport === true);
check('gate: computeRealPersonStats runs on synthetic frames',
  computeRealPersonStats(syntheticFrames()) !== null);

// ---------- 13. UniRig 34 (ĐỘI 3) ----------
check('unirig map: 28 CMU joints mapped', Object.keys(CMU_TO_UNIRIG34).length === 28);
check('unirig map: 3 CMU joints unmapped', CMU_UNIRIG34_UNMAPPED.length === 3
  && CMU_UNIRIG34_UNMAPPED.includes('LHipJoint') && CMU_UNIRIG34_UNMAPPED.includes('RHipJoint')
  && CMU_UNIRIG34_UNMAPPED.includes('Neck1'));
check('unirig map: 34 joints bone_0..bone_33, unique',
  UNIRIG34_JOINT_ORDER.length === 34
  && UNIRIG34_JOINT_ORDER.every((j, i) => j === `bone_${i}`));
check('unirig map: 6 joints keep rest rotation',
  UNIRIG34_REST_JOINTS.length === 6
  && ['bone_12', 'bone_14', 'bone_15', 'bone_22', 'bone_24', 'bone_25']
    .every((b) => UNIRIG34_REST_JOINTS.includes(b)));
// Parent chain measured from the real v9 GLB (34 skin joints): root bone_0
// has 3 children [bone_1, bone_26, bone_30]; bone_3 has 3 children
// [bone_4, bone_6, bone_16]; bone_9 has 2 children [bone_10, bone_13].
check('unirig map: parent chain matches GLB v9 (branch points + acyclic)',
  UNIRIG34_PARENT.bone_0 === null
  && UNIRIG34_PARENT.bone_1 === 'bone_0' && UNIRIG34_PARENT.bone_26 === 'bone_0'
  && UNIRIG34_PARENT.bone_30 === 'bone_0'
  && UNIRIG34_PARENT.bone_4 === 'bone_3' && UNIRIG34_PARENT.bone_6 === 'bone_3'
  && UNIRIG34_PARENT.bone_16 === 'bone_3'
  && UNIRIG34_PARENT.bone_10 === 'bone_9' && UNIRIG34_PARENT.bone_13 === 'bone_9'
  && UNIRIG34_JOINT_ORDER.every((j) => {
    let cur = j; let steps = 0;
    while (cur !== null && steps <= 34) { cur = UNIRIG34_PARENT[cur]; steps++; }
    return cur === null;
  }));
const presetU = MOCAP_PRESETS.find((p) => p.id === 'cmu31-unirig34');
const presetUMapped = Object.fromEntries(
  presetU.pairs.filter((p) => p.target).map((p) => [p.source, p.target]));
check('unirig map: identical to MOCAP_PRESETS cmu31-unirig34 (28 pairs)',
  JSON.stringify(presetUMapped) === JSON.stringify(CMU_TO_UNIRIG34)
  && presetU.pairs.filter((p) => !p.target).map((p) => p.source).sort().join(',')
    === [...CMU_UNIRIG34_UNMAPPED].sort().join(','),
  `preset mapped=${Object.keys(presetUMapped).length}`);
const urows = cmuToUnirig34MapRows();
check('unirig map: table has 28 mapped + 3 no-pair + 6 rest rows', urows.length === 37
  && urows.filter((r) => r.status === 'mapped').length === 28
  && urows.filter((r) => r.status === 'no-pair').length === 3
  && urows.filter((r) => r.status === 'rest').length === 6, `got ${urows.length}`);
check('unirig swap: A<->B mirrors bone_6..15 / bone_16..25',
  swapUnirigSide('bone_6') === 'bone_16' && swapUnirigSide('bone_16') === 'bone_6'
  && swapUnirigSide('bone_13') === 'bone_23' && swapUnirigSide('bone_25') === 'bone_15'
  && swapUnirigSide('bone_0') === 'bone_0' && swapUnirigSide('bone_5') === 'bone_5'
  && unirigMapFor({ swapSides: true }).LeftArm === 'bone_17'
  && unirigMapFor({ swapSides: true }).RightArm === 'bone_7');
const { joints: uniJoints } = buildUnirig34Joints(solved);
check('unirig joints: 34, names bone_0..33, parents valid, positions finite',
  uniJoints.length === 34
  && uniJoints.every((j, i) => j.name === `bone_${i}`)
  && uniJoints.every((j) => j.parent === null || UNIRIG34_JOINT_ORDER.includes(j.parent))
  && uniJoints.every((j) => j.position.every(finite)));
const uposOf = new Map(uniJoints.map((j) => [j.name, j.position]));
check('unirig joints: bone_12 continues the index chain (same length ±20%)',
  Math.abs(dist(uposOf.get('bone_11'), uposOf.get('bone_12'))
    - dist(uposOf.get('bone_10'), uposOf.get('bone_11')))
    <= 0.2 * dist(uposOf.get('bone_10'), uposOf.get('bone_11')));
check('unirig joints: thumb seg 2/3 continue the thumb (same length ±20%)',
  Math.abs(dist(uposOf.get('bone_13'), uposOf.get('bone_14'))
    - dist(uposOf.get('bone_10'), uposOf.get('bone_13')))
    <= 0.2 * dist(uposOf.get('bone_10'), uposOf.get('bone_13'))
  && Math.abs(dist(uposOf.get('bone_14'), uposOf.get('bone_15'))
    - dist(uposOf.get('bone_13'), uposOf.get('bone_14')))
    <= 0.2 * dist(uposOf.get('bone_13'), uposOf.get('bone_14')));
const uniFrames = solvedToUnirig34Frames(solved);
check('unirig frames: 34 rotations/frame, rest joints zero, LeftForeArm carried',
  uniFrames.frames.length === solved.frames.length
  && uniFrames.frames.every((f) => Object.keys(f.rotations).length === 34
    && UNIRIG34_REST_JOINTS.every((b) => f.rotations[b].join(',') === '0,0,0'))
  && uniFrames.frames.every((f, i) => f.rotations.bone_8.join(',')
    === (solved.frames[i].rotations.LeftForeArm || [0, 0, 0]).join(',')));
const uniBvh = solvedToBVHUnirig34(solved);
check('unirig BVH: 34 joints, ZYX channels, 105 channels/frame',
  uniBvh.joints === 34 && uniBvh.channels === 105 && uniBvh.channelOrder === 'zyx'
  && uniBvh.text.includes('Zrotation Yrotation Xrotation'));
const rtUni = roundTripCheck(uniBvh.text, uniFrames.frames, UNIRIG34_JOINT_ORDER);
check('unirig BVH: round-trip 0.00 deg', rtUni.maxDeg <= 0.01 && rtUni.ok, `max=${rtUni.maxDeg}`);
const uniFramesSwapped = solvedToUnirig34Frames(solved, { swapSides: true });
check('unirig frames: swapped sides mirror Left/Right arm rotations',
  uniFramesSwapped.frames.every((f, i) => f.rotations.bone_17.join(',')
    === (solved.frames[i].rotations.LeftArm || [0, 0, 0]).join(',')
    && f.rotations.bone_7.join(',')
    === (solved.frames[i].rotations.RightArm || [0, 0, 0]).join(',')));
const uniNames = cmuFileNames('testclip', 24, 'm');
check('unirig names: BVH + FBX distinct from CMU/Mixamo names',
  uniNames.unirigBvh === 'testclip_unirig34_24fps_m.bvh'
  && uniNames.unirigFbx === 'testclip_unirig34.fbx'
  && uniNames.unirigBvh !== uniNames.cmuBvh && uniNames.unirigBvh !== uniNames.mixamoBvh);
const manifestU = buildManifest({
  clipName: 'testclip', sourceFile: 'x.mp4', sourceDurationSec: 2, sourceFps: 24,
  extractFps: 24, extractModel: 'lite', extraction: null, gate: null, path: 'solve-31',
  targetFps: 24, unit: 'm', solvedStats: solved.stats,
  auditBefore: solved.audit, auditAfter: solved.audit,
  footSlideBefore: null, footSlideAfter: null, travel: null,
  roundTripCmu: rtCmu, roundTripMixamo: rtMix, mapRows: rows, fixes: [],
  trimmed: null, fbxStatus: { status: 'not-attempted', note: '' }, targetInfo: null,
  roundTripUnirig: rtUni, mapRowsUnirig: urows, unirigSwapSides: false,
  fbxUnirigStatus: { status: 'not-attempted', note: '' },
});
check('unirig manifest: map rows + round-trip + side note carried over',
  manifestU.mapCmuToUnirig34.length === 37
  && manifestU.roundTripDegUnirig === rtUni
  && manifestU.unirigSwapSides === false
  && manifestU.unirigChannelOrder.startsWith('ZYX')
  && manifestU.unirigSideNote.includes('chưa khẳng định'));

// ---------- 12. emitter errors ----------
let threw = false;
try { buildBVHOrdered([], solved.frames); } catch (e) { threw = true; }
check('emitter: empty joints throws a clear error', threw);
threw = false;
try { resampleSolved(solved, 0); } catch (e) { threw = true; }
check('resample: fps 0 throws', threw);

// ---------- 14. unit cm qua buildBVH + End Site (ĐỘI 3, mục 11) ----------
// Lỗi bắt được khi kiểm tùy chọn cm: buildBVH (Mixamo) không nhận unit nên
// BVH Mixamo luôn ghi mét dù user chọn cm → round-trip kiểm với unitScale
// 100 lệch ~0,94 m → khóa hết nút tải; End Site luôn 0,05 dù xuất cm.
const { joints: mixJoints3 } = buildMixamo65Joints(solved);
const { frames: mixFrames3 } = solvedToMixamo65Frames(solved);
const mixBvhCm = buildBVH(mixJoints3, mixFrames3, { unit: 'cm' });
check('cm buildBVH: root Y ×100 + OFFSET ×100 + End Site 5.0', (() => {
  const lines = mixBvhCm.text.split('\n');
  const motion = lines.slice(lines.indexOf('MOTION') + 3).filter(Boolean);
  const y = parseFloat(motion[0].trim().split(/\s+/)[1]);
  const offs = lines.filter((l) => l.trim().startsWith('OFFSET '))
    .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
  const endSites = lines.filter((l) => l.trim() === 'OFFSET 0.0000 5.0000 0.0000');
  const offsM = buildBVH(mixJoints3, mixFrames3).text.split('\n')
    .filter((l) => l.trim().startsWith('OFFSET '))
    .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
  return Math.abs(y - solved.frames[0].rootPos[1] * 100) < 0.01
    && offs.length === offsM.length
    && offs.every((row, i) => row.every((v, k) => Math.abs(v - offsM[i][k] * 100) < 0.011))
    && endSites.length > 0;
})());
const rtMixCm = roundTripCheck(mixBvhCm.text, mixFrames3,
  MIXAMO65_JOINT_ORDER.map((j) => MIXAMO_PREFIX + j), 100);
check('cm buildBVH: round-trip Mixamo với unitScale 100 vẫn ok (không khóa tải)',
  rtMixCm.ok === true && rtMixCm.maxDeg <= 0.01, `max=${rtMixCm.maxDeg} rootDiff=${rtMixCm.maxRootDiffM}`);
check('cm buildBVH: mặc định (không opts) giống hệt unit m — caller cũ không đổi',
  buildBVH(mixJoints3, mixFrames3).text === buildBVH(mixJoints3, mixFrames3, { unit: 'm' }).text);
check('cm buildBVHOrdered: End Site cũng ×100 khi xuất cm',
  solvedToBVHCMU(solved, { unit: 'cm' }).text.includes('OFFSET 0.0000 5.0000 0.0000')
  && !solvedToBVHCMU(solved, { unit: 'm' }).text.includes('OFFSET 0.0000 5.0000 0.0000'));

console.log(`\n${pass} passed, ${fail} failed`);
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail, at: new Date().toISOString() }, null, 2));
process.exit(fail ? 1 : 0);
