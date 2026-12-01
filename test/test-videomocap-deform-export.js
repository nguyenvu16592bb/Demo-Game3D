// test-videomocap-deform-export.js — hồi quy cho lỗi xuất BVH lệch thứ tự Euler.
// VIDEOMOCAP-ALLPAGES 2026-12-01: js/bvh-export.js buildBVH từng viết giá trị
// Euler XYZ thô vào các kênh Zrotation Xrotation Yrotation (ZXY), nên BVH xuất
// ra đọc lại bằng phép hợp thành Rz*Rx*Ry cho ra phép xoay KHÁC — đo được lệch
// góc khớp tới 81,6° (MonkForm knee_L), trung bình 4,6–9,1° trên cả 5 clip
// video-mocap (sweep deform/measurements-before.json). Sửa: buildBVH nhận
// Euler XYZ (hợp đồng duy nhất) và tự đổi sang ZXY khi viết file; các caller
// từng đưa ZXY (videomocap-mixer clipToBVHFrames, fbx-to-bvh sampledFrames)
// và thứ tự file gốc (mocap-ai-fixer toBVHFrames) đổi sang XYZ ở biên.
// Test này kiểm: (1) chuyển đổi Euler khứ hồi đúng cả 3 thứ tự; (2) BVH xuất
// từ xoay thật của MonkForm/MonsterWalk/MonsterAttack đọc lại giữ nguyên góc
// khớp (< 0,5°); (3) đủ frame/khớp/kênh, không mất track; (4) các caller đã
// đổi (mixer, fbx-to-bvh, ai-fixer toBVHFrames) đều đi qua hợp đồng XYZ.
// Run: node test/test-videomocap-deform-export.js — writes test-videomocap-deform-export.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  eulerToQuatXYZ, eulerToQuatOrdered, quatToEulerXYZ, quatToEulerZXY,
  quatToEulerOrdered, quatNormalize,
} from '../js/clip-tracks.js';
import { buildBVH, procClipToBVHFrames } from '../js/bvh-export.js';
import { parseBVH } from '../js/mocap-bvh.js';
import {
  bvhToClip, auditAnglesAt, canonicalJoints, clipToBVHFrames,
} from '../js/videomocap-mixer.js';
import { relativeEulerXYZDeg, relativeEulerZXYDeg } from '../js/fbx-to-bvh-app.js';
import { parseBVHRaw, toBVHFrames, auditClip } from '../js/mocap-ai-fixer.js';
import { landmarksToClip, mediapipeToCharacterSpace } from '../js/mediapipe-map.js';
import { buildCMU31Joints, sevenKeyClipToBVHFrames } from '../js/videomocap-studio.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-videomocap-deform-export.json');
const MONK = path.resolve(DIR, '../../monk-form-mocap/MonkForm.bvh');
const WALK = path.resolve(DIR, '../../monster-mocap/walk_real/MonsterWalk.bvh');
const ATTACK = path.resolve(DIR, '../../monster-mocap/attack/MonsterAttack.bvh');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL${detail ? ' — ' + detail : ''}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function qAngleDeg(a, b) {
  const d = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(d) * 180 / Math.PI;
}
function quatFromEulerObj(e, order) {
  return eulerToQuatOrdered({ x: e[0], y: e[1], z: e[2] }, order);
}

// ---------- 1. chuyển đổi Euler khứ hồi (2000 quat ngẫu nhiên x 3 thứ tự) ----------
{
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let worst = { xyz: 0, zxy: 0, zyx: 0 };
  let worstZXYvsOrdered = 0;
  for (let i = 0; i < 2000; i++) {
    const q = quatNormalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
    for (const [key, order] of [['xyz', ['x', 'y', 'z']], ['zxy', ['z', 'x', 'y']], ['zyx', ['z', 'y', 'x']]]) {
      const e = quatToEulerOrdered(q, order);
      const back = eulerToQuatOrdered(e, order);
      worst[key] = Math.max(worst[key], qAngleDeg(q, back));
    }
    const a = quatToEulerZXY(q);
    const b = quatToEulerOrdered(q, ['z', 'x', 'y']);
    worstZXYvsOrdered = Math.max(worstZXYvsOrdered, Math.abs(a[0] - b.x), Math.abs(a[1] - b.y), Math.abs(a[2] - b.z));
  }
  check('quatToEulerOrdered: khứ hồi XYZ/ZXY/ZYX < 1e-4° (2000 quat)',
    worst.xyz < 1e-4 && worst.zxy < 1e-4 && worst.zyx < 1e-4,
    `worst xyz=${worst.xyz.toExponential(2)} zxy=${worst.zxy.toExponential(2)} zyx=${worst.zyx.toExponential(2)}`);
  check('quatToEulerZXY khớp quatToEulerOrdered ZXY (< 1e-9°)',
    worstZXYvsOrdered < 1e-9, `max diff ${worstZXYvsOrdered.toExponential(2)}`);
  let threw = false;
  try { quatToEulerOrdered([0, 0, 0, 1], ['x', 'z', 'y']); } catch (_) { threw = true; }
  check('quatToEulerOrdered: thứ tự lạ thì throw (không đọc sai lặng lẽ)', threw);
}

// ---------- 2. giá trị ghi vào kênh ZXY phải là Euler ZXY ----------
{
  const q = eulerToQuatXYZ([30, 40, 50]);
  const joints = [{ name: 'Hips', parent: null, position: [0, 0.95, 0] },
    { name: 'LeftArm', parent: 'Hips', position: [0.2, 1.45, 0] }];
  const frames = [{ time: 0, rootPos: [0, 0.95, 0], rotations: { Hips: [0, 0, 0], LeftArm: [30, 40, 50] } }];
  const out = buildBVH(joints, frames);
  const lines = out.text.split('\n');
  const motionIdx = lines.indexOf('MOTION');
  const row = lines[motionIdx + 3].trim().split(/\s+/).map(Number);
  // row: root xyz + root zxy(0,0,0) + LeftArm zxy.
  const expected = quatToEulerZXY(q); // [x, y, z] ZXY
  // kênh viết theo thứ tự Z X Y: row[6]=z, row[7]=x, row[8]=y.
  const fileZXY = [row[6], row[7], row[8]];
  check('buildBVH: kênh Z/X/Y chứa đúng Euler ZXY (không phải XYZ thô)',
    Math.abs(fileZXY[0] - expected[2]) < 0.01 && Math.abs(fileZXY[1] - expected[0]) < 0.01 && Math.abs(fileZXY[2] - expected[1]) < 0.01,
    `file ZXY=[${fileZXY.map((v) => v.toFixed(2))}] expected=[${expected[2].toFixed(2)},${expected[0].toFixed(2)},${expected[1].toFixed(2)}] (XYZ thô sẽ là [50,30,40])`);
}

// ---------- 3. BVH xuất từ xoay thật: đọc lại giữ nguyên góc khớp ----------
function roundtripAngles(bvhPath, label) {
  const text = fs.readFileSync(bvhPath, 'utf8');
  const { parsed } = parseBVH(text, path.basename(bvhPath));
  const clip = bvhToClip(parsed, label);
  const joints = canonicalJoints();
  const frames = [];
  const sampleFrames = [0, Math.floor(clip.frames / 3), Math.floor((2 * clip.frames) / 3), clip.frames - 1];
  for (let f = 0; f < clip.frames; f++) {
    const rotations = {};
    for (const bone of joints.map((j) => j.name)) {
      const arr = clip.quats[bone];
      const e = quatToEulerXYZ([arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]]);
      rotations[bone] = e;
    }
    frames.push({ time: f * clip.frameTime, rootPos: [clip.rootPos[f * 3], clip.rootPos[f * 3 + 1], clip.rootPos[f * 3 + 2]], rotations });
  }
  const out = buildBVH(joints, frames);
  const checkParsed = parseBVH(out.text, `${label}-roundtrip.bvh`);
  const back = bvhToClip(checkParsed.parsed, `${label}-rt`);
  let maxErr = 0;
  const perJoint = {};
  for (const f of sampleFrames) {
    const a1 = auditAnglesAt(clip, f);
    const a2 = auditAnglesAt(back, f);
    for (const k of Object.keys(a1)) {
      if (a2[k] == null) continue;
      const err = Math.abs(a1[k] - a2[k]);
      maxErr = Math.max(maxErr, err);
      perJoint[k] = Math.max(perJoint[k] || 0, err);
    }
  }
  check(`${label}: BVH xuất -> parse lại đủ frame/khớp`,
    out.frames === clip.frames && out.joints === 31 && checkParsed.parsed.sourceBones.length === 31
    && checkParsed.parsed.animations[0].tracks[0].times.length === clip.frames,
    `frames=${out.frames}/${clip.frames} joints=${out.joints} tracks0=${checkParsed.parsed.animations[0].tracks[0].times.length}`);
  check(`${label}: góc khớp sau roundtrip lệch < 0.5° (trước sửa tới 81.6°)`,
    maxErr < 0.5, `maxErr=${maxErr.toFixed(2)}° worst=${JSON.stringify(perJoint)}`);
  return { maxErr, frames: clip.frames };
}
const rtMonk = roundtripAngles(MONK, 'MonkForm');
const rtWalk = roundtripAngles(WALK, 'MonsterWalk');
const rtAttack = roundtripAngles(ATTACK, 'MonsterAttack');

// ---------- 4. mixer clipToBVHFrames trả XYZ (hợp đồng buildBVH) ----------
{
  const text = fs.readFileSync(MONK, 'utf8');
  const { parsed } = parseBVH(text, 'MonkForm.bvh');
  const clip = bvhToClip(parsed, 'MonkForm');
  const { frames } = clipToBVHFrames(clip);
  // Chọn frame có xoay cẳng tay trái lớn nhất (khớp LeftArm local trong clip
  // này là identity — tay vung qua LeftShoulder + LeftForeArm; frame 100 tay
  // đang nghỉ = [0,0,0], so sánh đó sẽ đúng một cách tầm thường nên không
  // chứng minh được gì).
  let f = 0, best = -1;
  for (let i = 0; i < clip.frames; i++) {
    const a = clip.quats.LeftForeArm;
    const e = quatToEulerXYZ([a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]]);
    const n = Math.abs(e[0]) + Math.abs(e[1]) + Math.abs(e[2]);
    if (n > best) { best = n; f = i; }
  }
  const arr = clip.quats.LeftForeArm;
  const expected = quatToEulerXYZ([arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]]);
  const got = frames[f].rotations.LeftForeArm;
  check('mixer clipToBVHFrames: trả Euler XYZ (không còn ZXY)',
    best > 5 && Math.abs(got[0] - expected[0]) < 1e-9 && Math.abs(got[1] - expected[1]) < 1e-9 && Math.abs(got[2] - expected[2]) < 1e-9,
    `frame ${f} got [${got.map((v) => v.toFixed(2))}] expected [${expected.map((v) => v.toFixed(2))}]`);
  const out = buildBVH(canonicalJoints(), frames);
  check('mixer: buildBVH từ clipToBVHFrames đủ frame/khớp', out.frames === clip.frames && out.joints === 31,
    `frames=${out.frames} joints=${out.joints}`);
}

// ---------- 5. fbx-to-bvh relativeEulerXYZDeg ----------
{
  const cur = eulerToQuatXYZ([30, 40, 50]);
  const e = relativeEulerXYZDeg([0, 0, 0, 1], cur);
  check('fbx-to-bvh relativeEulerXYZDeg: (30,40,50) đi-về đúng',
    Math.abs(e[0] - 30) < 0.01 && Math.abs(e[1] - 40) < 0.01 && Math.abs(e[2] - 50) < 0.01,
    `got [${e.map((v) => v.toFixed(2))}]`);
  const z = relativeEulerZXYDeg([0, 0, 0, 1], cur);
  const back = quatFromEulerObj(z, ['z', 'x', 'y']);
  check('fbx-to-bvh relativeEulerZXYDeg còn đúng (tương thích cũ)',
    qAngleDeg(cur, back) < 0.01, `recomp err ${qAngleDeg(cur, back).toExponential(2)}°`);
}

// ---------- 6. ai-fixer toBVHFrames: file ZYX -> buildBVH -> đọc lại giữ góc ----------
{
  const text = fs.readFileSync(MONK, 'utf8');
  const raw = parseBVHRaw(text, 'MonkForm.bvh');
  const { joints, frames } = toBVHFrames(raw);
  const out = buildBVH(joints, frames, { dt: raw.frameTime });
  const checkParsed = parseBVH(out.text, 'MonkForm-fixed-rt.bvh');
  const back = bvhToClip(checkParsed.parsed, 'MonkForm-rt');
  const { parsed } = parseBVH(text, 'MonkForm.bvh');
  const orig = bvhToClip(parsed, 'MonkForm');
  let maxErr = 0;
  for (const f of [0, 100, 146, 176, 239]) {
    const a1 = auditAnglesAt(orig, f);
    const a2 = auditAnglesAt(back, f);
    for (const k of Object.keys(a1)) maxErr = Math.max(maxErr, Math.abs(a1[k] - a2[k]));
  }
  check('ai-fixer toBVHFrames: BVH xuất đọc lại giữ góc khớp < 0.5°',
    maxErr < 0.5, `maxErr=${maxErr.toFixed(2)}° frames=${out.frames}`);
}

// ---------- 8. studio 7-key -> BVH: không nhân đôi xoay tay/chân ----------
// VIDEOMOCAP-ALLPAGES 2026-12-01: sevenKeyClipToBVHFrames từng đặt NGUYÊN
// xoay armL/legL lên cả 2 khớp của chuỗi (vai + cánh tay trên, hông + đùi)
// nên FK nhân đôi nó (R(e)·R(e)): đo trên MonkForm — shoulder_L min 8,5°
// (đúng 82,3°), shoulder_R min 9,2° (đúng 92,1°), hip_L min 33,2° (đúng
// 95,4°), hip_R min 76,6° (đúng 125,9°), BVH xuất ra 6-8 cờ hip_L giả
// frame 160-167. Sửa: đặt nguyên lên 1 khớp duy nhất (LeftArm/LeftUpLeg),
// vai/hông giữ 0 — còn lệch ≤17° do chưa bù xoay hông (giới hạn có sẵn
// của xuất 7-key). Kiểm bằng repo engine (parseBVHRaw + auditClip) và
// mixer auditAnglesAt trên BVH xuất ra.
{
  const monkFrames = JSON.parse(fs.readFileSync(path.resolve(DIR, '../../video-mocap-allpages-test/deform/frames-monkform.json'), 'utf8'))
    .map((f) => ({ time: f.time, world: mediapipeToCharacterSpace(f.world) }));
  const clip7 = landmarksToClip(monkFrames, {
    name: 'MonkForm-mocap', fps: 24, source: 'video', smoothMode: 'one-euro', outlierThreshold: 0.25,
  });
  const { joints, hipHeight } = buildCMU31Joints(monkFrames);
  const sampled7 = sevenKeyClipToBVHFrames(clip7, hipHeight);
  const out7 = buildBVH(joints, sampled7.frames, { dt: sampled7.dt });
  check('studio 7-key export: đủ 240 frame / 31 khớp', out7.frames === 240 && out7.joints === 31,
    `frames=${out7.frames} joints=${out7.joints}`);
  const audit7 = auditClip(parseBVHRaw(out7.text, 'MonkForm-studio-export.bvh'));
  check('studio 7-key export: audit 0 cờ (trước sửa 6-8 cờ hip_L giả f160-167)',
    audit7.audit_flag_count === 0,
    `flags=${audit7.audit_flag_count} ${JSON.stringify(audit7.audit_flags.map((f) => `${f.joint}@f${f.frame}=${f.value_deg}`))}`);
  const { parsed: parsed7 } = parseBVH(out7.text, 'MonkForm-studio-export.bvh');
  const mclip7 = bvhToClip(parsed7, 'MonkForm-studio-export');
  const mins = { shoulder_L: 180, shoulder_R: 180, hip_L: 180, hip_R: 180 };
  const maxs = { shoulder_L: 0, shoulder_R: 0, hip_L: 0, hip_R: 0 };
  for (let f = 0; f < mclip7.frames; f++) {
    const a = auditAnglesAt(mclip7, f);
    for (const k of Object.keys(mins)) { mins[k] = Math.min(mins[k], a[k]); maxs[k] = Math.max(maxs[k], a[k]); }
  }
  // Truth BVH 31 khớp: shoulder_L 82,3-170,8 | shoulder_R 92,1-161 |
  // hip_L 95,4-177 | hip_R 125,9-179,8. Ngưỡng để biên cho sai số còn lại
  // của xuất 7-key (chưa bù xoay hông): min không thấp hơn truth quá 20°.
  check('studio 7-key export: vai/hông không còn lệch nhân đôi (min gần truth)',
    mins.shoulder_L > 62 && mins.shoulder_R > 72 && mins.hip_L > 75 && mins.hip_R > 105,
    `mins shoulder_L=${mins.shoulder_L.toFixed(1)} (truth 82,3) shoulder_R=${mins.shoulder_R.toFixed(1)} (truth 92,1) hip_L=${mins.hip_L.toFixed(1)} (truth 95,4) hip_R=${mins.hip_R.toFixed(1)} (truth 125,9)`);
  check('studio 7-key export: vai/hông max trong biên (không vọt quá truth +20°)',
    maxs.shoulder_L < 191 && maxs.shoulder_R < 181 && maxs.hip_L < 197 && maxs.hip_R < 200,
    `maxs ${JSON.stringify(maxs)}`);
}
{
  const joints = canonicalJoints();
  const procClip = {
    name: 'synthetic', duration: 1, frames: 24, fps: 24,
    tracks: [
      { bone: 'hips', axis: 'x', unit: 'deg', times: [0, 1], values: [10, 10] },
      { bone: 'hips', axis: 'y', unit: 'deg', times: [0, 1], values: [20, 20] },
      { bone: 'hips', axis: 'z', unit: 'deg', times: [0, 1], values: [30, 30] },
      { bone: 'armL', axis: 'x', unit: 'deg', times: [0, 1], values: [30, 30] },
      { bone: 'armL', axis: 'y', unit: 'deg', times: [0, 1], values: [40, 40] },
      { bone: 'armL', axis: 'z', unit: 'deg', times: [0, 1], values: [50, 50] },
    ],
  };
  const roleBoneMap = { hips: 'Hips', upperArmL: 'LeftArm' };
  const sampled = procClipToBVHFrames(procClip, roleBoneMap, joints);
  const out = buildBVH(joints, sampled.frames, { dt: sampled.dt });
  const back = parseBVH(out.text, 'synthetic.bvh');
  const qt = back.parsed.animations[0].tracks.find((t) => t.name === 'LeftArm.quaternion');
  const qBack = [qt.values[0], qt.values[1], qt.values[2], qt.values[3]];
  const qWant = eulerToQuatXYZ([30, 40, 50]);
  check('procClipToBVHFrames+buildBVH: xoay đa trục (30,40,50) giữ nguyên qua roundtrip',
    qAngleDeg(qBack, qWant) < 0.05, `err=${qAngleDeg(qBack, qWant).toFixed(3)}°`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Hồi quy lỗi Euler-order khi xuất BVH (VIDEOMOCAP-ALLPAGES 2026-12-01). Trước sửa: lệch góc khớp tới 81.6° (MonkForm knee_L).',
  roundtrip: { MonkForm: rtMonk, MonsterWalk: rtWalk, MonsterAttack: rtAttack },
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
