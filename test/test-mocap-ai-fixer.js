// test-mocap-ai-fixer.js — engine js/mocap-ai-fixer.js (pure logic).
// Chẩn đoán cờ, nội suy, làm mượt, kẹp giới hạn, vòng lặp sửa, xuất BVH.
// Đọc BVH thật (chỉ đọc): ~/workspace/monster-mocap/attack/MonsterAttack.bvh
// và ~/workspace/monk-form-mocap/MonkForm.bvh.
// Run: node test/test-mocap-ai-fixer.js — writes test/test-mocap-ai-fixer.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIP_META, LIMITS, parseBVHRaw, auditClip, buildPlan, autoFixClip,
  savgolCoefficients, savgolSmooth1D, unwrapEulerSeries, interpolateMissingFrames,
  smoothJoints, clampAuditFlags, cloneClip, toBVHFrames, buildReportJson,
  rigbiendangPoses, eulerZXYToQuat, quatToEulerZXY, quatSlerp, MAX_ROUNDS,
} from '../js/mocap-ai-fixer.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { buildBVH } from '../js/bvh-export.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-mocap-ai-fixer.json');
const ATTACK = path.resolve(process.env.HOME, 'workspace/monster-mocap/attack/MonsterAttack.bvh');
const MONK = path.resolve(process.env.HOME, 'workspace/monk-form-mocap/MonkForm.bvh');
const ATTACK_REPORT = JSON.parse(fs.readFileSync(path.resolve(process.env.HOME, 'workspace/monster-mocap/attack/report.json'), 'utf8'));
const MONK_REPORT = JSON.parse(fs.readFileSync(path.resolve(process.env.HOME, 'workspace/monk-form-mocap/report.json'), 'utf8'));

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- metadata mẫu ----------
check('meta: 5 clip mẫu', CLIP_META.length === 5, CLIP_META.map((c) => c.id).join(','));
const attackMeta = CLIP_META.find((c) => c.id === 'attack');
check('meta attack khớp report.json (144 frame, 3 cờ)',
  attackMeta.frames === ATTACK_REPORT.frames_total && attackMeta.audit_flag_count === ATTACK_REPORT.audit_flag_count,
  `${attackMeta.frames} frame, ${attackMeta.audit_flag_count} cờ`);

// ---------- parse + audit attack ----------
const attack = parseBVHRaw(fs.readFileSync(ATTACK, 'utf8'), 'MonsterAttack.bvh');
check('parse attack: 31 khớp, 144 frame, 24 fps',
  attack.joints.length === 31 && attack.frames.length === 144 && Math.abs(attack.fps - 24) < 0.01,
  `${attack.joints.length} khớp, ${attack.frames.length} frame, fps ${attack.fps.toFixed(2)}`);
const attackAudit = auditClip(attack);
check('audit attack: đúng 3 cờ wrist_L frame 69/71/72',
  attackAudit.audit_flag_count === 3
  && attackAudit.audit_flags.map((f) => f.frame).join(',') === '69,71,72'
  && attackAudit.audit_flags.every((f) => f.joint === 'wrist_L'),
  JSON.stringify(attackAudit.audit_flags.map((f) => [f.frame, f.joint, f.value_deg])));
check('audit attack: 0 spike, 0 frame mất',
  attackAudit.angular_spike_count === 0 && attackAudit.frames_missing === 0,
  `spike ${attackAudit.angular_spike_count}, mất ${attackAudit.frames_missing}`);
check('audit attack: meanStep đo được > 0',
  attackAudit.mean_abs_angular_step_all_deg > 0,
  `${attackAudit.mean_abs_angular_step_all_deg}°/frame (report.json: ${ATTACK_REPORT.mean_abs_angular_step_all_deg} — khác định nghĩa quat, xem ghi chú)`);

// ---------- parse + audit monk ----------
const monk = parseBVHRaw(fs.readFileSync(MONK, 'utf8'), 'MonkForm.bvh');
check('parse monk: 31 khớp, 240 frame',
  monk.joints.length === 31 && monk.frames.length === 240,
  `${monk.joints.length} khớp, ${monk.frames.length} frame`);
const monkAudit = auditClip(monk);
check('audit monk: có cờ cổ tay + cổ chân (như report.json)',
  monkAudit.audit_flag_count > 0
  && monkAudit.audit_flags.some((f) => f.joint === 'wrist_R')
  && monkAudit.audit_flags.some((f) => f.joint.startsWith('ankle')),
  `${monkAudit.audit_flag_count} cờ (report.json trên landmark: ${MONK_REPORT.audit_flag_count} — lệch do đo trên vị trí khớp BVH, xem ghi chú)`);
check('audit monk: cờ report.json 146 wrist_R nằm trong cờ BVH',
  monkAudit.audit_flags.some((f) => f.frame === 146 && f.joint === 'wrist_R'),
  'frame 146 wrist_R có trong danh sách');

// ---------- Savitzky-Golay ----------
const coeffs7 = savgolCoefficients(7, 2);
check('savgol w7p2: hệ số đúng chuẩn [-2,3,6,7,6,3,-2]/21, tổng = 1',
  approx(coeffs7.reduce((a, b) => a + b, 0), 1, 1e-9)
  && approx(coeffs7[3], 7 / 21, 1e-9) && approx(coeffs7[0], -2 / 21, 1e-9),
  coeffs7.map((v) => +v.toFixed(4)).join(','));
check('savgol: giữ nguyên hằng số và tuyến tính',
  savgolSmooth1D([5, 5, 5, 5, 5, 5, 5, 5, 5]).every((v) => approx(v, 5, 1e-9))
  && savgolSmooth1D([0, 1, 2, 3, 4, 5, 6, 7, 8]).every((v, i) => approx(v, i, 1e-9)),
  'hằng + tuyến tính giữ nguyên');

// ---------- unwrap + quat ----------
check('unwrap: 170 -> -170 thành 170 -> 190 (không nhảy 340°)',
  JSON.stringify(unwrapEulerSeries([170, -170, -160])) === JSON.stringify([170, 190, 200]),
  JSON.stringify(unwrapEulerSeries([170, -170, -160])));
{
  const e = [30, -45, 120];
  const back = quatToEulerZXY(eulerZXYToQuat(e));
  const wrap = (v) => ((v + 180) % 360 + 360) % 360 - 180;
  check('quat round-trip Euler ZXY -> quat -> Euler',
    back.every((v, i) => approx(wrap(v - e[i]), 0, 0.01)),
    `[${back.map((v) => +v.toFixed(2))}] vs [${e}]`);
  const q0 = eulerZXYToQuat([0, 0, 0]);
  const q1 = eulerZXYToQuat([0, 0, 90]);
  const mid = quatSlerp(q0, q1, 0.5);
  const midE = quatToEulerZXY(mid);
  check('slerp về identity: 0.5 của xoay 90° z ≈ 45°',
    approx(wrap(midE[2] - 45), 0, 0.5), `z=${midE[2].toFixed(2)}°`);
}

// ---------- nội suy frame mất (tổng hợp) ----------
{
  const c = cloneClip(attack);
  c.frames[10].euler.LeftHand = [NaN, NaN, NaN];
  c.frames[10].rootPos = [NaN, NaN, NaN];
  c.missingFrames = [10];
  const r = interpolateMissingFrames(c);
  check('nội suy: frame 10 NaN được lấp, không còn frame mất',
    r.changed === 1 && c.missingFrames.length === 0 && c.frames[10].euler.LeftHand.every(Number.isFinite),
    `filled ${r.filled}`);
}

// ---------- spike (tổng hợp: nhảy xoay dai dẳng tại frame 50) ----------
{
  const c = cloneClip(attack);
  for (let f = 50; f < c.frames.length; f++) c.frames[f].euler.LeftHand[2] += 40;
  const a = auditClip(c);
  check('spike: nhảy xoay 40° dai dẳng tại frame 50 bị bắt',
    a.angular_spike_flags.some((s) => s.frame === 50 && s.joint === 'LeftHand'),
    JSON.stringify(a.angular_spike_flags.slice(0, 3)));
}

// ---------- kế hoạch ----------
{
  const plan = buildPlan(attackAudit, attack);
  check('plan attack: có bước kẹp giới hạn, không có bước nội suy (0 frame mất)',
    plan.some((s) => s.id === 'clamp-limits') && !plan.some((s) => s.id === 'interpolate'),
    plan.map((s) => s.id).join(','));
}

// ---------- vòng lặp sửa attack ----------
const fixedAttack = await autoFixClip(attack, { maxRounds: MAX_ROUNDS });
check('fix attack: hết cờ (3 -> 0)',
  fixedAttack.fixed && fixedAttack.after.audit_flag_count === 0,
  `${fixedAttack.before.audit_flag_count} -> ${fixedAttack.after.audit_flag_count}, ${fixedAttack.rounds} vòng`);
check('fix attack: bước góc không tăng',
  fixedAttack.after.mean_abs_angular_step_all_deg <= fixedAttack.before.mean_abs_angular_step_all_deg,
  `${fixedAttack.before.mean_abs_angular_step_all_deg} -> ${fixedAttack.after.mean_abs_angular_step_all_deg}°/frame`);
check('fix attack: không còn phần chưa sửa được',
  fixedAttack.unfixable.length === 0, `${fixedAttack.unfixable.length} mục`);

// ---------- vòng lặp sửa monk ----------
const fixedMonk = await autoFixClip(monk, { maxRounds: MAX_ROUNDS });
check('fix monk: hết cờ',
  fixedMonk.fixed && fixedMonk.after.audit_flag_count === 0,
  `${fixedMonk.before.audit_flag_count} -> ${fixedMonk.after.audit_flag_count}, ${fixedMonk.rounds} vòng`);
check('fix monk: bước góc không tăng',
  fixedMonk.after.mean_abs_angular_step_all_deg <= fixedMonk.before.mean_abs_angular_step_all_deg,
  `${fixedMonk.before.mean_abs_angular_step_all_deg} -> ${fixedMonk.after.mean_abs_angular_step_all_deg}°/frame`);

// ---------- hủy thật ----------
{
  const ac = new AbortController();
  ac.abort();
  const cancelled = await autoFixClip(attack, { signal: ac.signal });
  check('cancel: signal đã abort thì dừng ngay, cancelled=true',
    cancelled.cancelled === true && cancelled.rounds === 0, `cancelled=${cancelled.cancelled}, rounds=${cancelled.rounds}`);
}

// ---------- xuất BVH + parse lại ----------
{
  const { joints, frames } = toBVHFrames(fixedAttack.clip);
  const out = buildBVH(joints, frames, { dt: fixedAttack.clip.frameTime });
  check('export BVH: buildBVH ra 144 frame, 31 khớp',
    out.frames === 144 && out.joints === 31, `${out.frames} frame, ${out.joints} khớp, ${out.channels} channel`);
  const reparsed = parseBVH(out.text, 'fixed.bvh');
  check('export BVH: parse lại được (31 bones, 144 frame)',
    reparsed.parsed.sourceBones.length === 31 && reparsed.parsed.animations[0].tracks[0].times.length === 144,
    `${reparsed.parsed.sourceBones.length} bones, ${reparsed.parsed.animations[0].tracks[0].times.length} frame`);
}

// ---------- báo cáo + Rigbiendang adapter ----------
{
  const rep = buildReportJson(fixedAttack.clip, fixedAttack.after, { clipName: 'MonsterAttack-fixed' });
  check('report.json: đủ trường report.json',
    rep.frames_total === 144 && rep.audit_flag_count === 0 && Array.isArray(rep.audit_flags)
    && typeof rep.mean_abs_angular_step_all_deg === 'number' && rep.clip === 'MonsterAttack-fixed',
    `frames_total=${rep.frames_total}, flags=${rep.audit_flag_count}`);
  const poses = rigbiendangPoses(attack, 71);
  check('rigbiendang adapter: current/rest đủ 31 khớp tại frame lỗi',
    poses && Object.keys(poses.current).length === 31 && poses.frame === 71,
    `${Object.keys(poses.current).length} khớp`);
  check('LIMITS: đúng giá trị pipeline (wrist [0,75], ankle [55,145])',
    JSON.stringify(LIMITS.wrist_L) === '[0,75]' && JSON.stringify(LIMITS.ankle_L) === '[55,145]',
    `wrist ${LIMITS.wrist_L}, ankle ${LIMITS.ankle_L}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  attack: { flagsBefore: fixedAttack.before.audit_flag_count, flagsAfter: fixedAttack.after.audit_flag_count, rounds: fixedAttack.rounds, meanStepBefore: fixedAttack.before.mean_abs_angular_step_all_deg, meanStepAfter: fixedAttack.after.mean_abs_angular_step_all_deg, fixed: fixedAttack.fixed },
  monk: { flagsBefore: fixedMonk.before.audit_flag_count, flagsAfter: fixedMonk.after.audit_flag_count, rounds: fixedMonk.rounds, meanStepBefore: fixedMonk.before.mean_abs_angular_step_all_deg, meanStepAfter: fixedMonk.after.mean_abs_angular_step_all_deg, fixed: fixedMonk.fixed },
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
