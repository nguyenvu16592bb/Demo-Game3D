// physics-core.js — pure physics for the 12 Math & Physics labs.
// No DOM / THREE / Node APIs: runs under plain Node AND in the browser.
// Every lab has: params (defaults), a step(state, params, dt) integrator
// and analytic(params) closed-form values used by the UI readouts AND by
// tests (simulation must match the closed form within tolerance).
// Units: SI (m, kg, s, N, J, V, A, Ω). g = 9.81 m/s².
export const G = 9.81;

export const LABS = [
  { id: 'projectile', title: '1 · Ném xiên', desc: 'Quỹ đạo đạn: tầm xa, độ cao cực đại, thời gian bay theo góc ném và vận tốc đầu.' },
  { id: 'pendulum', title: '2 · Con lắc đơn', desc: 'Dao động con lắc: chu kỳ theo chiều dài dây, biên độ nhỏ; đo chu kỳ thật khi chạy.' },
  { id: 'spring', title: '3 · Lò xo — dao động điều hòa', desc: 'Khối lượng treo lò xo: chu kỳ theo m và k, bảo toàn cơ năng.' },
  { id: 'collision', title: '4 · Va chạm đàn hồi', desc: 'Hai xe va chạm đàn hồi 1D: bảo toàn động lượng và động năng.' },
  { id: 'freefall', title: '5 · Rơi tự do', desc: 'Rơi từ độ cao h: thời gian chạm đất và vận tốc chạm đất theo g.' },
  { id: 'incline', title: '6 · Mặt phẳng nghiêng', desc: 'Vật trượt xuống dốc: gia tốc theo góc nghiêng và hệ số ma sát.' },
  { id: 'wave', title: '7 · Sóng', desc: 'Sóng ngang: bước sóng, tần số, giao thoa hai sóng cùng pha / ngược pha.' },
  { id: 'lens', title: '8 · Thấu kính hội tụ', desc: 'Thấu kính mỏng: 1/f = 1/do + 1/di, ảnh thật/ảo, độ phóng đại.' },
  { id: 'circuit', title: '9 · Mạch điện một vòng', desc: 'Định luật Ohm: mạch nối tiếp / song song, dòng, điện áp từng điện trở, công suất.' },
  { id: 'circular', title: '10 · Chuyển động tròn đều', desc: 'Vật quay tròn: vận tốc góc, gia tốc hướng tâm, lực hướng tâm.' },
  { id: 'friction', title: '11 · Ma sát', desc: 'Kéo vật trên mặt ngang: ma sát nghỉ giữ vật đứng yên tới ngưỡng, ma sát động khi trượt.' },
  { id: 'forces', title: '12 · Cân bằng lực', desc: 'Tổng hợp hai lực đồng quy: hợp lực, góc hợp lực, điều kiện cân bằng.' },
];
export const LAB_IDS = LABS.map((l) => l.id);

export const DEFAULTS = {
  projectile: { v0: 20, angle: 45, g: G },
  pendulum: { length: 1.0, angle0: 20, g: G },
  spring: { m: 1.0, k: 20, x0: 0.3, damping: 0.05 },
  collision: { m1: 2, v1: 3, m2: 1, v2: -1 },
  freefall: { h: 20, g: G },
  incline: { angle: 30, mu: 0.1, g: G },
  wave: { amplitude: 1, wavelength: 4, frequency: 0.5, phase2: 0, showSecond: true },
  lens: { f: 10, do: 30 },
  circuit: { V: 12, R1: 10, R2: 20, mode: 'series' },
  circular: { r: 2, omega: 1.5, m: 1 },
  friction: { m: 5, muS: 0.4, muK: 0.3, F: 12, g: G },
  forces: { F1: 10, a1: 30, F2: 8, a2: 120 },
};

const rad = (deg) => (deg * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// ---- 1. Projectile ----
export function projectileState(p) {
  return { t: 0, x: 0, y: 0, vx: p.v0 * Math.cos(rad(p.angle)), vy: p.v0 * Math.sin(rad(p.angle)), landed: false, maxY: 0 };
}
export function projectileStep(s, p, dt) {
  if (s.landed) return s;
  s.t += dt; s.vy -= p.g * dt; s.x += s.vx * dt; s.y += s.vy * dt;
  if (s.y > s.maxY) s.maxY = s.y;
  if (s.y <= 0 && s.t > 0) { s.y = 0; s.landed = true; }
  return s;
}
export function projectileAnalytic(p) {
  const a = rad(p.angle);
  const T = (2 * p.v0 * Math.sin(a)) / p.g;
  return { range: (p.v0 * p.v0 * Math.sin(2 * a)) / p.g, maxH: (p.v0 * p.v0 * Math.sin(a) ** 2) / (2 * p.g), flightTime: T };
}

// ---- 2. Pendulum (small-angle integration, exact period formula) ----
export function pendulumState(p) { return { t: 0, theta: rad(p.angle0), omega: 0, period: pendulumAnalytic(p).period, lastCross: 0, measuredPeriod: null, crossings: 0 }; }
export function pendulumStep(s, p, dt) {
  s.t += dt;
  const acc = -(p.g / p.length) * Math.sin(s.theta);
  s.omega += acc * dt; s.theta += s.omega * dt;
  const prev = s._prevTheta ?? s.theta;
  if (prev < 0 && s.theta >= 0 && s.omega > 0) {
    s.crossings++;
    if (s.lastCross > 0) s.measuredPeriod = s.t - s.lastCross;
    s.lastCross = s.t;
  }
  s._prevTheta = s.theta;
  return s;
}
export function pendulumAnalytic(p) { return { period: 2 * Math.PI * Math.sqrt(p.length / p.g) }; }

// ---- 3. Spring (semi-implicit Euler; analytic SHM) ----
export function springState(p) { return { t: 0, x: p.x0, v: 0, maxX: Math.abs(p.x0) }; }
export function springStep(s, p, dt) {
  s.t += dt;
  const a = (-p.k * s.x - p.damping * s.v) / p.m;
  s.v += a * dt; s.x += s.v * dt;
  if (Math.abs(s.x) > s.maxX) s.maxX = Math.abs(s.x);
  return s;
}
export function springAnalytic(p) {
  return { period: 2 * Math.PI * Math.sqrt(p.m / p.k), omega: Math.sqrt(p.k / p.m),
    energy: 0.5 * p.k * p.x0 * p.x0 };
}
export function springEnergy(s, p) { return 0.5 * p.m * s.v * s.v + 0.5 * p.k * s.x * s.x; }

// ---- 4. Elastic collision (1D, analytic; step animates positions) ----
export function collisionAnalytic(p) {
  const { m1, v1, m2, v2 } = p;
  const v1p = ((m1 - m2) * v1 + 2 * m2 * v2) / (m1 + m2);
  const v2p = ((m2 - m1) * v2 + 2 * m1 * v1) / (m1 + m2);
  return { v1p, v2p,
    pBefore: m1 * v1 + m2 * v2, pAfter: m1 * v1p + m2 * v2p,
    keBefore: 0.5 * m1 * v1 * v1 + 0.5 * m2 * v2 * v2,
    keAfter: 0.5 * m1 * v1p * v1p + 0.5 * m2 * v2p * v2p };
}
export function collisionState(p) { return { t: 0, x1: -3, x2: 3, collided: false, v1: p.v1, v2: p.v2 }; }
export function collisionStep(s, p, dt) {
  s.t += dt;
  if (!s.collided && s.x1 + 0.5 >= s.x2 - 0.5) {
    const r = collisionAnalytic(p);
    s.v1 = r.v1p; s.v2 = r.v2p; s.collided = true;
  }
  s.x1 += s.v1 * dt; s.x2 += s.v2 * dt;
  return s;
}

// ---- 5. Free fall ----
export function freefallState(p) { return { t: 0, y: p.h, v: 0, landed: false }; }
export function freefallStep(s, p, dt) {
  if (s.landed) return s;
  s.t += dt; s.v += p.g * dt; s.y -= s.v * dt;
  if (s.y <= 0) { s.y = 0; s.landed = true; }
  return s;
}
export function freefallAnalytic(p) {
  return { time: Math.sqrt((2 * p.h) / p.g), vHit: Math.sqrt(2 * p.g * p.h) };
}

// ---- 6. Incline ----
export function inclineAnalytic(p) {
  const a = rad(p.angle);
  const acc = p.g * (Math.sin(a) - p.mu * Math.cos(a));
  return { accel: acc, slides: acc > 0, slideAngle: deg(Math.atan(p.mu)) };
}
export function inclineState(p) { return { t: 0, s: 0, v: 0, done: false }; }
export function inclineStep(s, p, dt) {
  const { accel, slides } = inclineAnalytic(p);
  if (!slides || s.done) return s;
  s.t += dt; s.v += accel * dt; s.s += s.v * dt;
  if (s.s >= 10) { s.s = 10; s.done = true; }
  return s;
}

// ---- 7. Wave ----
export function waveY(x, t, p) {
  const k = (2 * Math.PI) / p.wavelength;
  const w = 2 * Math.PI * p.frequency;
  const y1 = p.amplitude * Math.sin(k * x - w * t);
  if (!p.showSecond) return { y: y1, y1, y2: 0 };
  const y2 = p.amplitude * Math.sin(k * x - w * t + rad(p.phase2));
  return { y: y1 + y2, y1, y2 };
}
export function waveAnalytic(p) {
  return { period: 1 / p.frequency, speed: p.wavelength * p.frequency,
    maxSum: p.showSecond ? 2 * p.amplitude * Math.abs(Math.cos(rad(p.phase2) / 2)) : p.amplitude };
}

// ---- 8. Thin lens ----
export function lensAnalytic(p) {
  const { f, do: d } = p;
  const di = d === f ? Infinity : (f * d) / (d - f);
  const m = di === Infinity ? Infinity : -di / d;
  const kind = d > f ? 'Ảnh thật, ngược chiều' : d === f ? 'Ảnh ở vô cực' : 'Ảnh ảo, cùng chiều';
  return { di, m, kind, real: d > f };
}

// ---- 9. Circuit ----
export function circuitAnalytic(p) {
  if (p.mode === 'parallel') {
    const R = (p.R1 * p.R2) / (p.R1 + p.R2);
    const I = p.V / R;
    return { R, I, I1: p.V / p.R1, I2: p.V / p.R2, V1: p.V, V2: p.V, P: p.V * I };
  }
  const R = p.R1 + p.R2;
  const I = p.V / R;
  return { R, I, I1: I, I2: I, V1: I * p.R1, V2: I * p.R2, P: p.V * I };
}

// ---- 10. Circular motion ----
export function circularAnalytic(p) {
  return { v: p.omega * p.r, a: p.omega * p.omega * p.r, F: p.m * p.omega * p.omega * p.r,
    period: (2 * Math.PI) / p.omega, freq: p.omega / (2 * Math.PI) };
}
export function circularState() { return { t: 0, theta: 0 }; }
export function circularStep(s, p, dt) { s.t += dt; s.theta = (s.theta + p.omega * dt) % (2 * Math.PI); return s; }

// ---- 11. Friction ----
export function frictionAnalytic(p) {
  const N = p.m * p.g;
  const fSmax = p.muS * N, fK = p.muK * N;
  const moves = p.F > fSmax;
  return { N, fSmax, fK, moves, accel: moves ? (p.F - fK) / p.m : 0 };
}
export function frictionState(p) { return { t: 0, x: 0, v: 0, moved: false }; }
export function frictionStep(s, p, dt) {
  const a = frictionAnalytic(p);
  if (!a.moves) return s;
  s.t += dt; s.v += a.accel * dt; s.x += s.v * dt; s.moved = true;
  return s;
}

// ---- 12. Force balance ----
export function forcesAnalytic(p) {
  const fx = p.F1 * Math.cos(rad(p.a1)) + p.F2 * Math.cos(rad(p.a2));
  const fy = p.F1 * Math.sin(rad(p.a1)) + p.F2 * Math.sin(rad(p.a2));
  const R = Math.hypot(fx, fy);
  return { fx, fy, R, angle: deg(Math.atan2(fy, fx)), balanced: R < 1e-9 };
}

export function fmt(n, digits = 2) {
  if (!Number.isFinite(n)) return n === Infinity ? '∞' : '—';
  return String(Number(n.toFixed(digits)));
}
