// test-mocap-video.js — M6: video mocap + video-similarity check + Auto Gen fix.
// Two parts:
//   (A) Synthetic (ground truth): landmark frames are GENERATED from the
//       nv2 NeckFix rig's own rest joint positions (so the "video" and the
//       rig agree by construction), with a known left-arm raise. The clip
//       built from those landmarks must score high on the matching rig,
//       worse on a perturbed rig (arm joints offset 30 cm), and the
//       similarity score must increase after the fix loop while the Test
//       Rig stays >= 70 (the Test Rig does NOT measure joint placement —
//       a rig with its arms outside the mesh still scores ~86 — so it is
//       a guard here, not the driver; see the note at the perturbation).
//   (B) Real video: the staff form (Thập Bát Côn) landmarks extracted with
//       MediaPipe PoseLandmarker heavy 1.2.3 from the user's real video
//       (~/workspace/.test-mocap/out/staff_landmarks.json, 240 frames at
//       24 fps, 2026-11-27). The clip is built from the real landmarks, the
//       similarity is measured on both nv2 rigs, and the fix loop runs on
//       the NeckFix + Standard 64 rig. Numbers are REPORTED (the chibi's
//       proportions differ from the adult performer, so the similarity may
//       stay REVIEW/FAIL even after the rig is fixed — the Test Rig is what
//       Auto Gen can fix; the proportion gap is in the mesh, not the rig).
//       If the landmark file is missing, part (B) is SKIPPED with a clear
//       message (the JSON records it) — the synthetic part still validates
//       the code.
// Run: node test/test-mocap-video.js (reads ~/workspace/nhanvat23/*.glb and
// the staff landmarks, read-only; writes test/test-mocap-video.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { landmarksToClip, mediapipeToCharacterSpace, LANDMARK_NAMES } from '../js/mediapipe-map.js';
import { scoreVideoSimilarity, poseJointsAtTime, motionAmplitudes, fixRigWithMocap, autoGenRigWithMocap, restOffsets } from '../js/video-similarity.js';
import { measureRig, weightForFromSkin, weightForFromSegments } from '../js/rig-autogen.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const STAFF = path.resolve(process.env.HOME, 'workspace/.test-mocap/out/staff_landmarks.json');
const OUT = path.join(DIR, 'test-mocap-video.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;

// ---------- GLB -> rig + mesh (same assembly as test-autogen.js) ----------
function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [], indices = [], skinJoints = [], skinWeights = [];
  let hasSkin = false;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
        positions.push(p[0], p[1], p[2]);
      }
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(off + idx.data[i]);
      }
      const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
      const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
      if (j && w) {
        hasSkin = true;
        for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) { skinJoints.push(j.data[vi * 4 + k]); skinWeights.push(w.data[vi * 4 + k]); }
      } else {
        for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
      }
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  return { gltf, worlds, positions, indices, skinJoints, skinWeights, hasSkin, height: maxY - minY, feetMinY: minY };
}

const neckFix = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const posTriples = [];
for (let i = 0; i < neckFix.positions.length; i += 3) posTriples.push([neckFix.positions[i], neckFix.positions[i + 1], neckFix.positions[i + 2]]);
const neck = checkNeckHeadGeometry(posTriples, neckFix.height);
const rig64 = generateRig('standard64', neckFix.height);
const jointPos64 = {};
rig64.joints.forEach((j) => { jointPos64[j.name] = j.position; });
const segments64 = rig64.joints.filter((j) => j.parent && jointPos64[j.parent])
  .map((j) => ({ a: jointPos64[j.parent], b: j.position, joint: j.name }));
const map64 = autoMap(rig64.joints.map((j) => j.name));
const baseInput = {
  positions: neckFix.positions, indices: neckFix.indices,
  joints: rig64.joints, skinJoints: null, skinWeights: null,
  jointNames: rig64.joints.map((j) => j.name), segments: segments64,
  height: neckFix.height, feetMinY: neckFix.feetMinY,
  neckVertsNear: neck.neck.max, headVertsNear: neck.head.max,
  mapping: map64.map,
};
const weightFor64 = weightForFromSegments(neckFix.positions, segments64);
const testRig64 = measureRig(baseInput);
console.log(`Baseline NeckFix + Standard 64: Test Rig ${testRig64.score}/100, poses ${testRig64.poses}/${testRig64.posesTotal}`);
const offsets64 = restOffsets(rig64.joints, map64.map);
check('restOffsets: the generated Standard 64 rig hangs its arms at ~-73 deg (not a T-pose), legs ~+2.6 deg, hips/spine/head ~0',
  near(offsets64.armL, -72.9, 0.5) && near(offsets64.armR, 72.9, 0.5)
  && near(offsets64.legL, 2.6, 0.5) && near(offsets64.legR, -2.6, 0.5)
  && near(offsets64.hips, 0, 0.5) && near(offsets64.spine, 0, 0.5) && near(offsets64.head, 0, 0.5),
  `armL=${offsets64.armL.toFixed(1)} armR=${offsets64.armR.toFixed(1)} legL=${offsets64.legL.toFixed(1)}`);

// ================= (A) Synthetic ground truth =================
console.log('\n=== (A) synthetic ===');
// Landmark frames generated FROM the rig's rest joints (character space,
// y-up): the "video" agrees with the rig by construction. The left arm
// raises from T-pose to straight up over 5 frames (rotate elbow+wrist
// about the shoulder by +90 deg about Z — left arm is at +X).
function rigLandmarks(armAngleDeg = 0) {
  const P = (role) => jointPos64[map64.map[role]];
  const rotZ = (p, pivot, deg) => {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const dx = p[0] - pivot[0], dy = p[1] - pivot[1];
    return [pivot[0] + dx * c - dy * s, pivot[1] + dx * s + dy * c, p[2]];
  };
  const shoulderL = P('upperArmL'), elbowL = P('foreArmL'), wristL = P('handL');
  const elbowRaised = rotZ(elbowL, shoulderL, armAngleDeg);
  const wristRaised = rotZ(wristL, shoulderL, armAngleDeg);
  const head = P('head');
  const byName = {
    nose: [head[0], head[1], head[2] + 0.06],
    left_eye_inner: [head[0] + 0.02, head[1] + 0.02, head[2] + 0.05],
    left_eye: [head[0] + 0.04, head[1] + 0.02, head[2] + 0.05],
    left_eye_outer: [head[0] + 0.06, head[1] + 0.02, head[2] + 0.04],
    right_eye_inner: [head[0] - 0.02, head[1] + 0.02, head[2] + 0.05],
    right_eye: [head[0] - 0.04, head[1] + 0.02, head[2] + 0.05],
    right_eye_outer: [head[0] - 0.06, head[1] + 0.02, head[2] + 0.04],
    left_ear: [head[0] + 0.07, head[1], head[2]],
    right_ear: [head[0] - 0.07, head[1], head[2]],
    mouth_left: [head[0] + 0.02, head[1] - 0.03, head[2] + 0.05],
    mouth_right: [head[0] - 0.02, head[1] - 0.03, head[2] + 0.05],
    left_shoulder: shoulderL, right_shoulder: P('upperArmR'),
    left_elbow: elbowRaised, right_elbow: P('foreArmR'),
    left_wrist: wristRaised, right_wrist: P('handR'),
    left_pinky: [wristRaised[0] - 0.02, wristRaised[1] - 0.01, wristRaised[2]],
    right_pinky: [P('handR')[0] + 0.02, P('handR')[1] - 0.01, P('handR')[2]],
    left_index: [wristRaised[0] - 0.01, wristRaised[1], wristRaised[2] + 0.02],
    right_index: [P('handR')[0] + 0.01, P('handR')[1], P('handR')[2] + 0.02],
    left_thumb: [wristRaised[0] - 0.01, wristRaised[1] + 0.02, wristRaised[2]],
    right_thumb: [P('handR')[0] + 0.01, P('handR')[1] + 0.02, P('handR')[2]],
    left_hip: P('thighL'), right_hip: P('thighR'),
    left_knee: P('calfL'), right_knee: P('calfR'),
    left_ankle: P('footL'), right_ankle: P('footR'),
    left_heel: [P('footL')[0], P('footL')[1] - 0.01, P('footL')[2] - 0.03],
    right_heel: [P('footR')[0], P('footR')[1] - 0.01, P('footR')[2] - 0.03],
    left_foot_index: [P('footL')[0], P('footL')[1] - 0.02, P('footL')[2] + 0.05],
    right_foot_index: [P('footR')[0], P('footR')[1] - 0.02, P('footR')[2] + 0.05],
  };
  return LANDMARK_NAMES.map((n) => {
    const p = byName[n];
    return { x: p[0], y: p[1], z: p[2], visibility: 0.95 };
  });
}
const synthFrames = [];
for (let i = 0; i < 5; i++) {
  const a = 90 * (i / 4); // arm raises 0 -> +90 deg (left arm at +X, up = +Z rotation)
  const world = rigLandmarks(a);
  synthFrames.push({
    time: i / 15,
    world,
    // Image landmarks: orthographic front projection of the same points
    // (x -> 0.5 + x/height, y -> 0.5 - y/height, y-down) — the "video".
    image: world.map((lm) => ({ x: 0.5 + lm.x / neckFix.height, y: 0.5 - lm.y / neckFix.height, z: 0, visibility: 0.95 })),
  });
}
const synthClip = landmarksToClip(synthFrames, { id: 'mocap-video-synth', name: 'Synth arm raise', fps: 15, source: 'video' });
check('synthetic clip built from rig landmarks: 5 frames, 22 tracks',
  synthClip.tracks.length === 22 && synthClip.frames === 5 && synthClip.landmarkFrames.length === 5);
const amp = motionAmplitudes(synthClip);
check('motionAmplitudes: armL is the biggest mover in the arm-raise clip',
  amp.armL > (amp.legL || 0) && amp.armL > (amp.spine || 0),
  `armL=${Math.round(amp.armL)} spine=${Math.round(amp.spine || 0)} legL=${Math.round(amp.legL || 0)}`);
const simGood = scoreVideoSimilarity(synthClip, rig64.joints, map64.map);
check('similarity on the MATCHING rig: score is high and status is PASS',
  simGood && simGood.status === 'PASS' && simGood.score >= 80
  && simGood.meanErr <= 0.04 && simGood.framesCompared === 5 && simGood.jointsCompared.length === 13,
  simGood ? `score=${simGood.score} mean=${(simGood.meanErr * 100).toFixed(2)}% p95=${(simGood.p95 * 100).toFixed(2)}% worstJoint=${simGood.worstJoint.role}` : 'null');
check('similarity reports worst frame + worst joint + confidence',
  simGood && simGood.worstFrame && Number.isFinite(simGood.worstFrame.time)
  && simGood.worstJoint && simGood.worstJoint.role
  && near(simGood.meanConfidence, 0.95, 0.01) && simGood.lowConfidenceFrames === 0);
// FK sanity: at rest the posed joints equal the rest joints.
const posedRest = poseJointsAtTime(rig64.joints, synthClip, map64.map, 0);
const shoulderBone = map64.map.upperArmL;
check('FK at rest: posed joints equal rest joints',
  Math.abs(posedRest[shoulderBone][0] - jointPos64[shoulderBone][0]) < 1e-9
  && Math.abs(posedRest[shoulderBone][1] - jointPos64[shoulderBone][1]) < 1e-9);
// Perturbed rig: whole arm chains offset 30 cm OUTWARD (outside the mesh).
// Standard 64 arm names: Clavicle/UpperArm/ForeArm/Hand (+Twist) _L/_R.
// NOTE (measured 2026-11-29): the Test Rig score does NOT catch this —
// it measures skin/deformation, not joint placement, so a rig with its
// arms 30 cm outside the mesh scores 86 vs baseline 83 (the segment-
// derived skin re-binds the arm vertices to non-moving bones). The
// video-similarity check is the one that catches misplaced joints
// (74 -> 0). That is why the fix loop is driven by BOTH scores.
const perturbedJoints = rig64.joints.map((j) => {
  if (/Arm|Hand|Clavicle/.test(j.name)) {
    return { ...j, position: [j.position[0] + (j.position[0] >= 0 ? 0.30 : -0.30), j.position[1], j.position[2]] };
  }
  return j;
});
const perturbedPos = {};
perturbedJoints.forEach((j) => { perturbedPos[j.name] = j.position; });
const simBad = scoreVideoSimilarity(synthClip, perturbedJoints, map64.map);
check('similarity on the PERTURBED rig (arms +30 cm): score drops sharply',
  simBad && simBad.score < simGood.score && simBad.meanErr > simGood.meanErr,
  `good=${simGood.score} perturbed=${simBad ? simBad.score : 'null'} mean=${simBad ? (simBad.meanErr * 100).toFixed(2) : '?'}%`);
const testRigBad = measureRig({ ...baseInput, joints: perturbedJoints });
check('Test Rig on the perturbed rig: still measured, still >= 70 (it does NOT measure joint placement — see the note above)',
  Number.isFinite(testRigBad.score) && testRigBad.score >= 70,
  `baseline=${testRig64.score} perturbed=${testRigBad.score}`);
// Fix loop on the perturbed rig.
const fixA = fixRigWithMocap(
  { ...baseInput, joints: perturbedJoints },
  synthClip,
  { scoreSimilarity: (joints) => scoreVideoSimilarity(synthClip, joints, map64.map) },
);
const lastA = fixA.iterations[fixA.iterations.length - 1];
check('fix loop: Test Rig stays >= 70 after the fix (guard, not the driver)',
  lastA.testRig.score >= 70,
  `before=${testRigBad.score} after=${lastA.testRig.score} (iterations=${fixA.iterations.length})`);
check('fix loop: similarity mean error decreases after the fix (the 0-100 score stays 0 while the mean is above 12%, so the mean is the signal)',
  lastA.similarity && lastA.similarity.meanErr < simBad.meanErr,
  `before mean=${(simBad.meanErr * 100).toFixed(2)}% after mean=${(lastA.similarity.meanErr * 100).toFixed(2)}% (score ${simBad.score} -> ${lastA.similarity.score})`);
check('fix loop: priority bones include the arms (the clip moves them most)',
  fixA.iterations[0].autoGen.priorityBones.some((b) => /Arm/i.test(b)),
  `priority=${fixA.iterations[0].autoGen.priorityBones.join(', ')}`);
const fixAJson = {
  before: { testRig: testRigBad.score, similarity: simBad.score, meanErr: simBad.meanErr },
  after: { testRig: lastA.testRig.score, similarity: lastA.similarity ? lastA.similarity.score : null, meanErr: lastA.similarity ? lastA.similarity.meanErr : null },
  iterations: fixA.iterations.length, bothPass: fixA.bothPass,
};

// ================= (B) Real staff video =================
console.log('\n=== (B) real staff video ===');
let realJson = { skipped: true, reason: 'staff_landmarks.json not found' };
if (fs.existsSync(STAFF)) {
  const staff = JSON.parse(fs.readFileSync(STAFF, 'utf8'));
  console.log(`Staff landmarks: ${staff.frames} frames at ${staff.fps} fps, model ${staff.model}, mean visibility ${staff.visibility.flat().reduce((a, b) => a + b, 0) / (staff.frames * 33)}`);
  // Convert to clip frames: world landmarks are MediaPipe space (y-down)
  // -> character space; image landmarks stay in image space.
  const names = staff.landmark_names;
  const realFrames = [];
  for (let i = 0; i < staff.frames; i++) {
    if (!staff.detected[i]) continue;
    const worldRaw = staff.world[i].map((p, j) => ({ x: p[0], y: p[1], z: p[2], visibility: staff.visibility[i][j] }));
    const world = mediapipeToCharacterSpace(worldRaw);
    const image = staff.normalized[i].map((p, j) => ({ x: p[0], y: p[1], z: p[2], visibility: staff.visibility[i][j] }));
    realFrames.push({ time: staff.times[i], world, image });
  }
  const staffClip = landmarksToClip(realFrames, { id: 'mocap-video-staff', name: 'Staff (real video)', fps: 24, source: 'video' });
  check('real staff clip built: 240 frames, 22 tracks, mean confidence ~0.96',
    staffClip.frames === 240 && staffClip.tracks.length === 22 && staffClip.meanConfidence > 0.9,
    `frames=${staffClip.frames} meanConf=${staffClip.meanConfidence.toFixed(3)} lowFrames=${staffClip.lowConfidenceFrames.length}`);
  // Similarity on both nv2 rigs (Standard 64 on NeckFix; 21-bone Rigged).
  const simStaff64 = scoreVideoSimilarity(staffClip, rig64.joints, map64.map);
  check('real staff similarity on NeckFix + Standard 64 is measured (finite score)',
    simStaff64 && Number.isFinite(simStaff64.score) && Number.isFinite(simStaff64.meanErr),
    simStaff64 ? `score=${simStaff64.score} status=${simStaff64.status} mean=${(simStaff64.meanErr * 100).toFixed(2)}% p95=${(simStaff64.p95 * 100).toFixed(2)}% worstJoint=${simStaff64.worstJoint.role} worstFrame t=${simStaff64.worstFrame.time.toFixed(2)}s` : 'null');
  const rigged = loadFile(path.join(NV2, 'nhanvat2_Rigged.glb'));
  const skin2 = rigged.gltf.json.skins[0];
  const jointNames2 = skin2.joints.map((ji) => rigged.gltf.json.nodes[ji].name);
  const jointPos2 = {};
  for (const ji of skin2.joints) { const w = rigged.worlds[ji]; jointPos2[rigged.gltf.json.nodes[ji].name] = [w[12], w[13], w[14]]; }
  const joints2 = jointNames2.map((name) => {
    const node = rigged.gltf.json.nodes.find((nd) => nd.name === name);
    const parentNode = rigged.gltf.json.nodes.find((nd) => (nd.children || []).includes(rigged.gltf.json.nodes.indexOf(node)));
    return { name, parent: parentNode ? parentNode.name : null, position: jointPos2[name] };
  });
  const map2 = autoMap(jointNames2);
  const simStaff2 = scoreVideoSimilarity(staffClip, joints2, map2.map);
  check('real staff similarity on Rigged (21-bone) is measured (finite score)',
    simStaff2 && Number.isFinite(simStaff2.score) && Number.isFinite(simStaff2.meanErr),
    simStaff2 ? `score=${simStaff2.score} status=${simStaff2.status} mean=${(simStaff2.meanErr * 100).toFixed(2)}% p95=${(simStaff2.p95 * 100).toFixed(2)}% worstJoint=${simStaff2.worstJoint.role}` : 'null');
  // Fix loop on the NeckFix + Standard 64 rig with the real clip.
  const fixB = fixRigWithMocap(
    baseInput,
    staffClip,
    { scoreSimilarity: (joints) => scoreVideoSimilarity(staffClip, joints, map64.map) },
  );
  const lastB = fixB.iterations[fixB.iterations.length - 1];
  console.log(`Real fix loop: Test Rig ${testRig64.score} -> ${lastB.testRig.score}, similarity ${simStaff64.score} -> ${lastB.similarity ? lastB.similarity.score : 'null'} (${fixB.iterations.length} iteration(s), bothPass=${fixB.bothPass})`);
  check('real fix loop: Test Rig does not regress',
    lastB.testRig.score >= testRig64.score,
    `before=${testRig64.score} after=${lastB.testRig.score}`);
  realJson = {
    skipped: false,
    frames: staffClip.frames,
    meanConfidence: staffClip.meanConfidence,
    lowConfidenceFrames: staffClip.lowConfidenceFrames.length,
    similarity64: simStaff64,
    similarityRigged: simStaff2,
    fix: {
      before: { testRig: testRig64.score, similarity: simStaff64.score },
      after: { testRig: lastB.testRig.score, similarity: lastB.similarity ? lastB.similarity.score : null },
      iterations: fixB.iterations.length, bothPass: fixB.bothPass,
    },
  };
} else {
  console.log('SKIP (B): staff_landmarks.json not found at ' + STAFF);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  baselineTestRig64: { score: testRig64.score, poses: testRig64.poses },
  synthetic: fixAJson,
  real: realJson,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
