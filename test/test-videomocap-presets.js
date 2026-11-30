// test-videomocap-presets.js — preset js/videomocap-presets.js (pure logic).
// Tham số preset, ngưỡng audit, số frame kỳ vọng, audit landmark, báo cáo,
// xuất BVH 7 khớp (kèm test hồi quy: track bob không ghi đè xoay hips.y).
// Run: node test/test-videomocap-presets.js — writes test/test-videomocap-presets.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRESETS, getPreset, validatePreset, scaleLimits, expectedFrames,
  presetToExtraction, serializePreset, parseCustomPreset, landmarkAngles,
  auditLandmarkFrames, buildPresetReport, PRESET_SKELETON, PRESET_ROLE_BONE_MAP,
  roleClipToBVHFrames,
} from '../js/videomocap-presets.js';
import { LIMITS } from '../js/mocap-ai-fixer.js';
import { buildBVH } from '../js/bvh-export.js';
import { parseBVH } from '../js/mocap-bvh.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-videomocap-presets.json');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- 4 preset có sẵn ----------
check('presets: đủ 4 preset (múa quyền / đi bộ / đánh nhau / nhảy múa)',
  PRESETS.length === 4 && ['monkform', 'walk', 'fight', 'dance'].every((id) => PRESETS.some((p) => p.id === id)),
  PRESETS.map((p) => p.id).join(','));
check('presets: mọi preset đều hợp lệ',
  PRESETS.every((p) => validatePreset(p).length === 0),
  PRESETS.map((p) => `${p.id}:${validatePreset(p).join(';') || 'ok'}`).join(' | '));
const walk = getPreset('walk');
check('preset Đi bộ: model lite, 24 fps, làm mượt vừa, audit vừa',
  walk.model === 'lite' && walk.fps === 24 && walk.smoothMode === 'moving-average' && walk.audit === 'medium',
  `${walk.model}, ${walk.fps}fps, ${walk.smoothMode}, ${walk.audit}`);
const fight = getPreset('fight');
check('preset Đánh nhau: model full, stride nhỏ (24 fps), làm mượt nhẹ (none)',
  fight.model === 'full' && fight.fps === 24 && fight.smoothMode === 'none',
  `${fight.model}, ${fight.fps}fps, ${fight.smoothMode}`);
const monkform = getPreset('monkform');
check('preset Múa quyền: model full, làm mượt mạnh, audit chặt',
  monkform.model === 'full' && monkform.smoothMode === 'one-euro' && monkform.audit === 'strict',
  `${monkform.model}, ${monkform.smoothMode}, ${monkform.audit}`);
const dance = getPreset('dance');
check('preset Nhảy múa: model full, làm mượt mạnh, audit lỏng',
  dance.model === 'full' && dance.smoothMode === 'one-euro' && dance.audit === 'loose',
  `${dance.model}, ${dance.smoothMode}, ${dance.audit}`);
check('validatePreset: model lạ / fps ngoài 5..24 / audit lạ đều bị bắt',
  validatePreset({ ...walk, model: 'ultra' }).length > 0
  && validatePreset({ ...walk, fps: 30 }).length > 0
  && validatePreset({ ...walk, audit: 'crazy' }).length > 0,
  '3 trường hợp lỗi đều có errors');

// ---------- ngưỡng audit ----------
check('scaleLimits strict = LIMITS gốc',
  JSON.stringify(scaleLimits(LIMITS, 'strict').wrist_L) === JSON.stringify(LIMITS.wrist_L),
  JSON.stringify(scaleLimits(LIMITS, 'strict').wrist_L));
check('scaleLimits medium nới wrist [0,75] -> [0,82.5]',
  JSON.stringify(scaleLimits(LIMITS, 'medium').wrist_L) === '[0,82.5]',
  JSON.stringify(scaleLimits(LIMITS, 'medium').wrist_L));
check('scaleLimits loose nới wrist [0,75] -> [0,93.8] (làm tròn 1 chữ số)',
  scaleLimits(LIMITS, 'loose').wrist_L[1] === 93.8,
  JSON.stringify(scaleLimits(LIMITS, 'loose').wrist_L));

// ---------- số frame kỳ vọng ----------
check('expectedFrames: video đi bộ 6.037333s @24fps = 145 frame',
  expectedFrames(6.037333, 24) === 145, `${expectedFrames(6.037333, 24)}`);
check('expectedFrames: video múa quyền 10.026667s @24fps = 241 frame',
  expectedFrames(10.026667, 24) === 241, `${expectedFrames(10.026667, 24)}`);
check('presetToExtraction(walk): fps 24, model lite, auditLimits đã nới',
  (() => {
    const ex = presetToExtraction(walk);
    return ex.fps === 24 && ex.model === 'lite' && ex.auditLimits.wrist_L[1] === 82.5 && ex.smoothMode === 'moving-average';
  })(),
  JSON.stringify(presetToExtraction(walk).auditLimits.wrist_L));

// ---------- preset tùy chỉnh (session-only) ----------
{
  const custom = { ...walk, id: 'custom', name: 'Đi bộ nhanh', fps: 15, audit: 'loose' };
  const text = serializePreset(custom);
  const back = parseCustomPreset(text);
  check('custom preset: serialize -> parse giữ nguyên tham số đã sửa',
    back.fps === 15 && back.audit === 'loose' && back.name === 'Đi bộ nhanh' && back.custom === true,
    `fps=${back.fps}, audit=${back.audit}`);
  let threw = false;
  try { parseCustomPreset(JSON.stringify({ ...walk, id: 'custom', fps: 99 })); } catch (_) { threw = true; }
  check('custom preset: fps 99 không parse được (validate chặn)',
    threw, 'throw như kỳ vọng');
}

// ---------- audit landmark (tổng hợp: người đứng, tay duỗi) ----------
function standingLandmarks() {
  // 33 điểm [x,y,z]; người đứng, tay duỗi ngang (T-pose), chân thẳng.
  const L = Array.from({ length: 33 }, () => [0, 0, 0]);
  const set = (i, x, y, z) => { L[i] = [x, y, z]; };
  set(11, -0.2, 1.45, 0); set(12, 0.2, 1.45, 0); // vai
  set(13, -0.45, 1.45, 0); set(14, 0.45, 1.45, 0); // khuỷu
  set(15, -0.7, 1.45, 0); set(16, 0.7, 1.45, 0); // cổ tay
  set(19, -0.78, 1.45, 0); set(20, 0.78, 1.45, 0); // ngón trỏ
  set(17, -0.78, 1.45, 0); set(18, 0.78, 1.45, 0); // ngón út (cùng trục cẳng tay -> cổ tay 0°)
  set(23, -0.1, 1.0, 0); set(24, 0.1, 1.0, 0); // hông
  set(25, -0.1, 0.55, 0); set(26, 0.1, 0.55, 0); // gối
  set(27, -0.1, 0.1, 0); set(28, 0.1, 0.1, 0); // cổ chân
  set(31, -0.1, 0.1, 0.15); set(32, 0.1, 0.1, 0.15); // ngón chân
  set(0, 0, 1.65, 0);
  return L;
}
{
  const a = landmarkAngles(standingLandmarks());
  check('landmarkAngles T-pose: khuỷu ~0° (tay thẳng), gối ~0° (chân thẳng)',
    approx(a.elbow_L, 0, 1) && approx(a.elbow_R, 0, 1) && approx(a.knee_L, 0, 1),
    `elbow_L=${a.elbow_L.toFixed(1)}, knee_L=${a.knee_L.toFixed(1)}`);
  check('landmarkAngles T-pose: cổ tay ~0° (tay thẳng)',
    approx(a.wrist_L, 0, 1), `wrist_L=${a.wrist_L.toFixed(1)}`);
  // Bẻ cổ tay trái 90°: ngón trỏ + ngón út chúc xuống.
  const bent = standingLandmarks();
  bent[19] = [-0.7, 1.2, 0]; bent[17] = [-0.7, 1.17, 0];
  const ab = landmarkAngles(bent);
  check('landmarkAngles: cổ tay trái bẻ 90° đo được ~90°',
    ab.wrist_L > 80 && ab.wrist_L < 100, `wrist_L=${ab.wrist_L.toFixed(1)}`);
  const frames = Array.from({ length: 10 }, (_, i) => ({ time: i / 24, world: (i === 5 ? bent : standingLandmarks()).map((p) => [...p, 1]) }));
  const audit = auditLandmarkFrames(frames, LIMITS, 24);
  check('auditLandmarkFrames: bắt đúng 1 cờ wrist_L frame 5, đủ trường report.json',
    audit.frames_total === 10 && audit.audit_flag_count === 1
    && audit.audit_flags[0].frame === 5 && audit.audit_flags[0].joint === 'wrist_L'
    && audit.audit.elbow_L && typeof audit.audit.elbow_L.mean === 'number',
    JSON.stringify(audit.audit_flags));
}

// ---------- báo cáo preset ----------
{
  const clip = { frames: 145, fps: 24, name: 'walk-test', meanConfidence: 0.97, lowConfidenceFrames: [], outlierDropped: [], landmarkFrames: [], tracks: [] };
  const audit = { frames_total: 145, frames_measured: 145, frames_missing: 0, audit: { elbow_L: { min: 0, max: 10, mean: 5 } }, audit_flags: [], audit_flag_count: 0, angular_spike_flags: [], angular_spike_count: 0 };
  const rep = buildPresetReport({ preset: walk, clip, audit, extraction: { model: 'lite', delegate: 'CPU', probeMs: 123, fromCache: false, fps: 24, sampled: 145, withPose: 145, skippedStatic: 0, seekFailed: 0, noPose: 0, durationSec: 6.04, wallMs: 1000 }, clipName: 'walk-test' });
  check('buildPresetReport: đủ trường report.json + preset params',
    rep.frames_total === 145 && rep.audit_flag_count === 0 && rep.preset === 'walk'
    && rep.preset_params.model === 'lite' && rep.extraction.delegate === 'CPU'
    && rep.mean_presence === 0.97,
    `frames=${rep.frames_total}, preset=${rep.preset}, model=${rep.preset_params.model}`);
}

// ---------- xuất BVH 7 khớp + hồi quy bob/xoay ----------
function fakeRoleClip(n = 5) {
  const times = Array.from({ length: n }, (_, i) => i / 24);
  const tracks = [];
  for (const key of ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head']) {
    for (const axis of ['x', 'y', 'z']) {
      // Xoay hips.y = 30° hằng số (deg) — nếu bị bob ghi đè sẽ ra ~0.05.
      tracks.push({ bone: key, axis, unit: 'deg', times: [...times], values: Array(n).fill(key === 'hips' && axis === 'y' ? 30 : 0) });
    }
  }
  tracks.push({ bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: Array(n).fill(0.05) });
  return { frames: n, fps: 24, tracks };
}
{
  const clip = fakeRoleClip(5);
  const out = roleClipToBVHFrames(clip, PRESET_SKELETON, PRESET_ROLE_BONE_MAP);
  check('roleClipToBVHFrames: 5 frame, rootPos y = 1.0 + bob 0.05',
    out.frames.length === 5 && approx(out.frames[0].rootPos[1], 1.05, 1e-9),
    `rootPos y=${out.frames[0].rootPos[1]}`);
  check('roleClipToBVHFrames (hồi quy): xoay hips.y = 30°, KHÔNG bị bob 0.05 ghi đè',
    approx(out.frames[0].rotations.Hips[1], 30, 1e-9),
    `rotations.Hips=${JSON.stringify(out.frames[0].rotations.Hips)}`);
  const bvh = buildBVH(PRESET_SKELETON, out, { dt: 1 / 24 });
  check('export BVH 7 khớp: buildBVH ra 5 frame, 7 khớp',
    bvh.frames === 5 && bvh.joints === 7, `${bvh.frames} frame, ${bvh.joints} khớp`);
  const reparsed = parseBVH(bvh.text, 'preset.bvh');
  check('export BVH 7 khớp: parse lại được (7 bones, 5 frame)',
    reparsed.parsed.sourceBones.length === 7 && reparsed.parsed.animations[0].tracks[0].times.length === 5,
    `${reparsed.parsed.sourceBones.length} bones, ${reparsed.parsed.animations[0].tracks[0].times.length} frame`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  presets: PRESETS.map((p) => ({ id: p.id, model: p.model, fps: p.fps, smoothMode: p.smoothMode, audit: p.audit })),
  expectedFrames: { walkVideo6s: expectedFrames(6.037333, 24), monkVideo10s: expectedFrames(10.026667, 24) },
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
