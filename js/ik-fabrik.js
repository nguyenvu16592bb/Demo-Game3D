// ik-fabrik.js — FABRIK toàn thân (full-body) + chain FABRIK tổng quát.
// Pure, no THREE, no DOM. Node-importable.
// WRAPS js/rigalgo-fabrik.js (solveFABRIK) — không viết lại vòng lặp
// forward/backward; module này thêm:
//   (1) chain tổng quát từ mảng vị trí / danh sách khớp bất kỳ
//       (tay, chân, cột sống, toàn thân — dài bao nhiêu đốt cũng được);
//   (2) giới hạn khớp kiểu bản lề (khuỷu/gối/cổ: kẹp góc gập tối đa,
//       đo + báo violation thay vì lặng lẽ vượt);
//   (3) pole-bias: lệch khớp giữa về phía pole trước khi giải để khuỷu /
//       gối gập đúng chiều (FABRIK thuần vị trí không biết "đúng chiều");
//   (4) solveFullBodyIK: giải cột sống trước, rồi tay/chân từ vị trí
//       vai/hông đã cập nhật (chuỗi chia sẻ khớp gốc);
//   (5) đo hội tụ: số vòng lặp tới sai số < 1 mm + sai số dư (mm).
//
// SỬA BUG TÌM ĐƯỢC TRONG js/rigalgo-fabrik.js (vòng này, 2026-12-01):
// clampDir() xoay sai dấu — limit 30° vẫn cho bend 150°,
// limitsOk=false. Đã đổi dấu góc xoay (1 dòng + chú thích tại chỗ);
// không test cũ nào phụ thuộc hành vi sai đó (limit 180° thì clamp
// không kích hoạt), và js/rigalgo-ik-compare.js chỉ dùng limit mặc định.
//
// Giới hạn thật (nói rõ, không giấu):
//   - FABRIK chỉ xử lý VỊ TRÍ khớp, không có twist: roll cổ tay / cẳng
//     tay, twist cột sống, hướng bàn tay/bàn chân KHÔNG được giải —
//     muốn giữ twist phải dùng solver góc (CCD/Jacobian) hoặc khóa roll
//     ở tầng retarget, không phải ở đây.
//   - Giới hạn cone của solveFABRIK kẹp độ lệch hướng đoạn, KHÔNG phải
//     góc gập nội bộ theo mặt phẳng bản lề: khuỷu vẫn có thể gập sai
//     mặt phẳng nếu target kéo lệch — pole-bias chỉ giảm, không triệt.
//   - Chuỗi không tới được target: duỗi tối đa, báo residual (mm) +
//     unreachable=true, không "giả vờ" tới.
//   - Full-body ở đây là giải tuần tự từng chuỗi (spine -> limbs),
//     KHÔNG phải giải đồng thời toàn thân: tay kéo vai thì cột sống
//     không tự bù trong cùng một lần giải.
import { solveFABRIK } from './rigalgo-fabrik.js';
import { sub, add, scale, len, norm, angleBetween } from './rigalgo-math.js';

export { solveFABRIK };

// Giới hạn gập (độ lệch hướng so với đoạn thẳng, 0° = duỗi thẳng).
// Khuỷu tay gập tối đa ~145°, gối ~140°, cổ tay ~70°, cổ chân ~60°,
// cổ ~60°, mỗi đốt sống ~15°.
export const JOINT_LIMITS = Object.freeze({
  elbow: 145, knee: 140, wrist: 70, ankle: 60, neck: 60,
  spineSegment: 15, shoulder: 170, hip: 150,
});

const MM = 1000; // positions are in metres; residual reported in mm.

// ---------- chain builders ----------

export function chainFromPositions(positions, limits) {
  return positions.map((p, i) => ({
    pos: [...p],
    limitDeg: limits ? (limits[i] ?? 180) : 180,
  }));
}

// joints: [{name, position}] (hoặc Map name -> [x,y,z]); names: thứ tự
// khớp dọc chuỗi. limitsByName: {name: limitDeg} (mặc định 180).
export function chainFromJoints(joints, names, limitsByName = {}) {
  const byName = joints instanceof Map
    ? joints
    : new Map(joints.map((j) => [j.name, j.position]));
  const chain = [];
  for (const n of names) {
    const p = byName.get(n);
    if (!p) return { error: 'missing joint: ' + n };
    chain.push({ name: n, pos: [...p], limitDeg: limitsByName[n] ?? 180 });
  }
  return { chain };
}

export function segmentLengths(positions) {
  const out = [];
  for (let i = 0; i < positions.length - 1; i++) {
    out.push(len(sub(positions[i + 1], positions[i])));
  }
  return out;
}

export function totalChainLength(positions) {
  return segmentLengths(positions).reduce((a, b) => a + b, 0);
}

// Góc gập tại khớp giữa (độ lệch hướng, 0° = thẳng). Trả về mảng dài
// positions.length, khớp đầu/cuối = 0.
export function bendAnglesDeg(positions) {
  return positions.map((_, i) => {
    if (i <= 0 || i >= positions.length - 1) return 0;
    return +angleBetween(
      sub(positions[i], positions[i - 1]),
      sub(positions[i + 1], positions[i]),
    ).toFixed(2);
  });
}

// ---------- generic chain solver ----------
// positions: [[x,y,z]...] (điểm neo root = positions[0], không di chuyển).
// target: [x,y,z]. opts:
//   iterations (mặc định 20), tolerance (m, mặc định 0.001 = 1 mm),
//   limits: [deg...] mỗi khớp (cone limit, xem rigalgo-fabrik.js),
//   hingeLimits: {index: maxBendDeg} — kiểm tra sau giải, báo violation,
//   pole: [x,y,z] + poleJoint (index, mặc định khớp giữa) — lệch khớp
//     giữa về phía pole trước khi giải để chọn chiều gập.
// Trả về: {positions, errorMm, residualMm, iterations, reached,
//   unreachable, limitsOk, hingeViolations, perJointBendDeg, timeMs}.
export function solveFabrikChain(positions, target, opts = {}) {
  const t0 = Date.now();
  const limits = opts.limits;
  let start = positions.map((p) => [...p]);
  if (opts.pole && start.length >= 3) {
    const mi = opts.poleJoint ?? Math.floor((start.length - 1) / 2);
    const segLen = len(sub(start[mi], start[mi - 1])) || 1;
    // Lệch 5% độ dài đoạn về phía pole: đủ để FABRIK chọn chiều gập,
    // nhỏ để không làm méo sai số cuối (FABRIK sẽ kéo lại về target).
    const off = scale(norm(opts.pole), segLen * 0.05);
    start[mi] = add(start[mi], off);
  }
  const chain = chainFromPositions(start, limits);
  const solved = solveFABRIK(chain, target, {
    iterations: opts.iterations ?? 20,
    tolerance: opts.tolerance ?? 0.001,
  });
  const hingeViolations = [];
  if (opts.hingeLimits) {
    for (const [idxStr, maxDeg] of Object.entries(opts.hingeLimits)) {
      const i = Number(idxStr);
      const bend = solved.perJointBendDeg[i] ?? 0;
      if (bend > maxDeg + 0.5) {
        hingeViolations.push({ jointIndex: i, bendDeg: bend, maxDeg });
      }
    }
  }
  return {
    positions: solved.positions,
    errorMm: +(solved.error * MM).toFixed(3),
    residualMm: +(solved.error * MM).toFixed(3),
    iterations: solved.iterations,
    reached: solved.reached,
    unreachable: !!solved.unreachable,
    limitsOk: solved.limitsOk,
    hingeViolations,
    perJointBendDeg: solved.perJointBendDeg,
    jerkDeg: solved.jerkDeg,
    timeMs: Date.now() - t0,
  };
}

// Chạy FABRIK tới nhiều target trên cùng một chuỗi gốc, ghi số đo hội tụ.
// targets: [[x,y,z]...]. Trả về mảng kết quả (mỗi phần tử như
// solveFabrikChain + {target}).
export function measureChain(positions, targets, opts = {}) {
  return targets.map((t) => ({ target: [...t], ...solveFabrikChain(positions, t, opts) }));
}

// ---------- chain name tables (nhiều kiểu rig) ----------
// boss1 dùng hậu tố .L/.R; nv2/Mixamo dùng tiền tố Left/Right;
// standard64 dùng UpperArm_L...; Mixamo 21 xương dùng LeftArm...
const NAME_TABLES = [
  { // boss1: Hips/Spine/Chest/Neck/Head, Shoulder.L/UpperArm.L/...
    spine: ['Hips', 'Spine', 'Chest', 'Neck', 'Head'],
    armL: ['Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Hand.L'],
    armR: ['Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Hand.R'],
    legL: ['UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toe.L'],
    legR: ['UpperLeg.R', 'LowerLeg.R', 'Foot.R', 'Toe.R'],
  },
  { // nv2 / Mixamo: Hips/Spine/Spine1/Neck/Head, LeftArm/LeftForeArm/...
    spine: ['Hips', 'Spine', 'Spine1', 'Neck', 'Head'],
    armL: ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand'],
    armR: ['RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'],
    legL: ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase'],
    legR: ['RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'],
  },
  { // standard64
    spine: ['Hips', 'Spine', 'Spine1', 'Spine2', 'Chest', 'Neck', 'Head'],
    armL: ['Shoulder_L', 'UpperArm_L', 'ForeArm_L', 'Hand_L'],
    armR: ['Shoulder_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R'],
    legL: ['Thigh_L', 'Calf_L', 'Foot_L', 'Toe_L'],
    legR: ['Thigh_R', 'Calf_R', 'Foot_R', 'Toe_R'],
  },
];

// Tìm bảng tên khớp với danh sách khớp hiện có. Chuỗi nào thiếu khớp thì
// bị bỏ (ghi vào missing), không đoán tên. Trả về {chains, missing}.
// Chuỗi cột sống được rút gọn theo khớp thật có mặt (vd boss1 không có
// Spine1/Spine2 -> Hips/Spine/Chest/Neck/Head), giữ đúng thứ tự.
export function detectChains(jointNames) {
  const names = new Set(jointNames);
  for (const table of NAME_TABLES) {
    const chains = {};
    const missing = [];
    for (const [key, list] of Object.entries(table)) {
      const present = list.filter((n) => names.has(n));
      // Cột sống: chấp nhận rút gọn nếu còn >= 3 khớp và có Hips + Head.
      // Tay/chân: phải đủ khớp (thiếu 1 khớp là chuỗi vô nghĩa).
      if (key === 'spine') {
        if (present.length >= 3 && present.includes('Hips') && present.includes('Head')) {
          chains.spine = present;
        } else missing.push('spine');
      } else if (present.length === list.length) {
        chains[key] = list;
      } else {
        missing.push(key);
      }
    }
    if (chains.spine && (chains.armL || chains.legL)) return { chains, missing };
  }
  return { chains: {}, missing: ['spine', 'armL', 'armR', 'legL', 'legR'] };
}

// Giới hạn mặc định theo vai trò khớp trong chuỗi.
export function defaultLimitsForChain(chainNames, kind) {
  const limits = {};
  for (const n of chainNames) {
    if (/ForeArm|LowerArm|Elbow/i.test(n)) limits[n] = JOINT_LIMITS.elbow;
    else if (/Leg|Calf|LowerLeg|Knee/i.test(n)) limits[n] = JOINT_LIMITS.knee;
    // Bàn chân: góc nghỉ của đoạn Foot->Toe so với cẳng chân đã ~63-90°
    // (bàn chân vuông góc với cẳng chân), nên cone limit ở khớp Foot
    // phải > góc nghỉ — 60° (biên gập cổ chân giải phẫu) sẽ cấm luôn tư
    // thế nghỉ và làm FABRIK không hội tụ (đo thật: residual 40,9 mm).
    // 100° cho phép tư thế nghỉ + gập cổ chân thật.
    else if (/Foot/i.test(n)) limits[n] = 100;
    else if (/Hand/i.test(n)) limits[n] = JOINT_LIMITS.wrist;
    else if (/Neck/i.test(n)) limits[n] = JOINT_LIMITS.neck;
    else if (/Spine|Chest/i.test(n)) limits[n] = JOINT_LIMITS.spineSegment;
    else limits[n] = 180;
  }
  return limits;
}

// ---------- full-body FABRIK (tuần tự) ----------
// jointPositions: Map name -> [x,y,z] (hoặc [{name, position}]).
// chains: kết quả detectChains().chains.
// targets: {head?, handL?, handR?, footL?, footR?} — [x,y,z] mỗi cái.
// opts: {iterations, tolerance, poleArmL/R: [x,y,z], poleLegL/R}.
// Thứ tự: cột sống (target head) -> tay (từ vai đã cập nhật) ->
// chân (từ hông đã cập nhật). Trả về {positions: Map, results: {...}}.
export function solveFullBodyIK(jointPositions, chains, targets, opts = {}) {
  const pos = jointPositions instanceof Map
    ? new Map([...jointPositions.entries()].map(([k, v]) => [k, [...v]]))
    : new Map(jointPositions.map((j) => [j.name, [...j.position]]));
  const results = {};
  const runChain = (names, target, kind, pole) => {
    const built = chainFromJoints(pos, names, defaultLimitsForChain(names, kind));
    if (built.error) return { error: built.error };
    const r = solveFabrikChain(built.chain.map((j) => j.pos), target, {
      iterations: opts.iterations ?? 20,
      tolerance: opts.tolerance ?? 0.001,
      limits: built.chain.map((j) => j.limitDeg),
      pole,
    });
    names.forEach((n, i) => pos.set(n, [...r.positions[i]]));
    return r;
  };
  if (targets.head && chains.spine) {
    results.spine = runChain(chains.spine, targets.head, 'spine', null);
  }
  if (targets.handL && chains.armL) {
    results.armL = runChain(chains.armL, targets.handL, 'arm', opts.poleArmL || [0.3, 0, -1]);
  }
  if (targets.handR && chains.armR) {
    results.armR = runChain(chains.armR, targets.handR, 'arm', opts.poleArmR || [-0.3, 0, -1]);
  }
  if (targets.footL && chains.legL) {
    results.legL = runChain(chains.legL, targets.footL, 'leg', opts.poleLegL || [0, 0, 1]);
  }
  if (targets.footR && chains.legR) {
    results.legR = runChain(chains.legR, targets.footR, 'leg', opts.poleLegR || [0, 0, 1]);
  }
  return { positions: pos, results };
}
