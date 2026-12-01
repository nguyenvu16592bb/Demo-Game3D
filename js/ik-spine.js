// ik-spine.js — IK cột sống + hông: nghiêng / cúi / ngồi.
// Pure, no THREE, no DOM. Node-importable. Chỉ toán mảng (tự có vec
// helpers nhỏ, không phụ thuộc module khác để tránh vòng import).
//
// Đầu vào: chuỗi cột sống (Hips -> ... -> Head) + vị trí 2 bàn chân.
// Đầu ra: vị trí khớp sau cúi/nghiêng/xoay, góc mỗi đốt, vị trí hông
// sau khi bù thăng bằng, và biên thăng bằng (COM có còn trong đa giác
// chân không).
//
// Cách làm:
//   - Cúi/nghiêng: phân bổ góc đều qua các đốt sống (mỗi đốt có cap
//     riêng), xoay tích lũy quanh điểm neo ở hông — đốt càng cao càng
//     xoay nhiều, tạo đường cong đều thay vì gập ở một đốt.
//   - Xoay (twist): phân bổ đều, cap nhỏ hơn (đốt sống xoay ít).
//   - Hông bù thăng bằng: khi cúi, COM dồn về trước; hông dịch ngược
//     lại (ra sau / sang bên) để hình chiếu COM xuống đất quay lại
//     trong đa giác chân. Lượng dịch bị cap; vượt cap -> báo mất thăng
//     bằng + số mm COM lệch ra ngoài, không "giả vờ" giữ được.
//   - Ngồi (squat): hông hạ thấp + cột sống cúi bù theo độ hạ; gối
//     chỉ là ƯỚC TÍNH hình học từ độ hạ hông (module này không có
//     chuỗi chân — muốn gối thật thì giải leg chain bằng js/ik-fabrik.js).
//
// Giới hạn thật (nói rõ):
//   - Chỉ xử lý vị trí + góc cong trong mặt phẳng: twist cột sống
//     KHÔNG giữ được roll từng đốt (chỉ chia đều góc, không có trục
//     đốt sống thật), và module không biết hướng mặt / xương chậu.
//   - COM là trung bình có trọng số của chuỗi cột sống + hông, KHÔNG
//     phải COM thật toàn thân (tay/chân không tính) — biên thăng bằng
//     là ước tính bảo thủ, không phải đo sinh trắc.
//   - Cúi tối đa mặc định 45°: vượt là do cap đốt sống (15°/đốt) và
//     biên thăng bằng, không phải giới hạn giải phẫu thật của từng
//     nhân vật — nhân vật khác nhau cần cap khác nhau.
//   - Ngồi: hông hạ nhưng bàn chân giữ nguyên là GIẢ ĐỊNH — chân
//     thật phải gập gối + cổ chân; số gối ước tính chỉ để tham chiếu.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l); };
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function rotVecAxis(v, axis, angleRad) {
  const k = norm(axis);
  const c = Math.cos(angleRad), s = Math.sin(angleRad);
  const d = dot(k, v);
  const cr = cross(k, v);
  return [
    v[0] * c + cr[0] * s + k[0] * d * (1 - c),
    v[1] * c + cr[1] * s + k[1] * d * (1 - c),
    v[2] * c + cr[2] * s + k[2] * d * (1 - c),
  ];
}

// Giới hạn mặc định (độ). maxTotalBendDeg là giới hạn cúi toàn cột sống.
export const SPINE_LIMITS = Object.freeze({
  maxTotalBendDeg: 45,
  maxPerSegmentDeg: 15,
  maxLeanDeg: 30,
  maxTwistDeg: 40,
  maxTwistPerSegmentDeg: 8,
  maxHipShiftM: 0.15,
});

// Phân bổ góc totalDeg qua n đốt, mỗi đốt tối đa capDeg. Trả về
// {perSegmentDeg, appliedDeg, unappliedDeg, clamped}.
// Phân bổ đều; nếu tổng cap < total thì phần dư báo unappliedDeg.
export function distributeBend(totalDeg, segmentCount, capDeg = SPINE_LIMITS.maxPerSegmentDeg) {
  if (segmentCount <= 0) return { perSegmentDeg: [], appliedDeg: 0, unappliedDeg: totalDeg, clamped: totalDeg !== 0 };
  const maxTotal = capDeg * segmentCount;
  const applied = clamp(totalDeg, -maxTotal, maxTotal);
  const each = applied / segmentCount;
  return {
    perSegmentDeg: new Array(segmentCount).fill(+each.toFixed(3)),
    appliedDeg: +applied.toFixed(3),
    unappliedDeg: +(totalDeg - applied).toFixed(3),
    clamped: Math.abs(totalDeg - applied) > 1e-9,
  };
}

// Đa giác chân (support polygon): hình chữ nhật bao 2 bàn chân trên mặt
// đất (mặt XZ), nới ra marginM mỗi phía. Trả về {minX,maxX,minZ,maxZ}.
export function supportPolygon(footL, footR, marginM = 0.05) {
  return {
    minX: Math.min(footL[0], footR[0]) - marginM,
    maxX: Math.max(footL[0], footR[0]) + marginM,
    minZ: Math.min(footL[2], footR[2]) - marginM,
    maxZ: Math.max(footL[2], footR[2]) + marginM,
  };
}

// COM ước tính: trung bình có trọng số chuỗi cột sống — hông nặng nhất,
// ngực kế, đầu nhẹ. Trả về [x,y,z].
export function estimateCOM(spinePositions) {
  const n = spinePositions.length;
  const weights = spinePositions.map((_, i) => {
    if (i === 0) return 0.35; // hông
    if (i === n - 1) return 0.08; // đầu
    return 0.57 / Math.max(n - 2, 1); // các đốt giữa chia đều
  });
  const total = weights.reduce((a, b) => a + b, 0);
  const com = [0, 0, 0];
  spinePositions.forEach((p, i) => {
    com[0] += p[0] * weights[i] / total;
    com[1] += p[1] * weights[i] / total;
    com[2] += p[2] * weights[i] / total;
  });
  return com;
}

// Kiểm tra hình chiếu COM (mặt XZ) có trong đa giác chân không.
// Trả về {balanced, outsideMm, comGround: [x,z]} — outsideMm là khoảng
// cách (mm) từ hình chiếu COM tới mép đa giác, 0 khi còn trong.
export function balanceCheck(comPos, footL, footR, marginM = 0.05) {
  const poly = supportPolygon(footL, footR, marginM);
  const gx = clamp(comPos[0], poly.minX, poly.maxX);
  const gz = clamp(comPos[2], poly.minZ, poly.maxZ);
  const dx = comPos[0] - gx, dz = comPos[2] - gz;
  const outsideMm = Math.hypot(dx, dz) * 1000;
  return {
    balanced: outsideMm <= 0.5,
    outsideMm: +outsideMm.toFixed(2),
    comGround: [+comPos[0].toFixed(4), +comPos[2].toFixed(4)],
    polygon: { minX: +poly.minX.toFixed(3), maxX: +poly.maxX.toFixed(3), minZ: +poly.minZ.toFixed(3), maxZ: +poly.maxZ.toFixed(3) },
  };
}

// Xoay tích lũy chuỗi quanh pivot (mặc định khớp hông = positions[0]):
// khớp i xoay một góc = tổng góc các đoạn dưới nó. Dùng cho cúi (trục
// ngang X khi nhân vật quay mặt +Z), nghiêng (trục dọc Z... trục trước
// +Z khi nghiêng sang bên), và xoay thân (trục dọc Y — xem twist).
function rotateChainCumulative(positions, perSegmentDeg, axis) {
  const pivot = positions[0];
  const out = [ [...pivot] ];
  let cumDeg = 0;
  for (let i = 1; i < positions.length; i++) {
    cumDeg += perSegmentDeg[i - 1] ?? 0;
    const rel = sub(positions[i], pivot);
    out.push(add(pivot, rotVecAxis(rel, axis, cumDeg * Math.PI / 180)));
  }
  return out;
}

// IK cột sống: cúi về trước bendDeg (dương = cúi, âm = ngửa), nghiêng
// sang bên leanDeg (dương = nghiêng về phía -X), quanh hông.
// spinePositions: [[x,y,z]...] Hips -> ... -> Head.
// footL/footR: vị trí bàn chân để kiểm tra + bù thăng bằng.
// opts: {caps, maxTotalBendDeg, maxLeanDeg, maxHipShiftM, balanceMarginM,
//   compensateHip=true}.
// Trả về {positions, perSegmentBendDeg, perSegmentLeanDeg, appliedBendDeg,
//   unappliedBendDeg, hipShiftM, hipShiftVec, comBefore, comAfter,
//   balanceBefore, balanceAfter}.
export function solveSpine(spinePositions, footL, footR, bendDeg = 0, leanDeg = 0, opts = {}) {
  const cap = opts.maxPerSegmentDeg ?? SPINE_LIMITS.maxPerSegmentDeg;
  const maxBend = opts.maxTotalBendDeg ?? SPINE_LIMITS.maxTotalBendDeg;
  const maxLean = opts.maxLeanDeg ?? SPINE_LIMITS.maxLeanDeg;
  const maxHipShift = opts.maxHipShiftM ?? SPINE_LIMITS.maxHipShiftM;
  const margin = opts.balanceMarginM ?? 0.05;
  const nSeg = spinePositions.length - 1;
  const bend = distributeBend(clamp(bendDeg, -maxBend, maxBend), nSeg, cap);
  const lean = distributeBend(clamp(leanDeg, -maxLean, maxLean), nSeg, cap);
  // Cúi: xoay quanh trục ngang X (nhân vật quay mặt +Z). Nghiêng: quanh
  // trục trước +Z. Hai phép xoay tích lũy áp liên tiếp.
  let bent = rotateChainCumulative(spinePositions, bend.perSegmentDeg, [1, 0, 0]);
  bent = rotateChainCumulative(bent, lean.perSegmentDeg, [0, 0, 1]);
  const comBefore = estimateCOM(spinePositions);
  let comAfter = estimateCOM(bent);
  let balanceBefore = balanceCheck(comBefore, footL, footR, margin);
  let balanceAfter = balanceCheck(comAfter, footL, footR, margin);
  // Bù hông: dịch TOÀN BỘ chuỗi (kể cả hông) ngược hướng COM lệch, tới
  // khi hình chiếu COM về trong đa giác hoặc hết cap dịch.
  let hipShiftVec = [0, 0, 0];
  if (opts.compensateHip !== false && !balanceAfter.balanced) {
    const poly = supportPolygon(footL, footR, margin);
    const cx = clamp(comAfter[0], poly.minX, poly.maxX);
    const cz = clamp(comAfter[2], poly.minZ, poly.maxZ);
    let sx = cx - comAfter[0];
    let sz = cz - comAfter[2];
    const shiftLen = Math.hypot(sx, sz);
    if (shiftLen > maxHipShift) { sx *= maxHipShift / shiftLen; sz *= maxHipShift / shiftLen; }
    hipShiftVec = [sx, 0, sz];
    bent = bent.map((p) => add(p, hipShiftVec));
    comAfter = estimateCOM(bent);
    balanceAfter = balanceCheck(comAfter, footL, footR, margin);
  }
  return {
    positions: bent.map((p) => p.map((v) => +v.toFixed(5))),
    perSegmentBendDeg: bend.perSegmentDeg,
    perSegmentLeanDeg: lean.perSegmentDeg,
    appliedBendDeg: bend.appliedDeg,
    unappliedBendDeg: +(bendDeg - bend.appliedDeg).toFixed(3),
    appliedLeanDeg: lean.appliedDeg,
    hipShiftM: +Math.hypot(hipShiftVec[0], hipShiftVec[2]).toFixed(4),
    hipShiftVec: hipShiftVec.map((v) => +v.toFixed(4)),
    comBefore: comBefore.map((v) => +v.toFixed(4)),
    comAfter: comAfter.map((v) => +v.toFixed(4)),
    balanceBefore,
    balanceAfter,
  };
}

// Xoay thân (twist): phân bổ đều qua các đốt, cap nhỏ. Không xoay vị trí
// theo trục dọc (vị trí khớp trên trục Y gần như không đổi) — trả về góc
// mỗi đốt + tổng áp dụng; vị trí giữ nguyên (nói rõ: twist là góc, không
// phải vị trí — tầng retarget phải áp góc này vào quaternion từng đốt).
export function solveSpineTwist(spinePositions, twistDeg, opts = {}) {
  const cap = opts.maxTwistPerSegmentDeg ?? SPINE_LIMITS.maxTwistPerSegmentDeg;
  const maxTwist = opts.maxTwistDeg ?? SPINE_LIMITS.maxTwistDeg;
  const nSeg = spinePositions.length - 1;
  const d = distributeBend(clamp(twistDeg, -maxTwist, maxTwist), nSeg, cap);
  return {
    perSegmentTwistDeg: d.perSegmentDeg,
    appliedTwistDeg: d.appliedDeg,
    unappliedTwistDeg: +(twistDeg - d.appliedDeg).toFixed(3),
    positions: spinePositions.map((p) => [...p]),
    note: 'twist is per-segment angle only; positions unchanged (apply to bone quaternions at retarget time)',
  };
}

// Ngồi / squat: hông hạ dropM, cột sống cúi bù để giữ thăng bằng.
// Trả về như solveSpine + {hipDropM, kneeBendEstimateDeg}.
// kneeBendEstimateDeg: ước tính hình học — gối phải gập chừng đó nếu
// bàn chân giữ nguyên và hông hạ thẳng đứng (công thức: hạ hông làm
// ngắn khoảng cách hông-bàn chân, gập gối bù). Chỉ là ước tính.
export function solveSquat(spinePositions, footL, footR, dropM, opts = {}) {
  const legLen = opts.legLengthM ?? 0.42; // hông -> bàn chân lúc đứng
  const bendPerDrop = opts.bendPerDropDeg ?? 60; // độ cúi cho mỗi mét hạ hông
  const bendDeg = clamp(dropM * bendPerDrop, 0, SPINE_LIMITS.maxTotalBendDeg);
  const lowered = spinePositions.map((p, i) => (i === 0 ? [p[0], p[1] - dropM, p[2]] : [...p]));
  // Các đốt trên giữ nguyên vị trí tương đối với hông mới (dịch cả chuỗi
  // xuống theo hông), rồi cúi bù.
  const shifted = lowered.map((p, i) => (i === 0 ? p : add(p, [0, -dropM, 0])));
  const solved = solveSpine(shifted, footL, footR, bendDeg, 0, opts);
  // Ước tính gối: khoảng cách hông-bàn chân mới so với chiều dài chân.
  const hip = solved.positions[0];
  const footMid = [(footL[0] + footR[0]) / 2, (footL[1] + footR[1]) / 2, (footL[2] + footR[2]) / 2];
  const d = Math.hypot(hip[0] - footMid[0], hip[1] - footMid[1], hip[2] - footMid[2]);
  const clamped = clamp(d, Math.abs(legLen * 0.4), legLen * 2 - 1e-4);
  // Góc gối từ luật cos với 2 đoạn đùi/cẳng bằng nhau legLen/2... dùng
  // đùi = cẳng = legLen/2, khoảng cách hông-bàn chân = d.
  const half = legLen / 2;
  const cosKnee = clamp((half * half + half * half - clamped * clamped) / (2 * half * half), -1, 1);
  const kneeInterior = Math.acos(cosKnee) * 180 / Math.PI;
  const kneeBendEstimateDeg = +(180 - kneeInterior).toFixed(1);
  return { ...solved, hipDropM: dropM, appliedBendDeg: solved.appliedBendDeg, kneeBendEstimateDeg };
}

// Cúi tối đa còn giữ thăng bằng: tìm kiếm nhị phân góc cúi lớn nhất mà
// sau bù hông (cap maxHipShiftM) COM vẫn trong đa giác chân.
// Trả về {maxBalancedBendDeg, atLimit} — đo được trên chuỗi thật.
export function maxBendBeforeImbalance(spinePositions, footL, footR, opts = {}) {
  const maxBend = opts.maxTotalBendDeg ?? SPINE_LIMITS.maxTotalBendDeg;
  let lo = 0, hi = maxBend;
  // Nếu ngay cả maxBend vẫn cân bằng thì trả maxBend.
  if (solveSpine(spinePositions, footL, footR, hi, 0, opts).balanceAfter.balanced) {
    return { maxBalancedBendDeg: hi, atLimit: false };
  }
  for (let it = 0; it < 12; it++) {
    const mid = (lo + hi) / 2;
    if (solveSpine(spinePositions, footL, footR, mid, 0, opts).balanceAfter.balanced) lo = mid;
    else hi = mid;
  }
  return { maxBalancedBendDeg: +lo.toFixed(1), atLimit: true };
}
