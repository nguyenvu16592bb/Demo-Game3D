// test-mocap-expanded.js — expanded mocap phases M1–M5 (grows per phase).
// M1 (this file, first section): BVH import (parse + fuzzy name matching),
// batch import of several files, and the imported-clip library
// (rename / delete / duplicate / search). M2–M4 sections are added by their
// phases; M6 has its own file (test-mocap-video.js).
// Run: node test/test-mocap-expanded.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-mocap-expanded.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { generateRetarget, mergeRetargetResults, batchRetargetSummary } from '../js/retarget.js';
import { measureClipPeak, weightForFromSkin, weightForFromSegments } from '../js/rig-autogen.js';
import { autoMap } from '../js/mapping.js';
import { importMocap, renameMocapClip, deleteMocapClip, duplicateMocapClip, searchMocapClips } from '../js/mocap-import.js';
import { parseBVH, fuzzyBoneToRole, bvhBoneToRole } from '../js/mocap-bvh.js';
import { eulerToQuatXYZ, eulerToQuatOrdered, quatToEulerXYZ, quatMultiply } from '../js/clip-tracks.js';
import { trimClip, mirrorClip, reverseClip, setClipLoop, setClipSpeed, setRootMotion, blendClips, zeroHipsBob, sampleTrackAt, sampleClipAt } from '../js/clip-edit.js';
import { landmarksToRoleRotations, landmarksToClip, smoothValues, frameConfidence, mediapipeToCharacterSpace, LANDMARK_NAMES, TASKS_VISION_VERSION, POSE_MODEL_URL, LOW_CONFIDENCE_THRESHOLD } from '../js/mediapipe-map.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-mocap-expanded.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;

// ---------- helpers for the independent ZXY check ----------
// Apply a quaternion [x,y,z,w] to a vector (plain math, no THREE).
function applyQuat(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
function rotMat(axis, deg) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  if (axis === 'x') return [[1, 0, 0], [0, c, -s], [0, s, c]];
  if (axis === 'y') return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}
function matVec(m, v) {
  return [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
}
function matMul(a, b) {
  const o = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    for (let k = 0; k < 3; k++) o[r][c] += a[r][k] * b[k][c];
  }
  return o;
}

// ================= M1: BVH import =================
console.log('\n=== M1: BVH ===');
// 1a. eulerToQuatOrdered: ZXY must equal the Rz*Rx*Ry matrix (independent check).
{
  const angles = { x: 30, y: 40, z: 50 };
  const q = eulerToQuatOrdered(angles, ['z', 'x', 'y']);
  const m = matMul(matMul(rotMat('z', 50), rotMat('x', 30)), rotMat('y', 40));
  let ok = true;
  for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.3, -0.7, 0.5]]) {
    const a = applyQuat(q, v), b = matVec(m, v);
    if (Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9 || Math.abs(a[2] - b[2]) > 1e-9) ok = false;
  }
  check('eulerToQuatOrdered ZXY equals Rz*Rx*Ry matrix', ok);
  const qXYZ = eulerToQuatOrdered(angles, ['x', 'y', 'z']);
  const qRef = eulerToQuatXYZ([30, 40, 50]);
  check("eulerToQuatOrdered ['x','y','z'] equals eulerToQuatXYZ",
    near(qXYZ[0], qRef[0], 1e-9) && near(qXYZ[1], qRef[1], 1e-9) && near(qXYZ[2], qRef[2], 1e-9) && near(qXYZ[3], qRef[3], 1e-9));
  let threw = false;
  try { eulerToQuatOrdered(angles, ['z', 'w', 'y']); } catch { threw = true; }
  check('eulerToQuatOrdered throws on a bad axis', threw);
}

// 1b. Synthetic BVH (Hips root + Spine + Head + 2 legs, 3 frames).
const BVH_TEXT = `HIERARCHY
ROOT Hips
{
  OFFSET 0.0 0.95 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0.0 0.10 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Head
    {
      OFFSET 0.0 0.25 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      End Site
      {
        OFFSET 0.0 0.10 0.0
      }
    }
  }
  JOINT LeftUpLeg
  {
    OFFSET 0.08 0.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0 -0.40 0.0
    }
  }
  JOINT RightUpLeg
  {
    OFFSET -0.08 0.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0 -0.40 0.0
    }
  }
}
MOTION
Frames: 3
Frame Time: 0.033333
0.0 0.95 0.0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
0.0 0.97 0.0 0 10 0 5 0 0 0 0 0 10 0 0 20 0 0
0.0 0.95 0.0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
`;
const bvh = parseBVH(BVH_TEXT, 'walk.bvh');
check('BVH parse: 1 animation, 3 frames, duration 0.0667s',
  bvh.parsed.animations.length === 1 && near(bvh.parsed.animations[0].duration, 0.066666, 0.0001),
  `duration ${bvh.parsed.animations[0].duration}`);
check('BVH parse: 5 source bones (End Sites excluded), in hierarchy order',
  JSON.stringify(bvh.parsed.sourceBones) === JSON.stringify(['Hips', 'Spine', 'Head', 'LeftUpLeg', 'RightUpLeg']),
  bvh.parsed.sourceBones.join(','));
check('BVH parse: 6 tracks (5 quaternion + root position)',
  bvh.parsed.animations[0].tracks.length === 6,
  bvh.parsed.animations[0].tracks.map((t) => t.name).join(', '));
check('BVH parse: rest pose — root = first-frame position, Spine = OFFSET',
  JSON.stringify(bvh.parsed.restPose.Hips.position) === JSON.stringify([0, 0.95, 0])
  && JSON.stringify(bvh.parsed.restPose.Spine.position) === JSON.stringify([0, 0.1, 0]),
  `Hips ${JSON.stringify(bvh.parsed.restPose.Hips.position)} Spine ${JSON.stringify(bvh.parsed.restPose.Spine.position)}`);
check('BVH parse: no fuzzy matches for standard names', bvh.fuzzy.length === 0);

// 1c. BVH -> clip (fuzzy role lookup) on the real 21-bone target mapping.
const rigged = parseGLB(path.join(NV2, 'nhanvat2_Rigged.glb'));
const riggedBones = rigged.json.skins[0].joints.map((ji) => rigged.json.nodes[ji].name);
const riggedMapping = autoMap(riggedBones);
const bvhRes = importMocap(bvh.parsed, { targetMapping: riggedMapping.map, boneToRole: bvhBoneToRole });
const bvhClip = bvhRes.clips[0];
check('BVH import: 1 clip, mappable, id from file name',
  bvhRes.imported === 1 && bvhClip.id === 'mocap-walk-walk',
  `id=${bvhClip.id}`);
check('BVH import: fps 30, 3 frames, 16 tracks (7 keys x 3 minus missing + hips bob)',
  bvhClip.fps === 30 && bvhClip.frames === 3 && bvhClip.tracks.length === 16,
  `fps ${bvhClip.fps} tracks ${bvhClip.tracks.length}`);
function trackAt(clip, bone, axis, time) {
  const tr = clip.tracks.find((t) => t.bone === bone && t.axis === axis);
  if (!tr) return null;
  const i = tr.times.findIndex((t) => Math.abs(t - time) < 1e-6);
  return i < 0 ? null : tr.values[i];
}
check('BVH import: frame 2 rotations are right (Hips X 10, Spine Z 5, legL Z 10, legR Z 20)',
  near(trackAt(bvhClip, 'hips', 'x', 0.0333), 10) && near(trackAt(bvhClip, 'spine', 'z', 0.0333), 5)
  && near(trackAt(bvhClip, 'legL', 'z', 0.0333), 10) && near(trackAt(bvhClip, 'legR', 'z', 0.0333), 20),
  `hips.x=${trackAt(bvhClip, 'hips', 'x', 0.0333)} spine.z=${trackAt(bvhClip, 'spine', 'z', 0.0333)}`);
const bvhBob = bvhClip.tracks.find((t) => t.bone === 'hips' && t.unit === 'm');
check('BVH import: hips bob is relative to the first frame [0, 0.02, 0], root motion detected',
  bvhBob && near(bvhBob.values[1], 0.02, 0.001) && bvhClip.rootMotion === true
  && near(bvhClip.rootMotionDisp.y, 0.02, 0.001),
  bvhBob ? JSON.stringify(bvhBob.values) : 'missing');
check('BVH import: mapped roles are hips/spine/head/thighL/thighR',
  JSON.stringify([...bvhClip.mappedRoles].sort()) === JSON.stringify(['head', 'hips', 'spine', 'thighL', 'thighR']),
  bvhClip.mappedRoles.join(','));

// 1d. Fuzzy name matching.
check('fuzzyBoneToRole: exact names stay exact',
  fuzzyBoneToRole('Hips').role === 'hips' && fuzzyBoneToRole('Hips').via === 'exact'
  && fuzzyBoneToRole('LeftArm').role === 'upperArmL');
check('fuzzyBoneToRole: l_hip / Left_Hip -> thighL (fuzzy, hip synonym)',
  fuzzyBoneToRole('l_hip').role === 'thighL' && fuzzyBoneToRole('l_hip').via === 'fuzzy'
  && fuzzyBoneToRole('Left_Hip').role === 'thighL');
check('fuzzyBoneToRole: l/r prefix expansion (lupleg -> thighL, RArm -> upperArmR)',
  fuzzyBoneToRole('lupleg').role === 'thighL' && fuzzyBoneToRole('RArm').role === 'upperArmR'
  && fuzzyBoneToRole('rleg').role === 'calfR');
check('fuzzyBoneToRole: finger/end bones stay unmapped',
  fuzzyBoneToRole('HeadTop_End').role === null && fuzzyBoneToRole('LeftHandIndex1').role === null);
const BVH_FUZZY = `HIERARCHY
ROOT Hips
{
  OFFSET 0.0 0.95 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT l_hip
  {
    OFFSET 0.08 0.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0 -0.40 0.0
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.05
0.0 0.95 0.0 0 0 0 0 0 0
0.0 0.95 0.0 0 0 0 15 0 0
`;
const fuzzyBvh = parseBVH(BVH_FUZZY, 'fuzzy.bvh');
check('BVH fuzzy: l_hip reported as a fuzzy match to thighL',
  fuzzyBvh.fuzzy.length === 1 && fuzzyBvh.fuzzy[0].bone === 'l_hip' && fuzzyBvh.fuzzy[0].role === 'thighL',
  JSON.stringify(fuzzyBvh.fuzzy));
const fuzzyRes = importMocap(fuzzyBvh.parsed, { targetMapping: riggedMapping.map, boneToRole: bvhBoneToRole });
check('BVH fuzzy: the clip maps the fuzzy bone (thighL in mappedRoles, legL track exists)',
  fuzzyRes.clips[0].mappedRoles.includes('thighL')
  && fuzzyRes.clips[0].tracks.some((t) => t.bone === 'legL'),
  fuzzyRes.clips[0].mappedRoles.join(','));
const fuzzyExact = importMocap(fuzzyBvh.parsed, { targetMapping: riggedMapping.map });
check('BVH fuzzy: with EXACT matching only, l_hip does not map (proves the fuzzy path is what maps it)',
  !fuzzyExact.clips[0].mappedRoles.includes('thighL'));

// 1e. BVH errors are honest, not silent.
function throwsBVH(text, name, re) {
  try { parseBVH(text, name); return false; }
  catch (e) { return re.test(e.message); }
}
check('BVH error: empty file throws', throwsBVH('', 'x.bvh', /empty/));
check('BVH error: missing MOTION throws', throwsBVH('HIERARCHY\nROOT Hips\n{\n OFFSET 0 0 0\n CHANNELS 0\n}\n', 'x.bvh', /MOTION/));
check('BVH error: short motion data throws with counts',
  throwsBVH(BVH_TEXT.replace('Frames: 3', 'Frames: 5'), 'x.bvh', /short/));
check('BVH error: bad Frame Time throws',
  throwsBVH(BVH_TEXT.replace('Frame Time: 0.033333', 'Frame Time: 0'), 'x.bvh', /Frame Time/));

// ================= M1: library (rename / delete / duplicate / search) =================
console.log('\n=== M1: library ===');
const libClips = [
  { id: 'mocap-a-idle', name: 'Idle', sourceFile: 'a.fbx', duration: 2 },
  { id: 'mocap-a-run', name: 'Run', sourceFile: 'a.fbx', duration: 1 },
  { id: 'mocap-b-attack', name: 'Attack', sourceFile: 'b.glb', duration: 3 },
];
const renamed = renameMocapClip(libClips, 'mocap-a-run', '  Run Fast  ');
check('library rename: trims the name and renames only that clip',
  renamed.ok === true && renamed.clips.find((c) => c.id === 'mocap-a-run').name === 'Run Fast'
  && renamed.clips.find((c) => c.id === 'mocap-a-idle').name === 'Idle'
  && libClips.find((c) => c.id === 'mocap-a-run').name === 'Run',
  `renamed to "${renamed.clips.find((c) => c.id === 'mocap-a-run').name}" (original untouched)`);
check('library rename: empty name is refused',
  renameMocapClip(libClips, 'mocap-a-run', '   ').ok === false);
check('library rename: unknown id is refused',
  renameMocapClip(libClips, 'nope', 'X').ok === false);
const deleted = deleteMocapClip(libClips, 'mocap-a-run');
check('library delete: removes only that clip',
  deleted.ok === true && deleted.clips.length === 2 && deleted.clips.every((c) => c.id !== 'mocap-a-run'));
check('library delete: unknown id is refused',
  deleteMocapClip(libClips, 'nope').ok === false);
const dup = duplicateMocapClip(libClips, 'mocap-a-idle', { nameSuffix: ' (bản sao)' });
check('library duplicate: new id, suffixed name, original kept',
  dup.ok === true && dup.clips.length === 4 && dup.clip.id === 'mocap-a-idle-copy'
  && dup.clip.name === 'Idle (bản sao)' && dup.clips.filter((c) => c.id === 'mocap-a-idle').length === 1,
  `copy id=${dup.clip.id}`);
const dup2 = duplicateMocapClip(dup.clips, 'mocap-a-idle', { nameSuffix: ' (bản sao)' });
check('library duplicate twice: second copy gets a numbered id',
  dup2.ok === true && dup2.clip.id === 'mocap-a-idle-copy-2', `copy id=${dup2.clip.id}`);
check('library duplicate: unknown id is refused',
  duplicateMocapClip(libClips, 'nope').ok === false);
check('library search: by name, case-insensitive',
  searchMocapClips(libClips, 'run').length === 1 && searchMocapClips(libClips, 'RUN')[0].id === 'mocap-a-run');
check('library search: by source file',
  searchMocapClips(libClips, 'b.glb').length === 1 && searchMocapClips(libClips, 'b.glb')[0].id === 'mocap-b-attack');
check('library search: empty query returns all',
  searchMocapClips(libClips, '').length === 3 && searchMocapClips(libClips, '  ').length === 3);
check('library search: no match returns empty',
  searchMocapClips(libClips, 'zzz').length === 0);

// ================= M1: batch import =================
console.log('\n=== M1: batch ===');
{
  // Two files: a synthetic FBX-style parse (2 animations) + the BVH above.
  // They share one existingIds set, so ids must not collide across files.
  const fbxParsed = {
    fileName: 'XBot-Mixamo.fbx',
    restPose: { Hips: { quaternion: [0, 0, 0, 1], position: [0, 0.48, 0] } },
    sourceBones: ['Hips', 'Spine', 'LeftArm'],
    animations: [
      { name: 'Idle', duration: 1, tracks: [{ name: 'Hips.quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] }] },
      { name: 'Walk', duration: 1, tracks: [{ name: 'Hips.quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] }] },
    ],
  };
  const r1 = importMocap(fbxParsed, { targetMapping: riggedMapping.map });
  const r2 = importMocap(bvh.parsed, { targetMapping: riggedMapping.map, boneToRole: bvhBoneToRole, existingIds: r1.clips.map((c) => c.id) });
  const all = [...r1.clips, ...r2.clips];
  check('batch: 2 files -> 3 clips, all ids unique',
    all.length === 3 && new Set(all.map((c) => c.id)).size === 3,
    all.map((c) => c.id).join(', '));
  const r3 = importMocap(fbxParsed, { targetMapping: riggedMapping.map, existingIds: all.map((c) => c.id) });
  check('batch: re-importing the same file dedupes ids (no overwrite)',
    r3.clips[0].id === 'mocap-xbot-mixamo-idle-2' && r3.clips[1].id === 'mocap-xbot-mixamo-walk-2',
    `${r3.clips[0].id}, ${r3.clips[1].id}`);
}

// ================= M2: clip editing =================
console.log('\n=== M2: edit ===');
const clipA = {
  id: 'mocap-test-a', name: 'A', sourceFile: 'a.fbx', duration: 2, fps: 30, frames: 61,
  tracks: [
    { bone: 'hips', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 10, 30] },
    { bone: 'hips', axis: 'y', unit: 'm', times: [0, 1, 2], values: [0, 0.1, 0] },
    { bone: 'armL', axis: 'z', unit: 'deg', times: [0, 1, 2], values: [0, 45, 0] },
    { bone: 'armR', axis: 'z', unit: 'deg', times: [0, 1, 2], values: [0, -30, 0] },
    { bone: 'legL', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 20, 0] },
  ],
  mappedRoles: ['hips', 'upperArmL', 'upperArmR', 'thighL'],
  unmappedRoles: [], sourceJointCount: 5, rootMotion: true,
  rootMotionDisp: { x: 0, y: 0.1, z: 0 }, mappable: true,
  targetBones: { hips: 'Hips', spine: null, armL: 'LeftArm', armR: 'RightArm', legL: 'LeftUpLeg', legR: 'RightUpLeg', head: null },
  warnings: [],
};
const clipB = {
  id: 'mocap-test-b', name: 'B', sourceFile: 'b.fbx', duration: 1, fps: 30, frames: 31,
  tracks: [
    { bone: 'hips', axis: 'x', unit: 'deg', times: [0, 0.5, 1], values: [0, 0, 0] },
    { bone: 'armL', axis: 'z', unit: 'deg', times: [0, 0.5, 1], values: [0, 90, 0] },
  ],
  mappedRoles: ['hips', 'upperArmL'], unmappedRoles: [], sourceJointCount: 2,
  rootMotion: false, rootMotionDisp: null, mappable: true, targetBones: {}, warnings: [],
};
function trackOf(clip, bone, axis) {
  return clip.tracks.find((t) => t.bone === bone && t.axis === axis);
}
check('sampleTrackAt: linear interpolation + clamp',
  near(sampleTrackAt(trackOf(clipA, 'hips', 'x'), 0.5), 5)
  && near(sampleTrackAt(trackOf(clipA, 'hips', 'x'), 2.5), 30)
  && near(sampleTrackAt(trackOf(clipA, 'hips', 'x'), -1), 0));
check('sampleClipAt: samples every track at once',
  (() => {
    const m = sampleClipAt(clipA, 1);
    return near(m.get('armL|z|deg'), 45) && near(m.get('hips|y|m'), 0.1);
  })());
const trimmed = trimClip(clipA, 0.5, 1.5);
check('trim: duration 1s, boundary keyframes interpolated, frames recomputed',
  trimmed.ok === true && near(trimmed.clip.duration, 1)
  && JSON.stringify(trackOf(trimmed.clip, 'hips', 'x').times) === JSON.stringify([0, 0.5, 1])
  && near(trackOf(trimmed.clip, 'hips', 'x').values[0], 5)
  && near(trackOf(trimmed.clip, 'hips', 'x').values[1], 10)
  && near(trackOf(trimmed.clip, 'hips', 'x').values[2], 20)
  && near(trackOf(trimmed.clip, 'hips', 'y').values[1], 0.1)
  && trimmed.clip.frames === 31,
  `hips.x values=${JSON.stringify(trackOf(trimmed.clip, 'hips', 'x').values)} frames=${trimmed.clip.frames}`);
check('trim: invalid ranges refused (in>=out, in<0, out>duration)',
  trimClip(clipA, 1.5, 0.5).reason === 'trim-invalid'
  && trimClip(clipA, -1, 1).reason === 'trim-invalid'
  && trimClip(clipA, 0, 2.5).reason === 'trim-invalid'
  && trimClip(clipA, 1, 1).reason === 'trim-invalid');
const mirrored = mirrorClip(clipA);
check('mirror: armL/armR swap with z negated, legL->legR, hips x and bob unchanged',
  mirrored.ok === true
  && trackOf(mirrored.clip, 'armR', 'z') && near(trackOf(mirrored.clip, 'armR', 'z').values[1], -45)
  && trackOf(mirrored.clip, 'armL', 'z') && near(trackOf(mirrored.clip, 'armL', 'z').values[1], 30)
  && trackOf(mirrored.clip, 'legR', 'x') && near(trackOf(mirrored.clip, 'legR', 'x').values[1], 20)
  && !trackOf(mirrored.clip, 'legL', 'x')
  && near(trackOf(mirrored.clip, 'hips', 'x').values[1], 10)
  && near(trackOf(mirrored.clip, 'hips', 'y').values[1], 0.1),
  `armR.z=${JSON.stringify(trackOf(mirrored.clip, 'armR', 'z').values)}`);
const reversed = reverseClip(clipA);
check('reverse: values run backwards, times stay ascending',
  reversed.ok === true
  && JSON.stringify(trackOf(reversed.clip, 'hips', 'x').values) === JSON.stringify([30, 10, 0])
  && JSON.stringify(trackOf(reversed.clip, 'hips', 'x').times) === JSON.stringify([0, 1, 2]));
check('reverse twice returns the original values',
  JSON.stringify(trackOf(reverseClip(reversed.clip).clip, 'hips', 'x').values) === JSON.stringify([0, 10, 30]));
check('setClipLoop / setClipSpeed: stored on the record; speed outside 0.25–2 refused',
  setClipLoop(clipA, false).clip.loop === false && setClipLoop(clipA, true).clip.loop === true
  && setClipSpeed(clipA, 1.5).clip.speed === 1.5
  && setClipSpeed(clipA, 0.1).reason === 'speed-range'
  && setClipSpeed(clipA, 2.5).reason === 'speed-range');
const rmOff = setRootMotion(clipA, false);
check('root motion off: hips bob zeroed, original kept, other tracks untouched',
  rmOff.ok === true && rmOff.clip.rootMotionEnabled === false
  && JSON.stringify(trackOf(rmOff.clip, 'hips', 'y').values) === JSON.stringify([0, 0, 0])
  && JSON.stringify(rmOff.clip.rootMotionOriginal) === JSON.stringify([0, 0.1, 0])
  && near(trackOf(rmOff.clip, 'armL', 'z').values[1], 45));
const rmOn = setRootMotion(rmOff.clip, true);
check('root motion on: restores the exact original bob values',
  rmOn.ok === true && rmOn.clip.rootMotionEnabled === true
  && JSON.stringify(trackOf(rmOn.clip, 'hips', 'y').values) === JSON.stringify([0, 0.1, 0])
  && rmOn.clip.rootMotionOriginal === undefined);
check('root motion off on a clip without a bob track still works',
  setRootMotion(clipB, false).clip.rootMotionEnabled === false);
check('M6 Foot Lock (zeroHipsBob): bob zeroed for playback, original untouched, no bookkeeping',
  (() => {
    const locked = zeroHipsBob(clipA);
    return JSON.stringify(trackOf(locked, 'hips', 'y').values) === JSON.stringify([0, 0, 0])
      && JSON.stringify(trackOf(clipA, 'hips', 'y').values) === JSON.stringify([0, 0.1, 0])
      && locked.rootMotionOriginal === undefined
      && near(trackOf(locked, 'armL', 'z').values[1], 45);
  })());
const blended = blendClips(clipA, clipB, 0.5, { id: 'mocap-test-a-b', name: 'A + B' });
check('blend: duration = durA + durB - crossfade (2.5s), name/id kept',
  blended.ok === true && near(blended.clip.duration, 2.5)
  && blended.clip.id === 'mocap-test-a-b' && blended.clip.name === 'A + B',
  `duration=${blended.clip.duration}`);
check('blend: poses are A before the join, B after, interpolated across the transition',
  (() => {
    const m0 = sampleClipAt(blended.clip, 0);
    const mJoin = sampleClipAt(blended.clip, 1.5); // join: A(1.5) -> armL.z 22.5
    const mMid = sampleClipAt(blended.clip, 2.0); // end of transition: B(0.5) -> 90
    const mEnd = sampleClipAt(blended.clip, 2.5); // B(1) -> 0
    return near(m0.get('armL|z|deg'), 0) && near(mJoin.get('armL|z|deg'), 22.5)
      && near(mMid.get('armL|z|deg'), 90) && near(mEnd.get('armL|z|deg'), 0);
  })(),
  `armL.z @0=${sampleClipAt(blended.clip, 0).get('armL|z|deg')} @1.5=${sampleClipAt(blended.clip, 1.5).get('armL|z|deg')} @2=${sampleClipAt(blended.clip, 2).get('armL|z|deg')} @2.5=${sampleClipAt(blended.clip, 2.5).get('armL|z|deg')}`);
check('blend: mapped roles are the union, mappable, source file is "blend"',
  blended.clip.mappable === true && blended.clip.sourceFile === 'blend'
  && blended.clip.mappedRoles.includes('thighL') && blended.clip.mappedRoles.includes('upperArmL'));
check('blend: invalid crossfade refused (0, >= shorter clip)',
  blendClips(clipA, clipB, 0).reason === 'blend-invalid'
  && blendClips(clipA, clipB, 1).reason === 'blend-invalid'
  && blendClips(clipA, clipB, 2).reason === 'blend-invalid');
check('edits never mutate the original clip',
  JSON.stringify(trackOf(clipA, 'hips', 'x').values) === JSON.stringify([0, 10, 30])
  && JSON.stringify(trackOf(clipA, 'hips', 'y').values) === JSON.stringify([0, 0.1, 0])
  && clipA.duration === 2 && clipA.rootMotionEnabled === undefined);

// ================= M3: MediaPipe Pose -> clip =================
console.log('\n=== M3: mediapipe ===');
// Synthetic 33-landmark frames (standing T-pose, meters, person facing the camera).
function makeLandmarks(overrides = {}, visibility = 0.95) {
  const base = {
    nose: [0, 1.62, 0.08], left_eye_inner: [0.03, 1.64, 0.05], left_eye: [0.05, 1.64, 0.05],
    left_eye_outer: [0.07, 1.64, 0.04], right_eye_inner: [-0.03, 1.64, 0.05], right_eye: [-0.05, 1.64, 0.05],
    right_eye_outer: [-0.07, 1.64, 0.04], left_ear: [0.08, 1.62, 0], right_ear: [-0.08, 1.62, 0],
    mouth_left: [0.03, 1.58, 0.05], mouth_right: [-0.03, 1.58, 0.05],
    left_shoulder: [0.2, 1.45, 0], right_shoulder: [-0.2, 1.45, 0],
    left_elbow: [0.5, 1.45, 0], right_elbow: [-0.5, 1.45, 0],
    left_wrist: [0.8, 1.45, 0], right_wrist: [-0.8, 1.45, 0],
    left_pinky: [0.83, 1.45, 0], right_pinky: [-0.83, 1.45, 0],
    left_index: [0.82, 1.44, 0.02], right_index: [-0.82, 1.44, 0.02],
    left_thumb: [0.78, 1.47, 0.02], right_thumb: [-0.78, 1.47, 0.02],
    left_hip: [0.1, 0.95, 0], right_hip: [-0.1, 0.95, 0],
    left_knee: [0.1, 0.5, 0], right_knee: [-0.1, 0.5, 0],
    left_ankle: [0.1, 0.1, 0], right_ankle: [-0.1, 0.1, 0],
    left_heel: [0.1, 0.08, -0.04], right_heel: [-0.1, 0.08, -0.04],
    left_foot_index: [0.1, 0.05, 0.08], right_foot_index: [-0.1, 0.05, 0.08],
  };
  Object.assign(base, overrides);
  return LANDMARK_NAMES.map((n) => {
    const p = base[n];
    return { x: p[0], y: p[1], z: p[2], visibility };
  });
}
const tpose = landmarksToRoleRotations(makeLandmarks());
check('M3 T-pose: all 7 rotations are ~0 (rest = T-pose)',
  Object.values(tpose.rotations).every((e) => e.every((v) => Math.abs(v) < 1)),
  JSON.stringify(tpose.rotations));
check('M3 T-pose: mean confidence is the landmark visibility',
  near(tpose.confidence, 0.95, 0.01));
const raise = landmarksToRoleRotations(makeLandmarks({ left_elbow: [0.2, 1.75, 0] }));
check('M3 arm raised straight up: armL z ~ +90, other arm ~0',
  near(raise.rotations.armL[2], 90, 1) && near(raise.rotations.armR[2], 0, 1),
  `armL.z=${raise.rotations.armL[2].toFixed(1)}`);
const down = landmarksToRoleRotations(makeLandmarks({ left_elbow: [0.2, 1.15, 0] }));
check('M3 arm hanging down: armL z ~ -90',
  near(down.rotations.armL[2], -90, 1), `armL.z=${down.rotations.armL[2].toFixed(1)}`);
const bend = landmarksToRoleRotations(makeLandmarks({
  left_shoulder: [0.2, 1.35, 0.25], right_shoulder: [-0.2, 1.35, 0.25],
}));
check('M3 torso bent forward ~32 deg: spine x ~ +32',
  near(bend.rotations.spine[0], 32, 1.5), `spine.x=${bend.rotations.spine[0].toFixed(1)}`);
const tilt = landmarksToRoleRotations(makeLandmarks({
  left_ear: [0.08, 1.58, 0], right_ear: [-0.08, 1.66, 0],
}));
check('M3 head tilted sideways: head z is non-zero, spine stays ~0',
  Math.abs(tilt.rotations.head[2]) > 10 && Math.abs(tilt.rotations.spine[0]) < 1,
  `head.z=${tilt.rotations.head[2].toFixed(1)}`);
check('M3 frameConfidence: missing visibility counts as 1',
  near(frameConfidence([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, visibility: 0.5 }]), 0.75));
check('M3 landmarksToRoleRotations throws on fewer than 33 landmarks',
  (() => { try { landmarksToRoleRotations(makeLandmarks().slice(0, 20)); return false; } catch (e) { return /33/.test(e.message); } })());
check('M3 smoothValues: 3-frame average reduces jitter (max deviation 10 -> < 4)',
  (() => {
    const noisy = [5, 15, 5, -5, 5];
    const sm = smoothValues(noisy);
    const maxDev = (a) => Math.max(...a.map((v) => Math.abs(v - 5)));
    return maxDev(noisy) === 10 && maxDev(sm) < 4;
  })());
check('M3 smoothValues: constant input stays constant, short input untouched',
  JSON.stringify(smoothValues([7, 7, 7, 7])) === JSON.stringify([7, 7, 7, 7])
  && JSON.stringify(smoothValues([1, 2])) === JSON.stringify([1, 2]));
// A 5-frame arm-raise sequence -> a clip record (fps 15).
const mpFrames = [];
for (let i = 0; i < 5; i++) {
  const a = i / 4; // 0 -> 1
  mpFrames.push({
    time: i / 15,
    world: makeLandmarks({
      left_elbow: [0.5 - 0.3 * a, 1.45 + 0.3 * a, 0],
    }, i === 2 ? 0.2 : 0.95), // frame 2 is low-confidence
    image: makeLandmarks().map((lm) => ({ ...lm, x: (lm.x + 1) / 2, y: (lm.y + 1) / 2 })),
  });
}
const mpClip = landmarksToClip(mpFrames, { id: 'mocap-camera-test', name: 'Camera test', fps: 15, source: 'camera' });
check('M3 landmarksToClip: 22 tracks (7 keys x 3 + hips bob), duration 4/15s, fps 15',
  mpClip.tracks.length === 22 && near(mpClip.duration, 4 / 15, 0.001) && mpClip.fps === 15 && mpClip.frames === 5,
  `tracks=${mpClip.tracks.length} duration=${mpClip.duration.toFixed(4)}`);
check('M3 landmarksToClip: armL z goes 0 -> ~+90 (smoothed, monotonic)',
  (() => {
    const tr = mpClip.tracks.find((t) => t.bone === 'armL' && t.axis === 'z');
    return tr.values[0] > -1 && tr.values[0] < 10 && tr.values[4] > 75
      && tr.values.every((v, i) => i === 0 || v >= tr.values[i - 1] - 0.01);
  })(),
  `armL.z=${JSON.stringify(mpClip.tracks.find((t) => t.bone === 'armL' && t.axis === 'z').values.map((v) => v.toFixed(1)))}`);
check('M3 landmarksToClip: record shape matches the library (7 mapped roles, mappable, 33 joints, raw frames kept)',
  mpClip.mappable === true && mpClip.sourceJointCount === 33 && mpClip.sourceFile === 'camera'
  && mpClip.mappedRoles.length === 7 && mpClip.landmarkFrames.length === 5
  && mpClip.landmarkFrames[0].world.length === 33 && mpClip.landmarkFrames[0].image !== null);
check('M3 landmarksToClip: smooth:false keeps the raw rotations (no 3-frame average)',
  (() => {
    const raw = landmarksToClip(mpFrames, { id: 'mocap-camera-raw', name: 'Camera raw', fps: 15, source: 'camera', smooth: false });
    const tr = raw.tracks.find((t) => t.bone === 'armL' && t.axis === 'z');
    return raw.smooth === false && near(tr.values[0], 0, 0.5) && near(tr.values[2], 45, 1) && near(tr.values[4], 90, 1);
  })(),
  `armL.z=${JSON.stringify(landmarksToClip(mpFrames, { id: 'x', name: 'x', fps: 15, source: 'camera', smooth: false }).tracks.find((t) => t.bone === 'armL' && t.axis === 'z').values.map((v) => v.toFixed(1)))}`);
check('M3 landmarksToClip: smooth:true (default) is the smoothed clip above', mpClip.smooth === true);
check('M3 landmarksToClip: low-confidence frame counted (frame 2, mean < 0.5) + warning',
  mpClip.lowConfidenceFrames.length === 1 && near(mpClip.meanConfidence, 0.8, 0.05)
  && mpClip.warnings.some((w) => w.code === 'low-confidence-frames'),
  `mean=${mpClip.meanConfidence.toFixed(3)} low=${JSON.stringify(mpClip.lowConfidenceFrames)}`);
check('M3 landmarksToClip: hips stay level -> no root motion, bob is 0',
  mpClip.rootMotion === false
  && mpClip.tracks.find((t) => t.bone === 'hips' && t.unit === 'm').values.every((v) => v === 0));
check('M3 landmarksToClip throws on fewer than 2 frames',
  (() => { try { landmarksToClip([mpFrames[0]], { id: 'x' }); return false; } catch (e) { return /at least 2/.test(e.message); } })());
check('M3 version constants: tasks-vision 1.2.3 (npm latest, verified 2026-11-29) + full model URL',
  TASKS_VISION_VERSION === '1.2.3' && POSE_MODEL_URL.includes('pose_landmarker_full.task'));
check('M3 low-confidence threshold is 0.5', LOW_CONFIDENCE_THRESHOLD === 0.5);
// MediaPipe space is y-down (verified on the real staff landmarks:
// nose y -0.59, ankle y +0.70). The mapping assumes y-up, so the capture
// layer must convert first — without it the pose reads upside-down.
const rawMp = makeLandmarks().map((lm) => ({ ...lm, y: -lm.y, z: -lm.z })); // raw landmarker output (y-down)
check('M3 mediapipeToCharacterSpace flips y and z, keeps x',
  (() => {
    const c = mediapipeToCharacterSpace([{ x: 0.1, y: -0.6, z: -0.3, visibility: 0.9 }])[0];
    return c.x === 0.1 && c.y === 0.6 && c.z === 0.3 && c.visibility === 0.9;
  })());
check('M3 without the conversion a y-down T-pose reads upside-down (spine ~180 deg)',
  Math.max(...landmarksToRoleRotations(rawMp).rotations.spine.map(Math.abs)) > 150,
  `spine=${JSON.stringify(landmarksToRoleRotations(rawMp).rotations.spine.map((v) => +v.toFixed(1)))}`);
check('M3 with the conversion the same frame reads as a T-pose again (all ~0)',
  Object.values(landmarksToRoleRotations(mediapipeToCharacterSpace(rawMp)).rotations)
    .every((e) => e.every((v) => Math.abs(v) < 1)));

// ================= M4: batch retarget + deformation check =================
console.log('\n=== M4: batch + deform ===');
// Pure batch helpers.
const m4Existing = [
  { clipId: 'a', status: 'Ready', notes: [] },
  { clipId: 'b', status: 'FAIL', notes: ['x'] },
];
const m4Merged = mergeRetargetResults(m4Existing, [
  { clipId: 'b', status: 'REVIEW', notes: ['y'] },
  { clipId: 'c', status: 'Ready', notes: [] },
]);
check('mergeRetargetResults: replaces the stale result, keeps the others, appends new ones in order',
  JSON.stringify(m4Merged.map((r) => `${r.clipId}:${r.status}`)) === JSON.stringify(['a:Ready', 'b:REVIEW', 'c:Ready']));
check('mergeRetargetResults: does not mutate the input arrays',
  m4Existing[1].status === 'FAIL' && m4Existing.length === 2);
const m4Summary = batchRetargetSummary([
  { clipId: 'a', status: 'Ready', notes: [] },
  { clipId: 'b', status: 'FAIL', issues: [{ severity: 'High', text: 'Spine unresolved' }, { severity: 'High', text: 'Chest missing' }], notes: ['n'] },
  { clipId: 'c', status: 'FAIL', issues: [], notes: ['Mapping coverage 50% < 80%'] },
  { clipId: 'd', status: 'REVIEW', notes: [] },
  { clipId: 'e', status: 'BLOCKED', notes: [] },
]);
check('batchRetargetSummary: counts per status + FAIL reasons (High issue first, else first note)',
  m4Summary.ready === 1 && m4Summary.review === 1 && m4Summary.blocked === 1 && m4Summary.fail === 2
  && m4Summary.failedReasons[0].reason === 'Spine unresolved'
  && m4Summary.failedReasons[1].reason === 'Mapping coverage 50% < 80%',
  JSON.stringify(m4Summary.failedReasons));

// Batch generateRetarget on the real clips, two mappings (same validation
// as the single Generate button — nothing loosened).
const m4Clips = [bvhClip, mpClip];
const badOpts = { coverage: riggedMapping.coverage, rigUsable: true, mapping: riggedMapping, testRigScore: null, rigAccepted: false };
const badRes = m4Clips.flatMap((c) => generateRetarget([c], badOpts));
check('batch retarget on the 21-bone mapping (19/23): both clips FAIL with the required-role reason',
  badRes.every((r) => r.status === 'FAIL')
  && badRes.every((r) => r.issues.some((i) => /Spine|Chest/.test(i.text))),
  badRes.map((r) => `${r.clipId}:${r.status}`).join(', '));
const rig64 = generateRig('standard64', 1.0);
const map64 = autoMap(rig64.joints.map((j) => j.name));
const goodOpts = { coverage: map64.coverage, rigUsable: true, mapping: map64, testRigScore: null, rigAccepted: false };
const goodRes = m4Clips.flatMap((c) => generateRetarget([c], goodOpts));
check('batch retarget on the Standard 64 mapping (23/23): both clips Ready',
  goodRes.every((r) => r.status === 'Ready'),
  `coverage=${map64.coverage} results=${goodRes.map((r) => `${r.clipId}:${r.status}`).join(', ')}`);
const blockedRes = generateRetarget([bvhClip], { ...goodOpts, testRigScore: 65, rigAccepted: false });
check('batch retarget with Test Rig 65 and no accept: BLOCKED (not FAIL, not Ready)',
  blockedRes[0].status === 'BLOCKED');
const mergedAll = mergeRetargetResults(badRes, goodRes);
const sumAll = batchRetargetSummary(mergedAll);
check('batch flow end-to-end: re-running on the good mapping replaces the FAILs, summary says 2 Ready',
  sumAll.ready === 2 && sumAll.fail === 0, JSON.stringify(sumAll));

// Deformation check: peak-frame stretch of the REAL Attack clip
// (nv2_Retarget_AttackMelee.glb clip 0, imported via importMocap) on both
// nv2 rigs. Numbers are recorded, not asserted to a target — the check
// asserts they are finite and the verdict follows the thresholds.
function loadFileM4(filePath) {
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
function glbToParsedM4(filePath) {
  const g = parseGLB(filePath);
  const sourceBones = g.json.skins[0].joints.map((ji) => g.json.nodes[ji].name);
  const restPose = {};
  for (const nd of g.json.nodes) {
    if (!nd.name) continue;
    restPose[nd.name] = { quaternion: nd.rotation || [0, 0, 0, 1], position: nd.translation || [0, 0, 0] };
  }
  const pathToProp = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
  const animations = (g.json.animations || []).map((a) => {
    let duration = 0;
    const tracks = a.channels.map((c) => {
      const s = a.samplers[c.sampler];
      const times = readAccessor(g, s.input);
      const values = readAccessor(g, s.output);
      duration = Math.max(duration, times.data[times.count - 1]);
      return { name: `${g.json.nodes[c.target.node].name}.${pathToProp[c.target.path] || c.target.path}`, times: Array.from(times.data), values: Array.from(values.data) };
    });
    return { name: a.name, duration, tracks };
  });
  return { fileName: path.basename(filePath), restPose, sourceBones, animations };
}
const attackParsed = glbToParsedM4(path.join(NV2, 'nv2_Retarget_AttackMelee.glb'));
const attackRes = importMocap(attackParsed, { targetMapping: riggedMapping.map });
const attackClip = attackRes.clips[0];
check('M4 real Attack clip imported (clip 0, Primary_Melee_A_Slow)',
  attackClip && attackClip.name === 'Primary_Melee_A_Slow' && attackClip.tracks.length > 0,
  attackClip ? `${attackClip.name} tracks=${attackClip.tracks.length}` : 'missing');
const m4Peaks = {};
for (const [key, file, gen] of [
  ['file2', 'nhanvat2_Rigged.glb', false],
  ['file3', 'nhanvat2_NeckFix.glb', true],
]) {
  const an = loadFileM4(path.join(NV2, file));
  const posTriples = [];
  for (let i = 0; i < an.positions.length; i += 3) posTriples.push([an.positions[i], an.positions[i + 1], an.positions[i + 2]]);
  const neck = checkNeckHeadGeometry(posTriples, an.height);
  let joints, jointPositions, segments = null, skinJoints = null, skinWeights = null, jointNames;
  if (gen) {
    const rig = generateRig('standard64', an.height);
    joints = rig.joints;
    jointPositions = {};
    rig.joints.forEach((j) => { jointPositions[j.name] = j.position; });
    segments = rig.joints.filter((j) => j.parent && jointPositions[j.parent])
      .map((j) => ({ a: jointPositions[j.parent], b: j.position, joint: j.name }));
    jointNames = rig.joints.map((j) => j.name);
  } else {
    const skin = an.gltf.json.skins[0];
    jointNames = skin.joints.map((ji) => an.gltf.json.nodes[ji].name);
    jointPositions = {};
    for (const ji of skin.joints) { const w = an.worlds[ji]; jointPositions[an.gltf.json.nodes[ji].name] = [w[12], w[13], w[14]]; }
    joints = jointNames.map((name) => {
      const node = an.gltf.json.nodes.find((nd) => nd.name === name);
      const parentNode = an.gltf.json.nodes.find((nd) => (nd.children || []).includes(an.gltf.json.nodes.indexOf(node)));
      return { name, parent: parentNode ? parentNode.name : null, position: jointPositions[name] };
    });
    skinJoints = an.skinJoints; skinWeights = an.skinWeights;
  }
  const mapping = autoMap(jointNames);
  const weightFor = skinJoints
    ? weightForFromSkin(skinJoints, skinWeights, jointNames)
    : weightForFromSegments(an.positions, segments);
  const peak = measureClipPeak(an.positions, weightFor, jointPositions, mapping.map, attackClip);
  m4Peaks[key] = peak;
  check(`M4 deformation: real Attack clip peak on ${key} is finite and the verdict follows p95<=2.0 / max<=20`,
    peak && Number.isFinite(peak.p95) && Number.isFinite(peak.max)
    && peak.passed === (peak.p95 <= 2.0 && peak.max <= 20)
    && Number.isInteger(peak.frame) && peak.amp > 0,
    `p95=${peak ? peak.p95.toFixed(2) : '?'} max=${peak ? peak.max.toFixed(2) : '?'} passed=${peak ? peak.passed : '?'} frame=${peak ? peak.frame : '?'} amp=${peak ? peak.amp : '?'}`);
}
check('M4 measureClipPeak returns null for a clip with no rotation tracks',
  measureClipPeak([0, 0, 0], () => [], {}, {}, { tracks: [{ bone: 'hips', axis: 'y', unit: 'm', times: [0, 1], values: [0, 0.1] }] }) === null);
check('M4 measureClipPeak returns null for a clip with no tracks',
  measureClipPeak([0, 0, 0], () => [], {}, {}, { tracks: [] }) === null);

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  m1: { bvhClip: { id: bvhClip.id, fps: bvhClip.fps, tracks: bvhClip.tracks.length, mappedRoles: bvhClip.mappedRoles, rootMotion: bvhClip.rootMotion } },
  m2: { trimmed: { duration: trimmed.clip.duration, frames: trimmed.clip.frames }, blended: { duration: blended.clip.duration } },
  m3: { tasksVision: TASKS_VISION_VERSION, mpClip: { id: mpClip.id, tracks: mpClip.tracks.length, duration: mpClip.duration, meanConfidence: mpClip.meanConfidence, lowFrames: mpClip.lowConfidenceFrames.length } },
  m4: { attackClip: attackClip.name, peaks: m4Peaks, batch: { bad: badRes.map((r) => r.status), good: goodRes.map((r) => r.status) } },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
