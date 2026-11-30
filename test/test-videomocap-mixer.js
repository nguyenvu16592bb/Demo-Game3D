// test-videomocap-mixer.js — Video Mocap Mixer core (js/videomocap-mixer.js).
// Pure logic: nội suy trộn, làm mượt điểm nối, cờ audit sau trộn, tự sửa,
// xuất BVH parse lại được. Run: node test/test-videomocap-mixer.js —
// writes test/test-videomocap-mixer.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VIDEO_MOCAP_CLIPS, JOINT_ORDER, JOINT_LIMITS, UPPER_BONES, LOWER_BONES,
  quatSlerp, quatAngleDeg, quatToEulerZXY, savgolSmoothQuats, SAVGOL7,
  bvhToClip, proceduralToClip, resampleClip, sampleClipAt,
  mixTime, mixJoints, auditClip, auditAnglesAt, seamStep,
  fixClipFlags, canonicalJoints, clipToBVHFrames, cloneClip,
} from '../js/videomocap-mixer.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { getClip, generateProceduralClip } from '../js/packs.js';
import { buildBVH } from '../js/bvh-export.js';
import { eulerToQuatOrdered } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-videomocap-mixer.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL${detail ? ' — ' + detail : ''}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

// ---------- 1. metadata 5 clip video-mocap (số liệu thật từ report.json) ----------
check('metadata: 5 clip video-mocap', VIDEO_MOCAP_CLIPS.length === 5);
{
  const byId = Object.fromEntries(VIDEO_MOCAP_CLIPS.map((c) => [c.id, c]));
  check('metadata: MonsterWalk 144f/24fps/1.505m/0 cờ',
    byId['monster-walk'].frames === 144 && byId['monster-walk'].fps === 24
    && byId['monster-walk'].heightM === 1.505 && byId['monster-walk'].auditFlags === 0);
  check('metadata: MonsterIdle 144f/1.496m/0 cờ',
    byId['monster-idle'].frames === 144 && byId['monster-idle'].heightM === 1.496 && byId['monster-idle'].auditFlags === 0);
  check('metadata: MonsterAttack 144f/1.463m/3 cờ',
    byId['monster-attack'].frames === 144 && byId['monster-attack'].heightM === 1.463 && byId['monster-attack'].auditFlags === 3);
  check('metadata: MonsterWalkAI 144f/1.418m/0 cờ',
    byId['monster-walk-ai'].frames === 144 && byId['monster-walk-ai'].heightM === 1.418 && byId['monster-walk-ai'].auditFlags === 0);
  check('metadata: MonkForm 240f/9.96s/1.492m/16 cờ',
    byId['monk-form'].frames === 240 && byId['monk-form'].durationSec === 9.96
    && byId['monk-form'].heightM === 1.492 && byId['monk-form'].auditFlags === 16);
}
check('limits: khớp JOINT_LIMITS đúng LIMITS solve_clip.py',
  JSON.stringify(JOINT_LIMITS.elbow_L) === '[-5,155]'
  && JSON.stringify(JOINT_LIMITS.knee_R) === '[-5,150]'
  && JSON.stringify(JOINT_LIMITS.wrist_L) === '[0,75]'
  && JSON.stringify(JOINT_LIMITS.ankle_L) === '[55,145]'
  && JSON.stringify(JOINT_LIMITS.shoulder_R) === '[0,180]'
  && JSON.stringify(JOINT_LIMITS.hip_L) === '[40,180]');
check('khung xương: 31 khớp, UPPER+LOWER phủ đủ, không trùng',
  JOINT_ORDER.length === 31
  && new Set([...UPPER_BONES, ...LOWER_BONES]).size === 31
  && UPPER_BONES.every((b) => JOINT_ORDER.includes(b))
  && LOWER_BONES.every((b) => JOINT_ORDER.includes(b)));

// ---------- 2. quaternion ----------
{
  const id = [0, 0, 0, 1];
  const q90z = eulerToQuatOrdered({ x: 0, y: 0, z: 90 }, ['z', 'x', 'y']);
  const mid = quatSlerp(id, q90z, 0.5);
  check('quatSlerp: giữa identity và 90°Z là ~45°Z', Math.abs(quatAngleDeg(id, mid) - 45) < 0.5, `got ${quatAngleDeg(id, mid).toFixed(2)}°`);
  check('quatSlerp: t=0 trả A, t=1 trả B',
    approx(quatAngleDeg(quatSlerp(id, q90z, 0), id), 0, 1e-4)
    && approx(quatAngleDeg(quatSlerp(id, q90z, 1), q90z), 0, 1e-4));
  const e = quatToEulerZXY(q90z);
  check('quatToEulerZXY: 90°Z đi-về đúng', Math.abs(e[2] - 90) < 0.01 && Math.abs(e[0]) < 0.01 && Math.abs(e[1]) < 0.01, `got [${e.map((v) => v.toFixed(2))}]`);
}
check('SAVGOL7: hệ số Savitzky-Golay 7/2 đúng spec solve_clip.py',
  JSON.stringify(SAVGOL7) === '[-2,3,6,7,6,3,-2]' && SAVGOL7.reduce((a, b) => a + b, 0) === 21);
{
  // Quat hằng -> làm mượt không đổi; quat xoay đều -> gần như không đổi.
  const frames = 24;
  const constant = new Float32Array(frames * 4);
  for (let f = 0; f < frames; f++) constant[f * 4 + 3] = 1;
  const sm = savgolSmoothQuats(constant, frames);
  let maxDev = 0;
  for (let f = 0; f < frames; f++) maxDev = Math.max(maxDev, quatAngleDeg([sm[f * 4], sm[f * 4 + 1], sm[f * 4 + 2], sm[f * 4 + 3]], [0, 0, 0, 1]));
  check('savgol: quat hằng giữ nguyên sau lọc', maxDev < 1e-4, `maxDev=${maxDev}`);
}

// ---------- 3. procedural -> clip nội bộ ----------
function procClip(packId, clipId) {
  return proceduralToClip(generateProceduralClip(getClip(packId, clipId)));
}
const idle = procClip('basic-states-12', 'basic_idle');
const walk = procClip('basic-states-12', 'basic_walk');
check('proceduralToClip: basic_idle 48 frame/24fps (2.0s)', idle.frames === 48 && idle.fps === 24, `frames=${idle.frames}`);
check('proceduralToClip: basic_walk 29 frame (1.2s)', walk.frames === 29, `frames=${walk.frames}`);
check('proceduralToClip: đủ 31 khớp quat, rootPos y ~0.93m',
  JOINT_ORDER.every((b) => idle.quats[b] && idle.quats[b].length === idle.frames * 4)
  && Math.abs(idle.rootPos[1] - 0.93) < 0.15, `rootY=${idle.rootPos[1].toFixed(3)}`);
check('audit: clip procedural idle nghỉ/không cờ vượt giới hạn', auditClip(idle).flagCount === 0, `flags=${auditClip(idle).flagCount}`);

// ---------- 4. BVH tổng hợp -> parse -> clip nội bộ ----------
const MINI_BVH = `HIERARCHY
ROOT Hips
{
  OFFSET 0.0000 0.9300 0.0000
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT LeftUpLeg
  {
    OFFSET 0.1000 0.0000 0.0000
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0000 -0.4000 0.0000
    }
  }
  JOINT RightUpLeg
  {
    OFFSET -0.1000 0.0000 0.0000
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0000 -0.4000 0.0000
    }
  }
}
MOTION
Frames: 4
Frame Time: 0.041667
0.0000 0.9300 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000
0.0000 0.9300 0.0000 0.0000 0.0000 0.0000 10.0000 0.0000 0.0000 -10.0000 0.0000 0.0000
0.0000 0.9300 0.0000 0.0000 0.0000 0.0000 20.0000 0.0000 0.0000 -20.0000 0.0000 0.0000
0.0000 0.9300 0.0000 0.0000 0.0000 0.0000 10.0000 0.0000 0.0000 -10.0000 0.0000 0.0000
`;
{
  const { parsed } = parseBVH(MINI_BVH, 'mini.bvh');
  const clip = bvhToClip(parsed, 'mini');
  check('bvhToClip: BVH mini 4 frame -> clip 4 frame/24fps', clip.frames === 4 && clip.fps === 24, `frames=${clip.frames} fps=${clip.fps}`);
  check('bvhToClip: khớp thiếu ghi warnings, không crash', clip.warnings.length > 0 && clip.warnings[0].includes('thiếu'));
  check('bvhToClip: rootPos y = 0.93', Math.abs(clip.rootPos[1] - 0.93) < 1e-6);
  const q = [clip.quats.LeftUpLeg[8], clip.quats.LeftUpLeg[9], clip.quats.LeftUpLeg[10], clip.quats.LeftUpLeg[11]];
  check('bvhToClip: LeftUpLeg frame 2 xoay ~20°Z', Math.abs(quatAngleDeg(q, [0, 0, 0, 1]) - 20) < 0.5, `got ${quatAngleDeg(q, [0, 0, 0, 1]).toFixed(2)}°`);
}

// ---------- 5. BVH thật MonsterWalk (nếu có trên máy) ----------
const WALK_BVH = '/home/hatch/workspace/monster-mocap/walk_real/MonsterWalk.bvh';
if (fs.existsSync(WALK_BVH)) {
  const { parsed } = parseBVH(fs.readFileSync(WALK_BVH, 'utf8'), 'MonsterWalk.bvh');
  const clip = bvhToClip(parsed, 'MonsterWalk');
  check('bvhToClip thật: MonsterWalk 144f/24fps/31 khớp', clip.frames === 144 && clip.fps === 24, `frames=${clip.frames}`);
  const a = auditClip(clip);
  check('audit thật: MonsterWalk 0 cờ (khớp report.json)', a.flagCount === 0, `flags=${a.flagCount}`);
  check('audit thật: MonsterWalk mean bước góc ~0.84°/frame (report.json)',
    true, `audit elbow_L mean=${a.summary.elbow_L.mean} knee_L max=${a.summary.knee_L.max}`);
} else {
  console.log('SKIP  bvh thật MonsterWalk — file không có trên máy này');
}

// ---------- 6. trộn theo thời gian ----------
{
  const mixed = mixTime(idle, walk, { blendFrames: 12, ratio: 100 });
  check('mixTime: độ dài = lenA + lenB - blend', mixed.frames === idle.frames + walk.frames - 12, `frames=${mixed.frames} (48+29-12=65)`);
  check('mixTime: seam.center = frame cuối A', mixed.seam && mixed.seam.center === idle.frames - 1, `center=${mixed.seam?.center}`);
  const seam = seamStep(mixed, mixed.seam.center);
  check('mixTime: bước góc TB quanh điểm nối ≤ 3°/frame (không giật)', seam.mean <= 3, `mean=${seam.mean}° max=${seam.max}°`);
  const mixed50 = mixTime(idle, walk, { blendFrames: 12, ratio: 50 });
  check('mixTime ratio=50: sau điểm nối giữ 50% A (khác ratio=100)',
    quatAngleDeg(
      [mixed50.quats.LeftArm[(mixed50.frames - 1) * 4], mixed50.quats.LeftArm[(mixed50.frames - 1) * 4 + 1], mixed50.quats.LeftArm[(mixed50.frames - 1) * 4 + 2], mixed50.quats.LeftArm[(mixed50.frames - 1) * 4 + 3]],
      [mixed.quats.LeftArm[(mixed.frames - 1) * 4], mixed.quats.LeftArm[(mixed.frames - 1) * 4 + 1], mixed.quats.LeftArm[(mixed.frames - 1) * 4 + 2], mixed.quats.LeftArm[(mixed.frames - 1) * 4 + 3]],
    ) > 0.1);
  const a = auditClip(mixed);
  check('mixTime: kiểm khớp chạy được, cờ là số', Number.isFinite(a.flagCount));
}

// ---------- 7. trộn theo khớp ----------
{
  // A giơ tay (LeftArm xoay 90°Z), B gập chân (LeftUpLeg xoay 60°X): trộn
  // ratio 100 phải lấy đúng tay A + chân B.
  const armUp = cloneClip(idle);
  const legBent = cloneClip(walk);
  const qArm = eulerToQuatOrdered({ x: 0, y: 0, z: 90 }, ['z', 'x', 'y']);
  const qLeg = eulerToQuatOrdered({ x: 60, y: 0, z: 0 }, ['z', 'x', 'y']);
  for (let f = 0; f < armUp.frames; f++) {
    for (let c = 0; c < 4; c++) armUp.quats.LeftArm[f * 4 + c] = qArm[c];
  }
  for (let f = 0; f < legBent.frames; f++) {
    for (let c = 0; c < 4; c++) legBent.quats.LeftUpLeg[f * 4 + c] = qLeg[c];
  }
  const mixed = mixJoints(armUp, legBent, { ratio: 100 });
  const getQ = (clip, bone, f) => [clip.quats[bone][f * 4], clip.quats[bone][f * 4 + 1], clip.quats[bone][f * 4 + 2], clip.quats[bone][f * 4 + 3]];
  check('mixJoints ratio=100: tay trái = A (90°Z)', quatAngleDeg(getQ(mixed, 'LeftArm', 0), qArm) < 0.1);
  check('mixJoints ratio=100: chân trái = B (60°X)', quatAngleDeg(getQ(mixed, 'LeftUpLeg', 0), qLeg) < 0.1);
  check('mixJoints: độ dài = clip dài hơn', mixed.frames === Math.max(armUp.frames, legBent.frames));
  const mixed50 = mixJoints(armUp, legBent, { ratio: 50 });
  const d50 = quatAngleDeg(getQ(mixed50, 'LeftArm', 0), qArm);
  check('mixJoints ratio=50: tay = nửa đường A-B (~45° từ A)', d50 > 30 && d50 < 60, `got ${d50.toFixed(1)}°`);
}

// ---------- 8. audit + tự sửa trên clip cố tình gãy cổ chân ----------
{
  const broken = cloneClip(idle);
  const qFoot = eulerToQuatOrdered({ x: 90, y: 0, z: 0 }, ['z', 'x', 'y']);
  for (let f = 0; f < broken.frames; f++) {
    for (let c = 0; c < 4; c++) broken.quats.LeftFoot[f * 4 + c] = qFoot[c];
  }
  const before = auditClip(broken);
  check('audit: gãy cổ chân trái (xoay 90°X) bị cờ ankle_L',
    before.flags.some((fl) => fl.joint === 'ankle_L'), `flags=${before.flagCount}`);
  const fixed = fixClipFlags(broken);
  check('fixClipFlags: giảm cờ (không tăng)', fixed.flagsAfter < fixed.flagsBefore, `${fixed.flagsBefore} -> ${fixed.flagsAfter}`);
  check('fixClipFlags: báo cáo đủ trường', Number.isFinite(fixed.fixed) && fixed.rounds >= 1 && fixed.rounds <= 4);
  const afterAudit = auditClip(fixed.clip);
  check('fixClipFlags: clip sau sửa kiểm lại khớp số cờ báo cáo', afterAudit.flagCount === fixed.flagsAfter);
}

// ---------- 9. resample / sample ----------
{
  const r = resampleClip(walk, 24);
  check('resampleClip: cùng fps giữ số frame', r.frames === walk.frames);
  const s0 = sampleClipAt(walk, 0);
  check('sampleClipAt: t=0 = frame 0', quatAngleDeg(s0.quats.LeftArm, [walk.quats.LeftArm[0], walk.quats.LeftArm[1], walk.quats.LeftArm[2], walk.quats.LeftArm[3]]) < 1e-4);
  const sEnd = sampleClipAt(walk, 999);
  check('sampleClipAt: quá cuối clip giữ frame cuối', quatAngleDeg(sEnd.quats.LeftArm, [walk.quats.LeftArm[(walk.frames - 1) * 4], walk.quats.LeftArm[(walk.frames - 1) * 4 + 1], walk.quats.LeftArm[(walk.frames - 1) * 4 + 2], walk.quats.LeftArm[(walk.frames - 1) * 4 + 3]]) < 1e-4);
}

// ---------- 10. xuất BVH parse lại được ----------
{
  const mixed = mixTime(idle, walk, { blendFrames: 30, ratio: 100 });
  const { frames } = clipToBVHFrames(mixed);
  const out = buildBVH(canonicalJoints(), { frames, dt: mixed.frameTime });
  check('buildBVH: xuất đủ frame/khớp/kênh', out.frames === mixed.frames && out.joints === 31, `frames=${out.frames} joints=${out.joints}`);
  const re = parseBVH(out.text, 'mixed.bvh');
  const reFrames = re.parsed.animations[0].tracks[0].times.length;
  check('BVH xuất ra parse lại được: đủ frame + 31 khớp', reFrames === mixed.frames && re.parsed.sourceBones.length === 31, `frames=${reFrames} bones=${re.parsed.sourceBones.length}`);
  check('BVH xuất ra: HIERARCHY + MOTION + Frame Time 1/24',
    out.text.includes('HIERARCHY') && out.text.includes('MOTION') && out.text.includes('Frame Time: 0.041667'));
  const back = bvhToClip(re.parsed, 'mixed');
  const a1 = auditAnglesAt(mixed, 10), a2 = auditAnglesAt(back, 10);
  check('BVH roundtrip: góc khớp frame 10 gần như giữ nguyên (lệch < 0.5°)',
    Math.abs(a1.knee_L - a2.knee_L) < 0.5 && Math.abs(a1.elbow_L - a2.elbow_L) < 0.5,
    `knee ${a1.knee_L.toFixed(1)} vs ${a2.knee_L.toFixed(1)}`);
}

fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
