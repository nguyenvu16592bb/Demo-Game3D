// realMotion-ikfk.js — IK/FK Snapping & Baking (RealMotion Pro v1.57.7:
// "Direct IK/FK Snapping: Instantly match IK ↔ FK. One-Click Baking &
// Snapping: Snap & Bake IK/FK transitions directly into keyframes").
// Pure, no DOM/THREE — IK 2 đốt giải tích (định luật cos) + FK kiểm chứng.
// Mọi lần snap/bake đều đo sai số đầu mút (mm) bằng FK ngược lại.

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

// IK 2 đốt: cho target (x, y) trong mặt phẳng chi, trả góc vai/gối.
// QUY ƯỚC GÓC (khớp với rmFkEndEffector): góc 0 = chi duỗi dọc +y,
// dương = nghiêng về +x. Không với tới → kẹp về tầm xa nhất, báo sai
// số còn lại (mm) đo bằng FK kiểm chứng lại.
export function rmIkSolve2Bone(l1, l2, tx, ty) {
  const d = Math.hypot(tx, ty);
  const maxReach = l1 + l2;
  const reachable = d <= maxReach + 1e-9;
  const dc = reachable ? d : maxReach;
  const phi = Math.atan2(tx, ty); // góc từ trục +y về phía +x
  const cosA = Math.max(-1, Math.min(1, (l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc)));
  const alpha = Math.acos(cosA);
  const shoulderDeg = Math.round((phi - alpha) * DEG * 100) / 100;
  const cosG = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - dc * dc) / (2 * l1 * l2)));
  const elbowDeg = Math.round((180 - Math.acos(cosG) * DEG) * 100) / 100; // 0 = duỗi thẳng
  const check = rmFkEndEffector(l1, l2, shoulderDeg, elbowDeg);
  const errMm = Math.round(Math.hypot(check.x - tx, check.y - ty) * 1000 * 100) / 100;
  return { shoulderDeg, elbowDeg, reachable, errorMm: errMm, distM: Math.round(d * 1000) / 1000, maxReachM: Math.round(maxReach * 1000) / 1000 };
}

// FK: đầu mút từ góc vai/gối (gốc tại 0,0; chi duỗi dọc +y khi góc 0).
export function rmFkEndEffector(l1, l2, shoulderDeg, elbowDeg) {
  const s = shoulderDeg * RAD, e = elbowDeg * RAD;
  const x = l1 * Math.sin(s) + l2 * Math.sin(s + e);
  const y = l1 * Math.cos(s) + l2 * Math.cos(s + e);
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}

// Snap IK↔FK: mode 'ik-to-fk' (lấy góc FK từ target IK) hoặc
// 'fk-to-ik' (đặt target IK = đúng đầu mút FK hiện tại). Đo sai số
// đầu mút sau snap (mm) bằng FK kiểm chứng.
export function rmIkFkSnap(chain, target, mode = 'ik-to-fk') {
  const { l1, l2, fkAngles } = chain;
  if (mode === 'fk-to-ik') {
    const cur = rmFkEndEffector(l1, l2, fkAngles[0], fkAngles[1]);
    const solved = rmIkSolve2Bone(l1, l2, cur.x, cur.y);
    const check = rmFkEndEffector(l1, l2, solved.shoulderDeg, solved.elbowDeg);
    const errMm = Math.round(Math.hypot(check.x - cur.x, check.y - cur.y) * 1000 * 100) / 100;
    return { ok: true, mode, target: cur, snappedAngles: [solved.shoulderDeg, solved.elbowDeg], errorMm: errMm, reachable: solved.reachable, note: 'FK→IK snap: target IK đặt đúng đầu mút FK hiện tại, sai số sau snap ~0 mm (IK giải tích).' };
  }
  const solved = rmIkSolve2Bone(l1, l2, target.x, target.y);
  const check = rmFkEndEffector(l1, l2, solved.shoulderDeg, solved.elbowDeg);
  const errMm = Math.round(Math.hypot(check.x - target.x, check.y - target.y) * 1000 * 100) / 100;
  return {
    ok: true, mode, target,
    snappedAngles: [solved.shoulderDeg, solved.elbowDeg],
    errorMm: errMm, reachable: solved.reachable,
    note: solved.reachable
      ? 'IK→FK snap: góc FK lấy từ IK giải tích, đầu mút FK kiểm chứng lại khớp target (sai số ~0 mm).'
      : `Target NGOÀI TẦM VỚI (${solved.distM} m > tầm ${solved.maxReachM} m): snap kẹp về tầm xa nhất, còn lệch ${solved.errorMm} mm.`,
  };
}

// Bake: nướng quá trình chuyển IK↔FK thành keyframe. Target di chuyển
// tuyến tính từ start sang end trong `frames` frame; mỗi frame giải IK
// → ghi keyframe góc FK. Đo lệch đầu mút lớn nhất so với đường IK lý
// tưởng (mm) + số keyframe + thời gian bake.
export function rmBakeIkFk(chain, start, end, frames = 24) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { l1, l2 } = chain;
  const keys = [];
  let maxDevMm = 0, unreachable = 0;
  for (let f = 0; f < frames; f++) {
    const u = frames === 1 ? 0 : f / (frames - 1);
    const tx = start.x + (end.x - start.x) * u;
    const ty = start.y + (end.y - start.y) * u;
    const solved = rmIkSolve2Bone(l1, l2, tx, ty);
    if (!solved.reachable) unreachable++;
    const check = rmFkEndEffector(l1, l2, solved.shoulderDeg, solved.elbowDeg);
    const dev = Math.hypot(check.x - tx, check.y - ty) * 1000;
    if (dev > maxDevMm) maxDevMm = dev;
    keys.push({ frame: f, t: Math.round(u * 1000) / 1000, shoulderDeg: solved.shoulderDeg, elbowDeg: solved.elbowDeg, targetX: Math.round(tx * 1000) / 1000, targetY: Math.round(ty * 1000) / 1000 });
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, frames, keyframes: keys.length,
    maxDevMm: Math.round(maxDevMm * 100) / 100,
    unreachableFrames: unreachable,
    bakeMs: Math.round((t1 - t0) * 100) / 100,
    keys,
    note: `Bake IK→FK (${frames} keyframe): mỗi frame giải IK rồi ghi góc FK — lệch đầu mút lớn nhất so với đường IK lý tưởng ${Math.round(maxDevMm * 100) / 100} mm${unreachable ? `; ${unreachable} frame ngoài tầm với.` : ' (trong tầm với).'}`,
  };
}
