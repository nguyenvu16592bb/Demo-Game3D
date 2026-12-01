// test-ik-blend.js — Node tests cho js/ik-blend.js (IK/FK blend mượt).
// Run: node test/test-ik-blend.js
// Writes test-ik-blend.json next to this file.
// Dòng tổng kết cuối: "N PASS / 0 FAIL".
// Ngưỡng giật: 2° trong 1 khung hình ở 30 fps (BLEND_MAX_JUMP_DEG_PER_FRAME).
// Số thật dùng trong test: chênh lệch đùi FK<->IK lớn nhất 20.52° đo trên
// clip Run boss1 (xem ~/workspace/ik-expansion-test/footlock-blend/
// measurements.json) — chuyển 0.5 s smoothstep VƯỢT ngưỡng 2° (2.05°),
// cần tối thiểu 16 khung (0.533 s).
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  easeValue, blendWeightAt, blendWeights, blendAngles, blendAnglesSequence,
  measureBlendJump, requiredBlendFrames, requiredBlendDuration,
  checkBlend, blendTransition, BLEND_MAX_JUMP_DEG_PER_FRAME,
} from '../js/ik-blend.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- (a) ease ----------
check('a1: smoothstep endpoints are 0 and 1', easeValue('smoothstep', 0) === 0 && easeValue('smoothstep', 1) === 1);
check('a2: smoothstep(0.5) = 0.5', approx(easeValue('smoothstep', 0.5), 0.5));
check('a3: linear ease is the identity', approx(easeValue('linear', 0.25), 0.25) && approx(easeValue('linear', 0.75), 0.75));
check('a4: easeInOutCubic(0.5) = 0.5', approx(easeValue('easeInOutCubic', 0.5), 0.5));
check('a5: ease clamps u outside [0, 1]', easeValue('smoothstep', -1) === 0 && easeValue('smoothstep', 2) === 1);
check('a6: unknown ease falls back to smoothstep', approx(easeValue('nope', 0.5), 0.5));

// ---------- (b) weights over time ----------
{
  const w = blendWeights({ from: 0, to: 1, duration: 0.5, fps: 30, ease: 'smoothstep' });
  check('b1: 0.5 s @30 fps yields 16 samples (frames 0..15)', w.length === 16 && w[0].frame === 0 && w[15].frame === 15, `n=${w.length}`);
  check('b2: first weight = from, last weight = to', w[0].weight === 0 && w[15].weight === 1);
  check('b3: smoothstep weights are monotonic increasing', w.every((s, i) => i === 0 || s.weight >= w[i - 1].weight));
  check('b4: middle weight is ~0.5 (smoothstep is symmetric)', Math.abs(w[8].weight - 0.5) < 0.08, `w[8]=${w[8].weight}`);
  const w2 = blendWeights({ from: 1, to: 0, duration: 0.5, fps: 30 });
  check('b5: IK->FK weights run 1 -> 0', w2[0].weight === 1 && w2[15].weight === 0);
  check('b6: blendWeightAt at the midpoint of a 1 s transition is 0.5', approx(blendWeightAt(0.5, { duration: 1, from: 0, to: 1 }), 0.5));
  check('b7: blendWeightAt before start clamps to from', blendWeightAt(-1, { duration: 1, from: 0.2, to: 0.8 }) === 0.2);
  let threw = false;
  try { blendWeights({ duration: 0 }); } catch { threw = true; }
  check('b8: zero duration throws', threw);
}

// ---------- (c) angle blending ----------
check('c1: weight 0 returns the FK angles', JSON.stringify(blendAngles([10, 20, 30], [40, 50, 60], 0)) === JSON.stringify([10, 20, 30]));
check('c2: weight 1 returns the IK angles', JSON.stringify(blendAngles([10, 20, 30], [40, 50, 60], 1)) === JSON.stringify([40, 50, 60]));
check('c3: weight 0.5 is the midpoint', JSON.stringify(blendAngles([10, 20, 30], [40, 50, 60], 0.5)) === JSON.stringify([25, 35, 45]));
check('c4: blending takes the short arc across +-180 (170 -> -170 passes through 180, not 0)',
  approx(blendAngles([170], [-170], 0.5)[0], 180), `got ${blendAngles([170], [-170], 0.5)[0]}`);
check('c5: weight clamps outside [0, 1]', JSON.stringify(blendAngles([10], [40], 2)) === JSON.stringify([40]));
{
  let threw = false;
  try { blendAngles([10, 20], [40], 0.5); } catch { threw = true; }
  check('c6: mismatched angle arrays throw', threw);
}

// ---------- (d) jump measurement ----------
{
  const seq = blendAnglesSequence([0, 0], [30, 0], blendWeights({ duration: 0.5, fps: 30, ease: 'linear' }));
  const j = measureBlendJump(seq);
  check('d1: linear 30 deg over 15 frames jumps exactly 2.0 deg/frame', j.ok && approx(j.maxJumpDeg, 2.0, 0.01), `maxJump=${j.maxJumpDeg}`);
  const seq2 = blendAnglesSequence([0], [0], blendWeights({ duration: 0.5, fps: 30 }));
  const j2 = measureBlendJump(seq2);
  check('d2: identical FK/IK angles never jump', j2.ok && j2.maxJumpDeg === 0);
  const j3 = measureBlendJump([{ frame: 0, angles: [0] }]);
  check('d3: a single frame cannot be measured for jump', j3.ok === false);
  const seq4 = blendAnglesSequence([0, 0, 0], [10, 20, 5], blendWeights({ duration: 0.5, fps: 30, ease: 'smoothstep' }));
  const j4 = measureBlendJump(seq4);
  check('d4: worst joint is the one with the largest diff (joint 1, 20 deg)', j4.worstJoint === 1, `worstJoint=${j4.worstJoint} maxJump=${j4.maxJumpDeg}`);
}

// ---------- (e) required frames / duration ----------
check('e1: 30 deg smoothstep needs 23 frames at 2 deg/frame (30*1.5/2 = 22.5 -> 23)', requiredBlendFrames(30, 2, 'smoothstep') === 23);
check('e2: 30 deg linear needs 15 frames at 2 deg/frame', requiredBlendFrames(30, 2, 'linear') === 15);
check('e3: 0 deg diff needs 1 frame', requiredBlendFrames(0, 2, 'smoothstep') === 1);
check('e4: required duration for 20.52 deg smoothstep @30fps is 0.533 s (16 frames)', approx(requiredBlendDuration(20.52, 2, 'smoothstep', 30), 16 / 30, 0.001), `got ${requiredBlendDuration(20.52, 2, 'smoothstep', 30)}`);
check('e5: the 2 deg/frame limit constant is 2', BLEND_MAX_JUMP_DEG_PER_FRAME === 2);

// ---------- (f) real-diff checkBlend: 20.52 deg from boss1 Run ----------
// FK angles [0,0,0] vs IK angles [20.52, 12.31, 6.16] (tỉ lệ từ chênh đùi
// thật: khớp chính 20.52°, khớp phụ 60% / 30%).
{
  const fk = [0, 0, 0], ik = [20.52, 12.31, 6.16];
  const short = checkBlend(fk, ik, { duration: 0.5, fps: 30, ease: 'smoothstep', from: 0, to: 1 });
  check('f1: FK->IK in 0.5 s smoothstep EXCEEDS the 2 deg/frame limit (2.05 deg)', short.ok === false && approx(short.maxJumpDeg, 2.05, 0.01), `maxJump=${short.maxJumpDeg} ok=${short.ok}`);
  check('f2: the 0.5 s check reports 16 required frames', short.requiredFrames === 16, `requiredFrames=${short.requiredFrames}`);
  const rev = checkBlend(ik, fk, { duration: 0.5, fps: 30, ease: 'smoothstep', from: 1, to: 0 });
  check('f3: IK->FK in 0.5 s exceeds the limit by the same amount (symmetric)', rev.ok === false && approx(rev.maxJumpDeg, 2.05, 0.01), `maxJump=${rev.maxJumpDeg}`);
  const long = checkBlend(fk, ik, { duration: 16 / 30, fps: 30, ease: 'smoothstep', from: 0, to: 1 });
  check('f4: FK->IK in 16 frames (0.533 s) PASSES the 2 deg/frame limit', long.ok === true && long.maxJumpDeg <= 2, `maxJump=${long.maxJumpDeg}`);
  const longRev = checkBlend(ik, fk, { duration: 16 / 30, fps: 30, ease: 'smoothstep', from: 1, to: 0 });
  check('f5: IK->FK in 16 frames PASSES too', longRev.ok === true && longRev.maxJumpDeg <= 2, `maxJump=${longRev.maxJumpDeg}`);
  const small = checkBlend([0, 0, 0], [5, 3, 1], { duration: 0.5, fps: 30, ease: 'smoothstep' });
  check('f6: a small 5 deg diff passes in 0.5 s', small.ok === true && small.maxJumpDeg <= 2, `maxJump=${small.maxJumpDeg}`);
  const tr = blendTransition(fk, ik, { duration: 16 / 30, fps: 30, ease: 'smoothstep' });
  check('f7: blendTransition returns the full sequence, first=FK last=IK', tr.ok === true && tr.sequence.length === tr.weights.length
    && JSON.stringify(tr.sequence[0].angles) === JSON.stringify([0, 0, 0])
    && JSON.stringify(tr.sequence[tr.sequence.length - 1].angles) === JSON.stringify([20.52, 12.31, 6.16]),
    `frames=${tr.sequence.length}`);
  const lin = checkBlend(fk, ik, { duration: 0.5, fps: 30, ease: 'linear' });
  check('f8: linear 0.5 s also passes for 20.52 deg (max slope 1.0 -> 1.37 deg/frame)', lin.ok === true && lin.maxJumpDeg <= 2, `maxJump=${lin.maxJumpDeg}`);
}

console.log(`${pass} PASS / ${fail} FAIL`);
writeFileSync(join(__dirname, 'test-ik-blend.json'),
  JSON.stringify({ pass, fail, failed }, null, 2) + '\n');
if (fail) process.exitCode = 1;
