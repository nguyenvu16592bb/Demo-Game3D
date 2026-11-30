// advanim-ragdoll.js — Active Ragdoll (trụ cột 3.1). Pure, no DOM, no THREE.
//
// Mô hình đơn giản hóa NHƯNG ĐO ĐƯỢC (ghi rõ trong docs — không phải
// engine vật lý đầy đủ như Unity/Unreal):
//   - Toàn thân nghiêng như một con lắc ngược quanh mắt cá chân (góc φ),
//     trọng lực làm mất thăng bằng: φ'' = (g/L)·sin φ − PID.
//   - Mỗi khớp là một lò xo PID ("cơ bắp ảo") kéo góc khớp về góc mục
//     tiêu lấy từ animation: τ = Kp·e + Ki·∫e + Kd·(0 − ω).
//     Độ căng cơ (muscle tension) nhân thẳng vào Kp/Kd.
//   - Đẩy = xung vận tốc góc cộng vào φ̇ (và một phần vào khớp hông).
//   - Ngã khi |φ| > 63° trong 0,5 s → chuỗi đứng dậy thủ tục (nằm → ngồi
//     → xổm → đứng) trong 2,5 s rồi tiếp tục.
//   - Cân bằng khi vào cua: mục tiêu nghiêng φ* = atan(v²/(g·r)) —
//     nghiêng người vào cua như người thật.
// Đo: góc nghiêng tối đa sau khi đẩy, thời gian hồi phục (về < 5°),
// có ngã không, thời gian đứng dậy. So sánh ragdoll thụ động
// (tension = 0) với chủ động (tension > 0).
const G = 9.81;
const DT = 1 / 240;
const FALL_LEAN_RAD = 1.1; // ~63°
const FALL_HOLD_S = 0.5;
const GETUP_S = 2.5;

// Target relative joint angles (deg) per get-up phase.
const GETUP_PHASES = [
  { until: 0.6, name: 'nằm', joints: { hip: 80, knee: 70, spine: 70, shoulder: 20, elbow: 30 } },
  { until: 1.2, name: 'ngồi', joints: { hip: 90, knee: 90, spine: 20, shoulder: 10, elbow: 20 } },
  { until: 1.8, name: 'xổm', joints: { hip: 60, knee: 80, spine: 15, shoulder: 0, elbow: 10 } },
  { until: 2.5, name: 'đứng', joints: { hip: 0, knee: 0, spine: 0, shoulder: 0, elbow: 0 } },
];

const JOINTS = ['hip', 'knee', 'spine', 'shoulder', 'elbow'];

export function ragdollParams({ tension = 0.8, height = 1 } = {}) {
  const t = Math.max(0, Math.min(1, tension));
  return {
    tension: t, height,
    comHeight: 0.55 * height,
    // Lean pendulum PID (quanh mắt cá): tension càng cao càng cứng.
    kpLean: 2 + 60 * t,
    kdLean: 0.5 + 14 * t,
    // Joint PID (mỗi khớp): tension 0 = cơ hoàn toàn thả lỏng.
    kpJoint: 1 + 55 * t,
    kdJoint: 0.3 + 9 * t,
    kiJoint: 2 * t,
  };
}

// One simulation. opts:
//   impulse: xung vận tốc góc (rad/s) cộng vào φ̇ lúc t=0 (đẩy).
//   tension: 0..1 độ căng cơ. turnRate: tốc độ quay (rad/s) để test
//   cân bằng khi vào cua. duration: giây mô phỏng. poseFn(t): góc khớp
//   mục tiêu theo thời gian (mặc định đứng yên: tất cả 0).
export function simulateRagdoll(opts = {}) {
  const { impulse = 0, tension = 0.8, turnRate = 0, duration = 5,
    height = 1, speed = 0, poseFn = null } = opts;
  const P = ragdollParams({ tension, height });
  let phi = 0, phiDot = impulse; // lean (rad), lean velocity
  const th = {}, thDot = {}, thInt = {};
  for (const j of JOINTS) { th[j] = 0; thDot[j] = 0; thInt[j] = 0; }
  let state = 'standing';
  let fallTimer = 0, getupTimer = 0, fell = false, getupDone = false;
  let getupTimeS = null, recoveryTimeS = null, maxLean = 0;
  let recovered = false;
  const samples = [];
  const steps = Math.round(duration / DT);
  // Lean-into-turn target: φ* = atan(v²/(g·r)), r = speed/turnRate.
  const phiStar = turnRate !== 0 && speed > 0
    ? Math.atan((speed * speed) / (G * Math.max(0.2, speed / Math.abs(turnRate))))
    : 0;
  for (let i = 0; i <= steps; i++) {
    const t = i * DT;
    // Joint targets: get-up phases override the animation pose.
    let targets = poseFn ? poseFn(t) : {};
    if (state === 'getup') {
      const ph = GETUP_PHASES.find((p) => getupTimer <= p.until) || GETUP_PHASES[GETUP_PHASES.length - 1];
      targets = { ...ph.joints };
    }
    // Lean pendulum: gravity destabilises, PID restores toward phiStar.
    const leanAcc = (G / P.comHeight) * Math.sin(phi)
      - P.kpLean * (phi - phiStar) - P.kdLean * phiDot;
    phiDot += leanAcc * DT;
    phi += phiDot * DT;
    // Joints: PID toward target (deg -> rad for the dynamics).
    for (const j of JOINTS) {
      const target = ((targets[j] ?? 0) * Math.PI) / 180;
      const e = target - th[j];
      thInt[j] += e * DT;
      const acc = P.kpJoint * e + P.kiJoint * thInt[j] - P.kdJoint * thDot[j];
      thDot[j] += acc * DT;
      th[j] += thDot[j] * DT;
    }
    const leanDeg = (phi * 180) / Math.PI;
    if (Math.abs(leanDeg) > maxLean) maxLean = Math.abs(leanDeg);
    // Fall detection: lean beyond the threshold, held.
    if (state === 'standing' && Math.abs(phi) > FALL_LEAN_RAD) {
      fallTimer += DT;
      if (fallTimer >= FALL_HOLD_S) {
        state = 'fallen'; fell = true; getupTimer = 0;
      }
    } else if (state === 'standing') {
      fallTimer = 0;
    }
    if (state === 'fallen') {
      // On the ground: lean decays to lying flat, then get-up starts.
      phiDot *= 0.98; phi += phiDot * DT;
      getupTimer += DT;
      if (getupTimer >= 0.4) { state = 'getup'; getupTimer = 0; }
    } else if (state === 'getup') {
      getupTimer += DT;
      // During get-up the body is pulled back upright by the sequence.
      const u = Math.min(1, getupTimer / GETUP_S);
      phi = phi * (1 - u * 0.05) + 0 * (u * 0.05);
      phiDot *= 0.95;
      if (getupTimer >= GETUP_S) {
        state = 'standing'; getupDone = true;
        getupTimeS = getupTimer;
        phi = 0; phiDot = 0;
        for (const j of JOINTS) { th[j] = 0; thDot[j] = 0; thInt[j] = 0; }
      }
    }
    if (!recovered && state === 'standing' && Math.abs(leanDeg) < 5 && maxLean > 3) {
      // Only counts as "recovered" after the lean actually grew (a push
      // that barely moves the character — peak lean 3-10 deg — still
      // counts; the old >10 deg threshold never fired for the strong
      // PID, which caps the lean at ~7 deg for a 2.0 rad/s impulse).
      // (> 10°) and came back — otherwise the first 0.1 s (lean still
      // ~0° while the impulse builds up) would fake an instant recovery.
      recovered = true; recoveryTimeS = t;
    }
    if (i % 12 === 0) { // sample at 20 Hz for the UI graph
      samples.push({ t, leanDeg, state,
        joints: Object.fromEntries(JOINTS.map((j) => [j, (th[j] * 180) / Math.PI])) });
    }
  }
  return { samples, maxLeanDeg: maxLean, recovered, recoveryTimeS,
    fell, getupDone, getupTimeS, finalLeanDeg: (phi * 180) / Math.PI,
    finalState: state, tension, impulse, phiStarDeg: (phiStar * 180) / Math.PI };
}

// Compare passive (tension 0) vs active (tension 0.8) under one impulse.
export function compareRagdoll(impulse, { duration = 5 } = {}) {
  const passive = simulateRagdoll({ impulse, tension: 0, duration });
  const active = simulateRagdoll({ impulse, tension: 0.8, duration });
  return { impulse, passive: pickMetrics(passive), active: pickMetrics(active) };
}

function pickMetrics(r) {
  return { maxLeanDeg: r.maxLeanDeg, recovered: r.recovered,
    recoveryTimeS: r.recoveryTimeS, fell: r.fell, getupDone: r.getupDone,
    getupTimeS: r.getupTimeS, finalLeanDeg: r.finalLeanDeg };
}

export { JOINTS, GETUP_PHASES, FALL_LEAN_RAD };
