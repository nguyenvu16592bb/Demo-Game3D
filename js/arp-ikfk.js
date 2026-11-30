// arp-ikfk.js — IK/FK ngón tay + ngón chân, Foot Roll Break, 3-bone IK
// cho quadruped, stretchy limbs, squash & stretch. Pure, no DOM/THREE.
// Nguồn: tài liệu ARP (artell.gumroad.com/l/autorigpro): "Fingers and
// Toes IK-FK: Foot Roll Break", "3 bones IK for quadrupedal creatures",
// "Advanced, customizable facial", "stretchy limbs, IK/FK switching,
// squash-and-stretch". Mô phỏng theo luật trong trình duyệt.

// 6 tư thế tay (độ cong mỗi đốt ngón, độ; ngón cái riêng).
export const HAND_POSES = {
  open: { label: 'Mở (open)', curl: [5, 5, 5], thumb: [10, 5, 5] },
  fist: { label: 'Nắm (fist)', curl: [75, 90, 65], thumb: [50, 65, 45] },
  pinch: { label: 'Kẹp (pinch)', curl: [55, 70, 50], thumb: [50, 65, 45], only: ['thumb', 'index'] },
  point: { label: 'Chỉ (point)', curl: [70, 85, 60], thumb: [20, 20, 15], only: ['thumb', 'middle', 'ring', 'pinky'], openFinger: 'index' },
  grip: { label: 'Cầm nắm (grip)', curl: [60, 75, 55], thumb: [55, 60, 40] },
  relaxed: { label: 'Thả lỏng (relaxed)', curl: [20, 25, 15], thumb: [15, 15, 10] },
};
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// Góc từng đốt ngón cho 1 tư thế. Trả về {finger: [seg1, seg2, seg3]}.
export function fingerAngles(poseId, fingerCount = 5) {
  const pose = HAND_POSES[poseId];
  if (!pose) throw new Error('Unknown hand pose: ' + poseId);
  const names = FINGERS.slice(0, fingerCount);
  const out = {};
  for (const f of names) {
    if (pose.only && f === pose.openFinger) { out[f] = [5, 5, 5]; continue; }
    if (pose.only && !pose.only.includes(f)) { out[f] = [5, 5, 5]; continue; }
    out[f] = f === 'thumb' ? [...pose.thumb] : [...pose.curl];
  }
  return out;
}
// Độ cong trung bình bàn tay (0 = mở, 100 = nắm chặt) — đo được.
export function handCurlScore(poseId, fingerCount = 5) {
  const angles = fingerAngles(poseId, fingerCount);
  const vals = Object.values(angles).flat();
  return Math.round((vals.reduce((s, v) => s + v, 0) / vals.length / 85) * 1000) / 10;
}

// Foot Roll Break — lăn gót → mũi chân theo roll 0..1 (ARP: Foot Roll).
// 3 pha: gót nâng (0–0.4), bàn chân lăn qua ball (0.4–0.8), ngón gập (0.7–1).
// Bàn chân giữ chạm đất tới khi gót bắt đầu nâng; đo độ cao gót + góc.
export function footRoll(roll, legLength = 0.5) {
  const r = Math.max(0, Math.min(1, roll));
  const heelDeg = r < 0.4 ? (r / 0.4) * 35 : 35;
  const ballDeg = r < 0.4 ? 0 : r < 0.8 ? ((r - 0.4) / 0.4) * 45 : 45;
  const toeDeg = r < 0.7 ? 0 : ((r - 0.7) / 0.3) * 30;
  // Gót nâng khỏi đất theo sin(heelDeg) * độ dài bàn chân (~0.25 * legLength).
  const footLen = 0.25 * legLength;
  const heelLiftM = footLen * Math.sin((heelDeg * Math.PI) / 180);
  // Mũi chân vẫn chạm đất cho tới khi ball bắt đầu lăn (roll > 0.4).
  const toeContact = r <= 0.4 ? 1 : Math.max(0, 1 - (r - 0.4) / 0.4);
  return { roll: r, heelDeg: Math.round(heelDeg * 10) / 10, ballDeg: Math.round(ballDeg * 10) / 10, toeDeg: Math.round(toeDeg * 10) / 10, heelLiftM: Math.round(heelLiftM * 1000) / 1000, toeContact: Math.round(toeContact * 100) / 100 };
}

// IK/FK blend cho 1 chuỗi 3 xương: ikWeight 0 = FK thuần, 1 = IK thuần.
// Trả về góc từng khớp sau blend + sai số tới target IK (độ).
export function ikFkBlend(chain, fkAngles, ikAngles, ikWeight) {
  if (chain.length !== 3 || fkAngles.length !== 3 || ikAngles.length !== 3) throw new Error('IK/FK chain must have 3 bones');
  const w = Math.max(0, Math.min(1, ikWeight));
  const blended = chain.map((_, i) => Math.round((fkAngles[i] * (1 - w) + ikAngles[i] * w) * 100) / 100);
  const targetErrorDeg = Math.round(Math.abs(blended[2] - ikAngles[2]) * 100) / 100;
  return { chain, ikWeight: w, blended, targetErrorDeg };
}

// 3-bone IK cho quadruped (ARP: "3 bones IK for quadrupedal creatures"):
// chuỗi thigh → calf → foot; giải IK 2-bone cho 2 đoạn đầu + foot giữ góc đất.
export function threeBoneIkQuadruped(thighLen, calfLen, footLen, target) {
  const [tx, ty] = target;
  const d = Math.hypot(tx, ty);
  const maxReach = thighLen + calfLen;
  const clamped = Math.min(d, maxReach * 0.999);
  const a1 = Math.atan2(ty, tx);
  const cosA = Math.max(-1, Math.min(1, (thighLen * thighLen + clamped * clamped - calfLen * calfLen) / (2 * thighLen * clamped)));
  const thighDeg = Math.round(((a1 + Math.acos(cosA)) * 180) / Math.PI * 10) / 10;
  const cosB = Math.max(-1, Math.min(1, (thighLen * thighLen + calfLen * calfLen - clamped * clamped) / (2 * thighLen * calfLen)));
  const kneeDeg = Math.round(((Math.PI - Math.acos(cosB)) * 180) / Math.PI * 10) / 10;
  const reachErrM = Math.round(Math.abs(d - clamped) * 1000) / 1000;
  return { thighDeg, kneeDeg, footDeg: 0, reachErrM, reachable: d <= maxReach, note: 'foot giữ 0° so với đất (bàn chân phẳng)' };
}

// Stretchy limb: kéo dài chi theo tỉ lệ stretch (1.0 = bình thường).
// Đo độ dài từng đoạn + thể tích giữ nguyên (bù ngang).
export function stretchyLimb(segLens, stretch) {
  const s = Math.max(0.5, Math.min(2, stretch));
  const stretched = segLens.map((l) => Math.round(l * s * 10000) / 10000);
  const totalBefore = segLens.reduce((a, b) => a + b, 0);
  const totalAfter = stretched.reduce((a, b) => a + b, 0);
  // Giữ thể tích: bán kính co theo 1/sqrt(s) → đường kính ngang giảm.
  const radiusScale = Math.round((1 / Math.sqrt(s)) * 1000) / 1000;
  return { stretch: s, stretched, totalBefore: Math.round(totalBefore * 1000) / 1000, totalAfter: Math.round(totalAfter * 1000) / 1000, radiusScale };
}

// Squash & stretch toàn thân: scale dọc vs ngang, giữ thể tích (scaleY * scaleXZ^2 = 1).
export function squashStretch(scaleY) {
  const sy = Math.max(0.5, Math.min(1.5, scaleY));
  const sxz = Math.round((1 / Math.sqrt(sy)) * 1000) / 1000;
  const volumeKept = Math.round(sy * sxz * sxz * 1000) / 1000;
  return { scaleY: sy, scaleXZ: sxz, volumeKept };
}
