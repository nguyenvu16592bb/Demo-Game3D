// test-fix2-v4.mjs — test Node cho các hàm mới của vòng Fix2 (Lỗi 4 v4 +
// hàm đích của Lỗi 5), chạy trên BVH thật + file Tripo thật.
//   node test-fix2-v4.mjs   (trong ~/workspace/.shot-mocapcmu-fix2/team2/)
// Dữ liệu: source-cmu31.bvh (video múa quyền 10 s, 241 frame) +
// tripo-base-verify.glb (baseline 5 clip, 65 xương mixamorig:*).
// Số kỳ vọng lấy từ vòng chạy v4 thật (run-retarget-node-v4.mjs).
import fs from 'node:fs';
import {
  fixTemplateRestOffsets, lockFeetIK, fixHandBodyPenetration,
  solvedToMixamo65Frames, smoothSolvedQuats,
  targetRestFromGLBNodes, targetRestWorldQuats, targetRestAbsPositions,
  retargetRestAware, retargetWorlds, measureHinges, alignHingeAxes,
  measureWristTwist, centerWristTwist, lockFeetTargetIK,
  measureHandBodyPenetrationTarget, fixHandBodyPenetrationTarget,
  fkJointPositions, fkWorldQuats,
} from '../js/video-mocap-cmu.js';
import { quatMultiply, quatInverse, quatApply, quatNormalize, quatToEulerXYZ } from '../js/clip-tracks.js';
import { parseBVHToSolved } from './bvh-to-solved.mjs';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const axisAngle = (ax, deg) => {
  const r = (deg * Math.PI) / 180 / 2, s = Math.sin(r);
  return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(r)];
};
const angleDeg = (a, b) => {
  const d = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / ((vlen(a) * vlen(b)) || 1)));
  return (Math.acos(d) * 180) / Math.PI;
};
function topo(joints) {
  const parent = new Map(joints.map((j) => [j.name, j.parent]));
  const out = [], seen = new Set();
  const visit = (n) => {
    if (seen.has(n)) return;
    seen.add(n);
    const p = parent.get(n);
    if (p && parent.has(p)) visit(p);
    out.push(joints.find((j) => j.name === n));
  };
  joints.forEach((j) => visit(j.name));
  return out;
}

// ---------- dữ liệu thật (đúng thứ tự run-retarget-node-v4.mjs) ----------
const solved0 = parseBVHToSolved('./fix2-source-cmu31.bvh');
const solvedFixed = fixTemplateRestOffsets(solved0).solved;
const solvedSmooth = smoothSolvedQuats(solvedFixed);
const solved = fixHandBodyPenetration(lockFeetIK(solvedSmooth).solved).solved;
const glbBuf = fs.readFileSync('./fix2-tripo-base-verify.glb');
const jsonLen = glbBuf.readUInt32LE(12);
const glbJson = JSON.parse(glbBuf.subarray(20, 20 + jsonLen).toString('utf8'));
const targetRest = targetRestFromGLBNodes(glbJson.nodes);
check('đích Tripo: 65 xương, hipHeight 0,3099 m', targetRest.joints.length === 65
  && Math.abs(targetRest.hipHeightM - 0.30994) < 0.001, `hip=${targetRest.hipHeightM}`);

// ---------- 1. targetRestAbsPositions khớp _joint_worlds của bộ test ----------
const absPos = targetRestAbsPositions(targetRest);
const close = (a, b, tol = 0.002) => vlen(vsub(a, b)) < tol;
check('absPos mắt cá L = (-0,014, 0,049, -0,072)', close(absPos.get('mixamorig:LeftFoot'), [-0.014, 0.049, -0.072]), JSON.stringify([...absPos.get('mixamorig:LeftFoot')].map((x) => +x.toFixed(3))));
check('absPos đùi L = (0,002, 0,248, -0,088)', close(absPos.get('mixamorig:LeftUpLeg'), [0.002, 0.248, -0.088]));
check('absPos Spine1 = (0,010, 0,400, -0,002)', close(absPos.get('mixamorig:Spine1'), [0.01, 0.4, -0.002]));
const Q = targetRestWorldQuats(targetRest);
check('quat rest Hips = identity [x,y,z,w]', JSON.stringify([...Q.get('mixamorig:Hips')].map((x) => +x.toFixed(4))) === JSON.stringify([0, 0, 0, 1]));

// ---------- 2. retargetRestAware: giữ hướng xương nguồn ----------
const mix = solvedToMixamo65Frames(solved);
const ret = retargetRestAware(mix, mix.joints, targetRest);
check('retarget v2: 65 khớp, 241 frame, rootScale 0,3634', ret.frames.length === 241
  && ret.report.jointsRetargeted === 65 && Math.abs(ret.report.rootScale - 0.3634) < 0.001
  && ret.report.missingInTarget.length === 0, JSON.stringify(ret.report));
const rootYs = ret.frames.map((f) => f.rootPos[1]);
check('rootPos Y sau scale: [0,232, 0,310] m', Math.min(...rootYs) > 0.23 && Math.max(...rootYs) < 0.311,
  `[${Math.min(...rootYs).toFixed(3)}, ${Math.max(...rootYs).toFixed(3)}]`);
// v2 giữ XOAY-TỪ-NGHỈ: bất biến đúng là W^T_j = W^S_j @ Q_j (world quat
// của đích = world quat nguồn nhân rest quat đích). (Góc xoay local
// KHÔNG phải bất biến — local^T = Q_cha⁻¹ @ R^S @ Q_con chỉ là liên hợp
// khi Q_cha = Q_con; góc giữa hướng xương động và hướng nghỉ cũng không
// phải bất biến vì nó phụ thuộc hướng nghỉ, T-pose vs A-pose.)
const quatAngleBetween = (a, b) => {
  const d = Math.max(-1, Math.min(1, Math.abs(
    quatNormalize(a)[0] * quatNormalize(b)[0] + quatNormalize(a)[1] * quatNormalize(b)[1]
    + quatNormalize(a)[2] * quatNormalize(b)[2] + quatNormalize(a)[3] * quatNormalize(b)[3])));
  return (2 * Math.acos(d) * 180) / Math.PI;
};
let maxWorldErr = 0;
for (let fi = 0; fi < ret.frames.length; fi += 12) {
  const WS = fkWorldQuats(mix.joints, mix.frames[fi]).world;
  const WT = retargetWorlds(ret, ret.frames[fi]).world;
  for (const j of mix.joints) {
    const expect = quatNormalize(quatMultiply(WS.get(j.name), Q.get(j.name)));
    maxWorldErr = Math.max(maxWorldErr, quatAngleBetween(WT.get(j.name), expect));
  }
}
check('v2: W^T = W^S @ Q (world quat, < 1°)', maxWorldErr < 1, `max ${maxWorldErr.toFixed(4)}°`);

// Chuỗi v4 đầy đủ (đúng thứ tự run-retarget-node-v4.mjs):
// retarget → centerWristTwist → lockFeetTargetIK → alignHingeAxes → fixHandBodyPenetrationTarget.
const tw0 = centerWristTwist(ret, targetRest);
const lk0 = lockFeetTargetIK(tw0.retargeted, targetRest);
const al0 = alignHingeAxes(lk0.retargeted, targetRest);
const dep0 = fixHandBodyPenetrationTarget(al0.retargeted, targetRest, { torsoRadiusM: 0.11, wristRadiusM: 0.03, marginM: 0.02 });
const retV4 = dep0.retargeted;

// ---------- 3. alignHingeAxes: hyper về 0, hướng xương không đổi ----------
const hBefore = measureHinges(lk0.retargeted, targetRest);
check('trước căn: khuỷu L hyper > 25° (lỗi thật)', hBefore['khuỷu L'].hyper > 25, `hyper=${hBefore['khuỷu L'].hyper.toFixed(1)}°`);
const hAfter = measureHinges(al0.retargeted, targetRest);
check('sau căn: hyper = 0 cả 4 hinge', ['khuỷu L', 'khuỷu R', 'gối L', 'gối R'].every((h) => hAfter[h].hyper === 0),
  JSON.stringify(Object.fromEntries(Object.entries(hAfter).map(([k, v]) => [k, v.hyper]))));
check('sau căn: phiMax < 60° cả 4 hinge', ['khuỷu L', 'khuỷu R', 'gối L', 'gối R'].every((h) => hAfter[h].phiMax < 60),
  JSON.stringify(Object.fromEntries(Object.entries(hAfter).map(([k, v]) => [k, +v.phiMax.toFixed(1)]))));
// Hướng xương trên (đùi/cánh tay) không đổi sau căn (twist chỉ xoay quanh trục xương).
let maxUpperDirChange = 0;
for (let fi = 0; fi < ret.frames.length; fi += 24) {
  const p0 = retargetWorlds(lk0.retargeted, lk0.retargeted.frames[fi]).pos;
  const p1 = retargetWorlds(al0.retargeted, al0.retargeted.frames[fi]).pos;
  for (const [a, b] of [['LeftUpLeg', 'LeftLeg'], ['RightUpLeg', 'RightLeg'], ['LeftArm', 'LeftForeArm'], ['RightArm', 'RightForeArm']]) {
    const d0 = vnorm(vsub(p0.get(`mixamorig:${b}`), p0.get(`mixamorig:${a}`)));
    const d1 = vnorm(vsub(p1.get(`mixamorig:${b}`), p1.get(`mixamorig:${a}`)));
    maxUpperDirChange = Math.max(maxUpperDirChange, angleDeg(d0, d1));
  }
}
check('căn hinge không đổi hướng xương trên (< 0,01°)', maxUpperDirChange < 0.01, `${maxUpperDirChange.toFixed(4)}°`);

// ---------- 4. centerWristTwist: không dịch chuyển động thật, CÓ dịch quấn giả ----------
const tw = tw0;
check('twist thật: không dịch (shifts = 0)', tw.report.shifts.Left === 0 && tw.report.shifts.Right === 0);
check('twist thật: range L 106,1° / R 161,5° (đo bằng khung giải phẫu)',
  Math.abs(tw.report.before.Left.range - 106.1) < 1 && Math.abs(tw.report.before.Right.range - 161.5) < 1,
  `L=${tw.report.before.Left.range} R=${tw.report.before.Right.range}`);
// Quấn giả: +170° vào twist cẳng tay trái → series quấn ±180°, center phải dịch về 0.
function addForearmTwist(retIn, side, deg) {
  const abs = targetRestAbsPositions(targetRest);
  const fore = `mixamorig:${side}ForeArm`, hand = `mixamorig:${side}Hand`;
  const axLocal = quatApply(quatInverse(Q.get(fore)), vnorm(vsub(abs.get(hand), abs.get(fore))));
  const rot = axisAngle(axLocal, deg);
  const parentOf = new Map(retIn.joints.map((j) => [j.name, j.parent]));
  const order = topo(retIn.joints);
  const frames = retIn.frames.map((f) => {
    const { world: W } = retargetWorlds(retIn, f);
    const W2 = new Map(W);
    W2.set(fore, quatNormalize(quatMultiply(W.get(fore), rot)));
    const quats = {};
    for (const j of order) {
      const p = parentOf.get(j.name);
      const wP = p && W2.has(p) ? W2.get(p) : [0, 0, 0, 1];
      quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), W2.get(j.name) || [0, 0, 0, 1]));
    }
    return {
      time: f.time, rootPos: [...f.rootPos],
      rotations: Object.fromEntries(Object.entries(quats).map(([k, q]) => [k, quatToEulerXYZ(q)])),
      quats,
    };
  });
  return { ...retIn, frames };
}
const wrapped = addForearmTwist(ret, 'Left', 170);
const twW = measureWristTwist(wrapped, targetRest);
check('quấn giả: range đo được ≈ 360° (quấn), unwrapped ≈ 106°',
  twW.Left.range > 300 && Math.abs(twW.Left.unwrappedRange - 106.1) < 2,
  `range=${twW.Left.range} unwrapped=${twW.Left.unwrappedRange}`);
const twFixed = centerWristTwist(wrapped, targetRest);
check('quấn giả: center DỊCH (shift ≠ 0)', twFixed.report.shifts.Left !== 0, `shift=${twFixed.report.shifts.Left}`);
check('quấn giả: sau dịch range ≈ unwrapped (hết quấn), median ≈ 0',
  Math.abs(twFixed.report.after.Left.range - twFixed.report.after.Left.unwrappedRange) < 1
  && Math.abs(twFixed.report.after.Left.medianUnwrapped) < 10,
  `range=${twFixed.report.after.Left.range} median=${twFixed.report.after.Left.medianUnwrapped}`);
// FK vị trí không đổi sau center (chỉ đổi twist, bàn tay giữ hướng thế giới).
let maxPosChange = 0;
for (let fi = 0; fi < ret.frames.length; fi += 24) {
  const p0 = retargetWorlds(ret, ret.frames[fi]).pos;
  const p1 = retargetWorlds(tw.retargeted, tw.retargeted.frames[fi]).pos;
  for (const k of p0.keys()) maxPosChange = Math.max(maxPosChange, vlen(vsub(p0.get(k), p1.get(k))));
}
check('centerWristTwist không đổi FK vị trí (< 1 mm)', maxPosChange < 0.001, `${(maxPosChange * 1000).toFixed(3)} mm`);

// ---------- 5. lockFeetTargetIK (đích) ----------
const lk = lk0;
check('khóa chân đích: groundY = 0,049 m (cao mắt cá nghỉ)', lk.report.groundY === 0.049, `groundY=${lk.report.groundY}`);
check('khóa chân đích: trượt L 96→60 mm', lk.report.before['mixamorig:LeftFoot'].maxSlideMm === 96 && lk.report.after['mixamorig:LeftFoot'].maxSlideMm === 60,
  `L ${lk.report.before['mixamorig:LeftFoot'].maxSlideMm}→${lk.report.after['mixamorig:LeftFoot'].maxSlideMm}`);
check('khóa chân đích: trượt R 38→25 mm', lk.report.before['mixamorig:RightFoot'].maxSlideMm === 38 && lk.report.after['mixamorig:RightFoot'].maxSlideMm === 25,
  `R ${lk.report.before['mixamorig:RightFoot'].maxSlideMm}→${lk.report.after['mixamorig:RightFoot'].maxSlideMm}`);

// ---------- 6. gỡ xuyên ở đích ----------
const penBefore = dep0.report.before;
check('xuyên đích trước gỡ: 74 frame (30,7%), tay L, sâu 35 mm',
  penBefore.framesPenetrated === 74 && penBefore.perSide['mixamorig:LeftHand'].frames === 74
  && penBefore.perSide['mixamorig:RightHand'].frames === 0 && penBefore.maxDepthMm === 35,
  JSON.stringify(penBefore.perSide));
const dep = dep0;
check('xuyên đích sau gỡ: 0%', dep.report.after.pctFrames === 0 && dep.report.after.framesPenetrated === 0,
  `${dep.report.after.pctFrames}%`);

// ---------- 7. tích hợp: luồng v4 đầy đủ (retV4 đã xây ở trên) ----------
const hFinal = measureHinges(retV4, targetRest);
check('v4 cuối: hyper = 0 cả 4 hinge (sau gỡ xuyên)', ['khuỷu L', 'khuỷu R', 'gối L', 'gối R'].every((h) => hFinal[h].hyper === 0));
const penFinal = measureHandBodyPenetrationTarget(retV4, { torsoRadiusM: 0.11, wristRadiusM: 0.03 });
check('v4 cuối: xuyên capsule = 0%', penFinal.framesPenetrated === 0);

// ---------- 8. khóa chân + gỡ xuyên nguồn (Lỗi 5, kiểm lại số) ----------
// (dùng clip trước khi khóa nguồn — solvedSmooth — vì `solved` ở setup
// đã qua khóa chân nguồn rồi.)
const lkSrc = lockFeetIK(solvedSmooth);
check('khóa chân nguồn: L 58→39 mm, R 355→237 mm',
  lkSrc.report.before.LeftFoot.maxSlideMm === 58 && lkSrc.report.after.LeftFoot.maxSlideMm === 39
  && lkSrc.report.before.RightFoot.maxSlideMm === 355 && lkSrc.report.after.RightFoot.maxSlideMm === 237,
  `L ${lkSrc.report.before.LeftFoot.maxSlideMm}→${lkSrc.report.after.LeftFoot.maxSlideMm}, R ${lkSrc.report.before.RightFoot.maxSlideMm}→${lkSrc.report.after.RightFoot.maxSlideMm}`);
const depSrc = fixHandBodyPenetration(solved);
check('gỡ xuyên nguồn: 0% → 0% (no-op, xuyên do retarget gây ra)',
  depSrc.report.before.pctFrames === 0 && depSrc.report.after.pctFrames === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
