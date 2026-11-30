// advanim-warp.js — Motion Warping (trụ cột 2.2). Pure, no DOM, no THREE.
// "Bẻ cong" một clip để thỏa ràng buộc không-thời gian mới mà vẫn giữ
// cấu trúc vi mô của chuyển động gốc:
//   - Ràng buộc góc: khớp X phải đạt góc V ở thời điểm t.
//   - Ràng buộc vị trí: tay phải chạm điểm P ở thời điểm t (giải IK 2
//     xương tại thời điểm đó rồi warp góc tay về góc IK).
// Offset được cộng vào track gốc dưới dạng "bump" cosin mượt, triệt tiêu
// ở hai đầu clip (hoặc ở biên cửa sổ), nên chuyển động gốc ngoài vùng
// warp không thay đổi. Đo: sai số chạm điểm sau warp (cm) + độ biến dạng
// đường cong gốc (% năng lượng offset / năng lượng gốc).
import { solveTwoBoneIK } from './rig-ik.js';
import { sampleTrackValue } from './advanim-motionmatch.js';

export const WARP_MAX_REACH_ERROR_M = 0.02;

// Cosine bump: 1 at centre, 0 at |u| >= 1, C1-smooth.
export function cosineBump(u) {
  if (Math.abs(u) >= 1) return 0;
  return (1 + Math.cos(Math.PI * u)) / 2;
}

// Warp angle tracks: constraints [{time, bone, axis, value}] (value in
// degrees, or metres when unit === 'm'). Returns {clip, residualMaxDeg,
// distortionPct, applied}.
export function warpClipAngles(procClip, constraints, { radius = 0.4 } = {}) {
  const out = { ...procClip, id: procClip.id + '-warped',
    name: (procClip.name || procClip.id) + ' (warped)', tracks: [], warped: true };
  let residualMaxDeg = 0;
  let energyBase = 0, energyOff = 0;
  const applied = [];
  for (const tr of procClip.tracks || []) {
    const mine = (constraints || []).filter((c) => c.bone === tr.bone && c.axis === tr.axis
      && (c.unit || 'deg') === (tr.unit || 'deg'));
    if (!mine.length) { out.tracks.push({ ...tr, times: [...tr.times], values: [...tr.values] }); continue; }
    const values = tr.values.map((v, i) => {
      const t = tr.times[i];
      let off = 0;
      for (const c of mine) {
        const base = sampleTrackValue(tr, c.time);
        const u = (t - c.time) / radius;
        off += (c.value - base) * cosineBump(u);
      }
      return v + off;
    });
    // Residual at each constraint time (should be ~0 by construction).
    for (const c of mine) {
      const at = sampleTrackValue({ times: tr.times, values }, c.time);
      residualMaxDeg = Math.max(residualMaxDeg, Math.abs(at - c.value));
    }
    for (let i = 0; i < tr.values.length; i++) {
      energyBase += tr.values[i] * tr.values[i];
      const off = values[i] - tr.values[i];
      energyOff += off * off;
    }
    applied.push(...mine.map((c) => ({ ...c, bone: tr.bone, axis: tr.axis })));
    out.tracks.push({ ...tr, times: [...tr.times], values });
  }
  const distortionPct = energyBase > 0 ? (Math.sqrt(energyOff / energyBase) * 100) : 0;
  return { clip: out, residualMaxDeg, distortionPct, applied };
}

// 2-bone arm FK in the character frame. The viewer applies clip tracks
// as bone.rotation[axis] in local space, and the rest pose has identity
// orientation, so clip axis 'x' on the upper arm = rotation about the
// WORLD x-axis: the arm swings in the SAGITTAL (z/y) plane, x stays at
// the shoulder's x, angle 0 = arm hanging straight down, negative
// rotation.x swings the hand FORWARD (+z).
//   dir(a) = (0, -cos a, -sin a)   [three.js rotation.x = a on (0,-1,0)]
// The clip format has NO forearm track, so a warped clip can only
// express a STRAIGHT arm — the elbow bend from IK is reported
// separately (elbowDeg) and the reach error is measured with the
// straight arm the clip actually produces.
function dirFromAngle(a) { return [0, -Math.cos(a), -Math.sin(a)]; }
function angleFromDir(d) { return Math.atan2(-d[2], -d[1]); }
export function armFK(shoulderPos, upperLen, foreLen, shoulderDeg, elbowDeg = 0) {
  const s = (shoulderDeg * Math.PI) / 180, e = (elbowDeg * Math.PI) / 180;
  const u = dirFromAngle(s), f = dirFromAngle(s + e);
  return [
    shoulderPos[0],
    shoulderPos[1] + upperLen * u[1] + foreLen * f[1],
    shoulderPos[2] + upperLen * u[2] + foreLen * f[2],
  ];
}

// Warp a hand to a target point at time t: solve 2-bone IK for the arm
// angles at that instant, then warp the arm angle tracks toward them.
// opts: {shoulderPos, upperLen, foreLen, targetPoint, time, pole, arm}.
// The target is projected onto the arm's sagittal plane (x = shoulder
// x) because the clip's 'x' track cannot move the hand sideways; the
// projection distance is reported honestly as projectionErrorM.
// Returns {clip, reachErrorM, distortionPct, ikAngles, reachable,
//   residualMaxDeg, idealReachErrorM, projectionErrorM}.
export function warpHandToPoint(procClip, opts) {
  const { shoulderPos, upperLen, foreLen, targetPoint, time, pole = [0, 0, -1] } = opts;
  // Project the target onto the sagittal plane (x = shoulder x).
  const targetProj = [shoulderPos[0], targetPoint[1], targetPoint[2]];
  const projectionErrorM = Math.hypot(
    targetPoint[0] - targetProj[0], targetPoint[1] - targetProj[1], targetPoint[2] - targetProj[2]);
  const distToTarget = Math.hypot(
    targetProj[0] - shoulderPos[0], targetProj[1] - shoulderPos[1], targetProj[2] - shoulderPos[2]);
  const mid0 = [shoulderPos[0], shoulderPos[1] - upperLen, shoulderPos[2]];
  const end0 = [shoulderPos[0], shoulderPos[1] - upperLen - foreLen, shoulderPos[2]];
  const solved = solveTwoBoneIK(shoulderPos, mid0, end0, targetProj, pole);
  // IK angles (what a full 2-bone arm would need) — reported for
  // information. The CLIP, however, cannot express the elbow bend, so
  // the warp uses the STRAIGHT-LINE angle (shoulder -> target): that is
  // the angle that makes the straight arm the clip can express point
  // at the target, with residual error = |armLen - dist| (overshoot).
  // Warping to the IK shoulder angle instead would miss sideways by
  // d*sin(elbow-side angle) — up to 3.5 cm at near-full reach.
  const d1 = [solved.mid[0] - shoulderPos[0], solved.mid[1] - shoulderPos[1], solved.mid[2] - shoulderPos[2]];
  const l1 = Math.hypot(d1[0], d1[1], d1[2]) || 1;
  const shoulderDegIK = (angleFromDir([d1[0] / l1, d1[1] / l1, d1[2] / l1]) * 180) / Math.PI;
  const d2 = [solved.end[0] - solved.mid[0], solved.end[1] - solved.mid[1], solved.end[2] - solved.mid[2]];
  const l2 = Math.hypot(d2[0], d2[1], d2[2]) || 1;
  const a2 = (angleFromDir([d2[0] / l2, d2[1] / l2, d2[2] / l2]) * 180) / Math.PI;
  const elbowDegIK = a2 - shoulderDegIK;
  const toTgt = [targetProj[0] - shoulderPos[0], targetProj[1] - shoulderPos[1], targetProj[2] - shoulderPos[2]];
  const shoulderDeg = distToTarget > 1e-9
    ? (angleFromDir([toTgt[0] / distToTarget, toTgt[1] / distToTarget, toTgt[2] / distToTarget]) * 180) / Math.PI
    : 0;
  const armKey = opts.arm || 'armR';
  const r = warpClipAngles(procClip, [
    { time, bone: armKey, axis: 'x', value: shoulderDeg },
  ]);
  // Ideal reach (full 2-bone arm) vs what the warped clip ACTUALLY does
  // (straight arm — no forearm track in the 7-role format).
  const idealHand = armFK(shoulderPos, upperLen, foreLen, shoulderDegIK, elbowDegIK);
  const idealReachErrorM = Math.hypot(
    idealHand[0] - targetProj[0], idealHand[1] - targetProj[1], idealHand[2] - targetProj[2]);
  const at = sampleTrackValue(
    r.clip.tracks.find((t2) => t2.bone === armKey && t2.axis === 'x') || { times: [0], values: [0] }, time);
  const hand = armFK(shoulderPos, upperLen, foreLen, at, 0);
  const reachErrorM = Math.hypot(
    hand[0] - targetProj[0], hand[1] - targetProj[1], hand[2] - targetProj[2]);
  return { clip: r.clip, reachErrorM, distortionPct: r.distortionPct,
    ikAngles: { shoulderDeg: shoulderDegIK, elbowDeg: elbowDegIK }, reachable: solved.reachable,
    residualMaxDeg: r.residualMaxDeg, idealReachErrorM, projectionErrorM,
    distToTarget, straightArmOvershootM: Math.max(0, upperLen + foreLen - distToTarget),
    handAfterWarp: hand, shoulderDeg };
}

// 3 preset scenarios (the page fills in the character's real numbers).
export const WARP_PRESETS = [
  { id: 'jump-platform', name: 'Nhảy lên bệ cao',
    desc: 'Hông nâng thêm 0,40 m ở giữa clip nhảy để chân đáp lên bệ.',
    constraints: (dur) => [{ time: dur / 2, bone: 'hips', axis: 'y', value: 0.40, unit: 'm', relative: true }] },
  { id: 'reach-shelf', name: 'Với tay lấy đồ trên kệ',
    desc: 'Tay phải chạm điểm trên kệ ở 60% clip (giải IK tại thời điểm đó).',
    constraints: (dur) => [{ time: dur * 0.6, kind: 'hand-point' }] },
  { id: 'climb-stairs', name: 'Bước lên cầu thang',
    desc: 'Chân đặt lên bậc cao 0,12 m: hông nâng + gối gập thêm ở nhịp bước.',
    constraints: (dur) => [
      { time: dur * 0.25, bone: 'hips', axis: 'y', value: 0.12, unit: 'm', relative: true },
      { time: dur * 0.75, bone: 'hips', axis: 'y', value: 0.24, unit: 'm', relative: true },
    ] },
];

// Apply a preset to a clip. 'relative' constraints add to the base value
// at the constraint time instead of replacing it.
export function applyWarpPreset(procClip, presetId, extra = {}) {
  const preset = WARP_PRESETS.find((p) => p.id === presetId);
  if (!preset) return { ok: false, error: 'unknown preset ' + presetId };
  const dur = procClip.duration || 1;
  const raw = preset.constraints(dur);
  if (presetId === 'reach-shelf') {
    return { ok: true, kind: 'hand-point',
      result: warpHandToPoint(procClip, {
        shoulderPos: extra.shoulderPos || [0.22, 0.82, 0],
        upperLen: extra.upperLen || 0.24, foreLen: extra.foreLen || 0.22,
        targetPoint: extra.targetPoint || [0.22, 1.171, 0.295], // at full arm reach (0.24+0.22 m)
        time: dur * 0.6, arm: extra.arm || 'armR',
      }) };
  }
  const cons = raw.map((c) => {
    if (!c.relative) return c;
    const tr = (procClip.tracks || []).find((t) => t.bone === c.bone && t.axis === c.axis);
    const base = tr ? sampleTrackValue(tr, c.time) : 0;
    return { ...c, value: base + c.value };
  });
  return { ok: true, kind: 'angle', result: warpClipAngles(procClip, cons) };
}

// Measure a warp: residual error at the constraints + distortion.
export function measureWarp(original, warped, constraints) {
  let residualMaxDeg = 0;
  for (const c of constraints || []) {
    const tr = (warped.tracks || []).find((t) => t.bone === c.bone && t.axis === c.axis);
    if (!tr) continue;
    const at = sampleTrackValue(tr, c.time);
    residualMaxDeg = Math.max(residualMaxDeg, Math.abs(at - c.value));
  }
  return { residualMaxDeg, passed: residualMaxDeg <= 0.5 };
}
