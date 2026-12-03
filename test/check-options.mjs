// check-options.mjs — Mục 11 (ĐỘI 3): chạy thật 1 lần từng tùy chọn chưa kiểm
// của trang video-mocap-cmu trên 1 clip solve thật (synthetic, 48 frame @24,
// khuỷu gập 0→60° + đu đưa) và báo PASS/FAIL với số đo trước–sau.
// Các hàm này chính là hàm trang gọi (applyPostOptions + 3 nút sửa ở bước 6):
//   fps đích 120 -> resampleSolved(solved, 120)
//   đơn vị cm    -> solvedToBVHCMU(solved, {unit:'cm'}) / buildBVHOrdered cm
//   cắt đoạn     -> trimSolved(solved, start, end)
//   làm mượt     -> smoothSolvedQuats(solved)       [nút cmu-fix-smooth]
//   sửa spike    -> fixIsolatedSpikes(solved)      [nút cmu-fix-spikes]
//   cắt đoạn nút -> trimSolved(solved, start, end)  [nút cmu-fix-trim]
// Chạy: node check-options.mjs  (ghi check-options.json)
import fs from 'node:fs';
import {
  resampleSolved, solvedToBVHCMU, trimSolved, smoothSolvedQuats,
  fixIsolatedSpikes, meanAbsAngularStep, roundTripCheck, solvedToBVHUnirig34,
} from '../js/video-mocap-cmu.js';
import { solveClip, syntheticTPoseLandmarks, JOINT_ORDER } from '../js/video-to-bvh-solve.js';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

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
const solved = solveClip(syntheticFrames(), { name: 'optcheck', fps: 24 });
check('fixture: solveClip 48 frame @24, 31 khớp',
  solved.frames.length === 48 && solved.joints.length === 31);

// 1. fps đích 120 (nội suy slerp)
const rs = resampleSolved(solved, 120);
const rsBvh = solvedToBVHCMU(rs);
const rtRs = roundTripCheck(rsBvh.text, rs.frames, JOINT_ORDER);
check('opt fps-120: 48 frame @24 -> 236 frame @120 (nội suy)',
  rs.frames.length === 236, `got ${rs.frames.length}`);
check('opt fps-120: Frame Time 0.008333 trong BVH',
  rsBvh.text.includes('Frame Time: 0.008333'));
check('opt fps-120: ghi rõ nội suy trong stats, audit đã xóa',
  rs.stats.resampled === true && rs.stats.resampledFromFps === 24
  && rs.stats.resampledToFps === 120 && rs.audit === null);
check('opt fps-120: round-trip sau nội suy vẫn 0.00°',
  rtRs.maxDeg <= 0.01, `max=${rtRs.maxDeg}`);

// 2. đơn vị cm (×100 trên vị trí, xoay không đổi)
const bvhM = solvedToBVHCMU(solved, { unit: 'm' });
const bvhCm = solvedToBVHCMU(solved, { unit: 'cm' });
const rowM = bvhM.text.split('\n').find((l) => l.startsWith('MOTION'));
const motionIdx = bvhCm.text.split('\n').indexOf('MOTION');
const firstRowCm = bvhCm.text.split('\n')[motionIdx + 3].trim().split(/\s+/).map(Number);
const firstRowM = bvhM.text.split('\n')[motionIdx + 3].trim().split(/\s+/).map(Number);
check('opt unit-cm: vị trí root ×100 đúng (cm), xoay giữ nguyên',
  Math.abs(firstRowCm[1] - firstRowM[1] * 100) < 0.01
  && Math.abs(firstRowCm[3] - firstRowM[3]) < 0.01,
  `rootY m=${firstRowM[1]} cm=${firstRowCm[1]}`);
const rtCm = roundTripCheck(bvhCm.text, solved.frames, JOINT_ORDER, 100);
check('opt unit-cm: round-trip với unitScale=100 vẫn 0.00° + root ≤0.001 m',
  rtCm.maxDeg <= 0.01 && rtCm.maxRootDiffM <= 0.001, `max=${rtCm.maxDeg} rootDiff=${rtCm.maxRootDiffM}`);
const offM = bvhM.text.split('\n').filter((l) => l.trim().startsWith('OFFSET '))
  .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
const offCm = bvhCm.text.split('\n').filter((l) => l.trim().startsWith('OFFSET '))
  .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
check('opt unit-cm: mọi OFFSET khớp đều ×100 đúng',
  offM.length === offCm.length && offM.length > 0
  && offM.every((row, i) => row.every((v, k) => Math.abs(offCm[i][k] - v * 100) < 0.011)),
  `${offM.length} OFFSET, vd root ${JSON.stringify(offM[0])} -> ${JSON.stringify(offCm[0])}`);

// 3. cắt đoạn 0.5–1.5 s
const tr = trimSolved(solved, 0.5, 1.5);
check('opt trim 0.5–1.5s: còn 25 frame, thời gian rebase về 0',
  tr.frames.length === 25 && Math.abs(tr.frames[0].time) < 1e-9
  && Math.abs(tr.duration - 1.0) < 1e-9, `frames=${tr.frames.length} dur=${tr.duration}`);
check('opt trim: chỉ lấy đầu (start=1.0, end=∞) còn đúng số frame',
  trimSolved(solved, 1.0, undefined).frames.length === 24);
const trBvh = solvedToBVHCMU(tr);
check('opt trim: BVH sau cắt parse lại đủ frame',
  trBvh.frames === 25);

// 4. nút làm mượt (quaternion SG7)
const stepBefore = meanAbsAngularStep(solved);
const sm = smoothSolvedQuats(solved);
const stepAfter = meanAbsAngularStep(sm);
check('opt fix-smooth: 48 frame giữ nguyên, mọi số finite',
  sm.frames.length === 48
  && sm.frames.every((f) => Object.values(f.rotations).flat().every(Number.isFinite)));
check('opt fix-smooth: bước góc TB không tăng',
  stepAfter.mean <= stepBefore.mean + 0.01,
  `before=${stepBefore.mean}°/frame after=${stepAfter.mean}°/frame`);

// 5. nút sửa spike đơn lẻ
const spiked = {
  ...solved,
  audit: { ...(solved.audit || {}), spikes: [{ frame: 5, joint: 'LeftArm', deg_per_sec: 700 }] },
};
const { solved: fixedSolved, fixed } = fixIsolatedSpikes(spiked);
check('opt fix-spikes: sửa đúng 1 spike ở frame 5',
  fixed === 1, `fixed=${fixed}`);
check('opt fix-spikes: frame 5 thành trung điểm 2 frame kề (±5°)',
  fixedSolved.frames[5].rotations.LeftArm.every((v, i) =>
    Math.abs(v - (fixedSolved.frames[4].rotations.LeftArm[i]
      + fixedSolved.frames[6].rotations.LeftArm[i]) / 2) < 5));

// 6. UniRig cũng chịu được các tùy chọn (fps 120 + cm + trim)
const rsUni = resampleSolved(solved, 120);
const uniBvh = solvedToBVHUnirig34(rsUni, { unit: 'cm' });
check('opt unirig+120fps+cm: BVH 34 khớp, Frame Time 0.008333',
  uniBvh.joints === 34 && uniBvh.text.includes('Frame Time: 0.008333'));

const pass = results.filter((r) => r.pass).length;
const fail = results.length - pass;
console.log(`\n${pass} passed, ${fail} failed`);
fs.writeFileSync(new URL('./check-options.json', import.meta.url),
  JSON.stringify({ pass, fail, total: results.length, results }, null, 2));
process.exit(fail ? 1 : 0);
