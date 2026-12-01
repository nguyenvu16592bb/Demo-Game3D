// physics-app.js — Math & Physics Lab app (browser only).
// 12 interactive labs, all simulated live on canvas from js/physics-core.js
// (pure step functions + closed-form analytics). Each lab: adjustable
// parameters, Play/Pause/Reset, live readouts, and a history chart.
// No physics engine library is used — every integrator is in physics-core.js.
import { LABS, DEFAULTS, fmt,
  projectileState, projectileStep, projectileAnalytic,
  pendulumState, pendulumStep, pendulumAnalytic,
  springState, springStep, springAnalytic, springEnergy,
  collisionState, collisionStep, collisionAnalytic,
  freefallState, freefallStep, freefallAnalytic,
  inclineState, inclineStep, inclineAnalytic,
  waveY, waveAnalytic, lensAnalytic, circuitAnalytic,
  circularState, circularStep, circularAnalytic,
  frictionState, frictionStep, frictionAnalytic,
  forcesAnalytic } from './physics-core.js';

const $ = (id) => document.getElementById(id);
const navEl = $('lab-nav'), panelEl = $('lab-panel');
let activeId = 'projectile';
let state = null, params = null, running = false, rafId = 0, lastTs = 0;
let history = [];
let speed = 1;

const PARAM_DEFS = {
  projectile: [
    { key: 'v0', label: 'Vận tốc đầu v₀', min: 5, max: 40, step: 1, unit: 'm/s' },
    { key: 'angle', label: 'Góc ném', min: 5, max: 85, step: 1, unit: '°' },
  ],
  pendulum: [
    { key: 'length', label: 'Chiều dài dây', min: 0.3, max: 2, step: 0.1, unit: 'm' },
    { key: 'angle0', label: 'Biên độ góc đầu', min: 5, max: 45, step: 1, unit: '°' },
  ],
  spring: [
    { key: 'm', label: 'Khối lượng', min: 0.2, max: 5, step: 0.1, unit: 'kg' },
    { key: 'k', label: 'Độ cứng lò xo k', min: 5, max: 80, step: 1, unit: 'N/m' },
    { key: 'x0', label: 'Kéo dãn đầu', min: 0.05, max: 0.6, step: 0.05, unit: 'm' },
    { key: 'damping', label: 'Lực cản', min: 0, max: 1, step: 0.05, unit: '' },
  ],
  collision: [
    { key: 'm1', label: 'Khối lượng xe 1', min: 0.5, max: 5, step: 0.5, unit: 'kg' },
    { key: 'v1', label: 'Vận tốc xe 1', min: -5, max: 5, step: 0.5, unit: 'm/s' },
    { key: 'm2', label: 'Khối lượng xe 2', min: 0.5, max: 5, step: 0.5, unit: 'kg' },
    { key: 'v2', label: 'Vận tốc xe 2', min: -5, max: 5, step: 0.5, unit: 'm/s' },
  ],
  freefall: [
    { key: 'h', label: 'Độ cao thả', min: 5, max: 100, step: 5, unit: 'm' },
  ],
  incline: [
    { key: 'angle', label: 'Góc nghiêng', min: 5, max: 60, step: 1, unit: '°' },
    { key: 'mu', label: 'Hệ số ma sát μ', min: 0, max: 0.9, step: 0.05, unit: '' },
  ],
  wave: [
    { key: 'amplitude', label: 'Biên độ A', min: 0.2, max: 2, step: 0.1, unit: '' },
    { key: 'wavelength', label: 'Bước sóng λ', min: 1, max: 10, step: 0.5, unit: 'm' },
    { key: 'frequency', label: 'Tần số f', min: 0.1, max: 2, step: 0.1, unit: 'Hz' },
    { key: 'phase2', label: 'Lệch pha sóng 2', min: 0, max: 360, step: 15, unit: '°' },
  ],
  lens: [
    { key: 'f', label: 'Tiêu cự f', min: 5, max: 20, step: 1, unit: 'cm' },
    { key: 'do', label: 'Khoảng cách vật d₀', min: 5, max: 60, step: 1, unit: 'cm' },
  ],
  circuit: [
    { key: 'V', label: 'Suất điện động', min: 1, max: 24, step: 1, unit: 'V' },
    { key: 'R1', label: 'Điện trở R₁', min: 1, max: 100, step: 1, unit: 'Ω' },
    { key: 'R2', label: 'Điện trở R₂', min: 1, max: 100, step: 1, unit: 'Ω' },
  ],
  circular: [
    { key: 'r', label: 'Bán kính quỹ đạo', min: 0.5, max: 4, step: 0.5, unit: 'm' },
    { key: 'omega', label: 'Vận tốc góc ω', min: 0.2, max: 4, step: 0.1, unit: 'rad/s' },
    { key: 'm', label: 'Khối lượng', min: 0.5, max: 5, step: 0.5, unit: 'kg' },
  ],
  friction: [
    { key: 'm', label: 'Khối lượng', min: 1, max: 20, step: 1, unit: 'kg' },
    { key: 'muS', label: 'μ nghỉ', min: 0.1, max: 0.9, step: 0.05, unit: '' },
    { key: 'muK', label: 'μ động', min: 0.05, max: 0.8, step: 0.05, unit: '' },
    { key: 'F', label: 'Lực kéo F', min: 0, max: 120, step: 2, unit: 'N' },
  ],
  forces: [
    { key: 'F1', label: 'Lực F₁', min: 0, max: 20, step: 1, unit: 'N' },
    { key: 'a1', label: 'Góc F₁', min: 0, max: 360, step: 5, unit: '°' },
    { key: 'F2', label: 'Lực F₂', min: 0, max: 20, step: 1, unit: 'N' },
    { key: 'a2', label: 'Góc F₂', min: 0, max: 360, step: 5, unit: '°' },
  ],
};

function freshState(id, p) {
  switch (id) {
    case 'projectile': return projectileState(p);
    case 'pendulum': return pendulumState(p);
    case 'spring': return springState(p);
    case 'collision': return collisionState(p);
    case 'freefall': return freefallState(p);
    case 'incline': return inclineState(p);
    case 'circular': return circularState(p);
    case 'friction': return frictionState(p);
    case 'wave': return { t: 0 };
    default: return { t: 0 };
  }
}
function stepLab(id, s, p, dt) {
  switch (id) {
    case 'projectile': return projectileStep(s, p, dt);
    case 'pendulum': return pendulumStep(s, p, dt);
    case 'spring': return springStep(s, p, dt);
    case 'collision': return collisionStep(s, p, dt);
    case 'freefall': return freefallStep(s, p, dt);
    case 'incline': return inclineStep(s, p, dt);
    case 'circular': return circularStep(s, p, dt);
    case 'friction': return frictionStep(s, p, dt);
    case 'wave': s.t += dt; return s;
    default: s.t += dt; return s;
  }
}
function readouts(id, s, p) {
  switch (id) {
    case 'projectile': { const a = projectileAnalytic(p);
      return [['Thời gian', `${fmt(s.t)} s`], ['Vị trí x', `${fmt(s.x)} m`], ['Độ cao y', `${fmt(s.y)} m`],
        ['Tầm xa (lý thuyết)', `${fmt(a.range)} m`], ['Độ cao cực đại (lý thuyết)', `${fmt(a.maxH)} m`],
        ['Thời gian bay (lý thuyết)', `${fmt(a.flightTime)} s`], ['Trạng thái', s.landed ? 'Đã chạm đất' : 'Đang bay']]; }
    case 'pendulum': { const a = pendulumAnalytic(p);
      return [['Góc θ', `${fmt((s.theta * 180) / Math.PI)}°`], ['Chu kỳ (lý thuyết)', `${fmt(a.period)} s`],
        ['Chu kỳ đo được', s.measuredPeriod ? `${fmt(s.measuredPeriod)} s` : 'chờ đủ 1 vòng'], ['Số lần qua vị trí cân bằng', String(s.crossings)]]; }
    case 'spring': { const a = springAnalytic(p);
      return [['Li độ x', `${fmt(s.x)} m`], ['Vận tốc', `${fmt(s.v)} m/s`], ['Chu kỳ (lý thuyết)', `${fmt(a.period)} s`],
        ['Cơ năng lúc đầu', `${fmt(a.energy)} J`], ['Cơ năng hiện tại', `${fmt(springEnergy(s, p))} J`]]; }
    case 'collision': { const a = collisionAnalytic(p);
      return [['Vận tốc xe 1', `${fmt(s.v1)} m/s`], ['Vận tốc xe 2', `${fmt(s.v2)} m/s`],
        ['Sau va chạm (lý thuyết)', `v₁′=${fmt(a.v1p)} · v₂′=${fmt(a.v2p)} m/s`],
        ['Động lượng trước/sau', `${fmt(a.pBefore)} / ${fmt(a.pAfter)} kg·m/s`],
        ['Động năng trước/sau', `${fmt(a.keBefore)} / ${fmt(a.keAfter)} J`], ['Trạng thái', s.collided ? 'Đã va chạm' : 'Chưa va chạm']]; }
    case 'freefall': { const a = freefallAnalytic(p);
      return [['Thời gian', `${fmt(s.t)} s`], ['Độ cao còn lại', `${fmt(s.y)} m`], ['Vận tốc', `${fmt(s.v)} m/s`],
        ['Thời gian chạm đất (lý thuyết)', `${fmt(a.time)} s`], ['Vận tốc chạm đất (lý thuyết)', `${fmt(a.vHit)} m/s`],
        ['Trạng thái', s.landed ? 'Đã chạm đất' : 'Đang rơi']]; }
    case 'incline': { const a = inclineAnalytic(p);
      return [['Gia tốc', `${fmt(a.accel)} m/s²`], ['Quãng đường', `${fmt(s.s)} / 10 m`], ['Vận tốc', `${fmt(s.v)} m/s`],
        ['Góc trượt tối thiểu', `${fmt(a.slideAngle)}°`], ['Trạng thái', a.slides ? (s.done ? 'Đã tới chân dốc' : 'Đang trượt') : 'Đứng yên (ma sát giữ)']]; }
    case 'wave': { const a = waveAnalytic(p);
      return [['Chu kỳ', `${fmt(a.period)} s`], ['Tốc độ truyền sóng', `${fmt(a.speed)} m/s`],
        ['Biên độ tổng cực đại', `${fmt(a.maxSum)}`], ['Giao thoa', p.phase2 === 0 ? 'tăng cường' : p.phase2 === 180 ? 'triệt tiêu' : 'một phần']]; }
    case 'lens': { const a = lensAnalytic(p);
      return [['Khoảng cách ảnh dᵢ', Number.isFinite(a.di) ? `${fmt(a.di)} cm` : '∞ (vô cực)'],
        ['Độ phóng đại', Number.isFinite(a.m) ? `${fmt(a.m)}×` : '∞'], ['Loại ảnh', a.kind]]; }
    case 'circuit': { const a = circuitAnalytic(p);
      return [['Điện trở tương đương', `${fmt(a.R)} Ω`], ['Dòng chính', `${fmt(a.I)} A`],
        ['Dòng qua R₁ / R₂', `${fmt(a.I1)} / ${fmt(a.I2)} A`], ['Điện áp R₁ / R₂', `${fmt(a.V1)} / ${fmt(a.V2)} V`],
        ['Công suất toàn mạch', `${fmt(a.P)} W`], ['Kiểu nối', p.mode === 'series' ? 'Nối tiếp' : 'Song song']]; }
    case 'circular': { const a = circularAnalytic(p);
      return [['Vận tốc dài', `${fmt(a.v)} m/s`], ['Gia tốc hướng tâm', `${fmt(a.a)} m/s²`],
        ['Lực hướng tâm', `${fmt(a.F)} N`], ['Chu kỳ', `${fmt(a.period)} s`], ['Góc quay', `${fmt((s.theta * 180) / Math.PI)}°`]]; }
    case 'friction': { const a = frictionAnalytic(p);
      return [['Lực ma sát nghỉ cực đại', `${fmt(a.fSmax)} N`], ['Lực ma sát động', `${fmt(a.fK)} N`],
        ['Quãng đường', `${fmt(s.x)} m`], ['Vận tốc', `${fmt(s.v)} m/s`],
        ['Trạng thái', a.moves ? 'Đang trượt' : 'Đứng yên — lực kéo chưa thắng ma sát nghỉ']]; }
    case 'forces': { const a = forcesAnalytic(p);
      return [['Hợp lực R', `${fmt(a.R)} N`], ['Góc hợp lực', `${fmt(a.angle)}°`],
        ['Thành phần Rₓ / R_y', `${fmt(a.fx)} / ${fmt(a.fy)} N`], ['Trạng thái', a.balanced ? 'Cân bằng (R ≈ 0)' : 'Không cân bằng — vật sẽ gia tốc theo R']]; }
    default: return [];
  }
}
function chartValue(id, s, p) {
  switch (id) {
    case 'projectile': return s.y;
    case 'pendulum': return (s.theta * 180) / Math.PI;
    case 'spring': return s.x;
    case 'collision': return s.v1;
    case 'freefall': return s.v;
    case 'incline': return s.v;
    case 'wave': return waveY(2, s.t, p).y;
    case 'circular': return Math.sin(s.theta);
    case 'friction': return s.v;
    default: return 0;
  }
}
const CHART_LABEL = {
  projectile: 'Độ cao y (m) theo thời gian', pendulum: 'Góc θ (°) theo thời gian',
  spring: 'Li độ x (m) theo thời gian', collision: 'Vận tốc xe 1 (m/s)',
  freefall: 'Vận tốc rơi (m/s)', incline: 'Vận tốc trượt (m/s)',
  wave: 'Li độ sóng tại x=2 m', circular: 'sin(θ) — vị trí góc',
  friction: 'Vận tốc (m/s)', lens: '—', circuit: '—', forces: '—',
};

// ---------- drawing ----------
function setupCanvas(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth || 640, h = cv.clientHeight || 360;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
function drawLab(id, s, p) {
  const cv = $('lab-canvas'); if (!cv) return;
  const { ctx, w, h } = setupCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#101218'; ctx.fillRect(0, 0, w, h);
  ctx.font = '13px system-ui, sans-serif';
  ctx.strokeStyle = '#333845'; ctx.lineWidth = 1;
  const D = {
    projectile() {
      const a = projectileAnalytic(p);
      const sx = w / (Math.max(10, a.range) * 1.1), sy = h / (Math.max(5, a.maxH) * 1.6 + 20);
      const X = (x) => 30 + x * sx, Y = (y) => h - 24 - y * sy;
      ctx.strokeStyle = '#37b24d'; ctx.beginPath();
      for (let tt = 0; tt <= a.flightTime; tt += a.flightTime / 60) {
        const x = p.v0 * Math.cos((p.angle * Math.PI) / 180) * tt;
        const y = p.v0 * Math.sin((p.angle * Math.PI) / 180) * tt - 0.5 * p.g * tt * tt;
        tt === 0 ? ctx.moveTo(X(x), Y(Math.max(0, y))) : ctx.lineTo(X(x), Y(Math.max(0, y)));
      }
      ctx.stroke();
      ctx.fillStyle = '#e8eaf0'; ctx.beginPath(); ctx.arc(X(s.x), Y(s.y), 7, 0, 7); ctx.fill();
      ctx.fillStyle = '#9aa0ae'; ctx.fillRect(0, h - 24, w, 2);
      ctx.fillText(`Tầm xa lý thuyết ${fmt(a.range)} m`, 30, 18);
    },
    pendulum() {
      const cx = w / 2, cy = 70, L = Math.min(220, h - 140) * (p.length / 2 + 0.5);
      const bx = cx + Math.sin(s.theta) * L, by = cy + Math.cos(s.theta) * L;
      ctx.strokeStyle = '#e8eaf0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(bx, by); ctx.stroke();
      ctx.fillStyle = '#4f8cff'; ctx.beginPath(); ctx.arc(bx, by, 16, 0, 7); ctx.fill();
      ctx.fillStyle = '#9aa0ae'; ctx.fillRect(cx - 40, cy - 8, 80, 6);
    },
    spring() {
      const cx = w / 2, top = 40, rest = h / 2, x = s.x * 160;
      ctx.strokeStyle = '#e8eaf0'; ctx.lineWidth = 2; ctx.beginPath();
      const coils = 10, y0 = top, y1 = rest + x;
      ctx.moveTo(cx, y0);
      for (let i = 0; i <= coils; i++) ctx.lineTo(cx + (i % 2 ? 18 : -18), y0 + ((y1 - y0) * i) / coils);
      ctx.stroke();
      ctx.fillStyle = '#4f8cff'; ctx.fillRect(cx - 30, y1, 60, 40);
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`Vị trí cân bằng — li độ ${fmt(s.x)} m`, 16, 20);
    },
    collision() {
      const X = (x) => w / 2 + x * (w / 14);
      ctx.fillStyle = '#9aa0ae'; ctx.fillRect(0, h - 60, w, 2);
      ctx.fillStyle = '#4f8cff'; ctx.fillRect(X(s.x1) - 22, h - 110, 44, 48);
      ctx.fillStyle = '#f08c00'; ctx.fillRect(X(s.x2) - 22, h - 110, 44, 48);
      ctx.fillStyle = '#e8eaf0'; ctx.fillText(`v₁=${fmt(s.v1)} m/s`, X(s.x1) - 22, h - 118);
      ctx.fillText(`v₂=${fmt(s.v2)} m/s`, X(s.x2) - 22, h - 118);
    },
    freefall() {
      const Y = (y) => 30 + ((p.h - y) / p.h) * (h - 80);
      ctx.strokeStyle = '#333845'; ctx.beginPath(); ctx.moveTo(60, 20); ctx.lineTo(60, h - 30); ctx.stroke();
      ctx.fillStyle = '#4f8cff'; ctx.beginPath(); ctx.arc(w / 2, Y(s.y), 14, 0, 7); ctx.fill();
      ctx.fillStyle = '#9aa0ae'; ctx.fillRect(0, h - 30, w, 2);
      ctx.fillText(`h = ${fmt(p.h)} m — còn ${fmt(s.y)} m`, 16, 20);
    },
    incline() {
      const a = (p.angle * Math.PI) / 180;
      const x0 = 60, y0 = h - 60, len = Math.min(w - 140, 420);
      ctx.strokeStyle = '#e8eaf0'; ctx.lineWidth = 3; ctx.beginPath();
      ctx.moveTo(x0, y0); ctx.lineTo(x0 + len, y0 - len * Math.tan(a)); ctx.stroke();
      const bx = x0 + 40 + s.s * 18, by = y0 - (40 + s.s * 18) * Math.tan(a);
      ctx.fillStyle = '#f08c00'; ctx.save(); ctx.translate(bx, by); ctx.rotate(-a);
      ctx.fillRect(-18, -34, 36, 34); ctx.restore();
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`Góc ${p.angle}° — μ=${p.mu}`, 16, 20);
    },
    wave() {
      ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 2; ctx.beginPath();
      for (let px = 0; px <= w; px += 4) {
        const x = (px / w) * 12;
        const { y } = waveY(x, s.t, p);
        const yy = h / 2 - y * 40;
        px === 0 ? ctx.moveTo(px, yy) : ctx.lineTo(px, yy);
      }
      ctx.stroke();
      if (p.showSecond) {
        ctx.strokeStyle = '#f08c00'; ctx.beginPath();
        for (let px = 0; px <= w; px += 4) {
          const x = (px / w) * 12;
          const { y2 } = waveY(x, s.t, p);
          const yy = h / 2 - y2 * 40;
          px === 0 ? ctx.moveTo(px, yy) : ctx.lineTo(px, yy);
        }
        ctx.stroke();
      }
      ctx.fillStyle = '#9aa0ae'; ctx.fillText('Xanh: sóng tổng · Cam: sóng 2', 16, 20);
    },
    lens() {
      const a = lensAnalytic(p);
      const cx = w / 2, scale = (w - 120) / 70;
      const objX = cx - p.do * scale;
      const imgX = Number.isFinite(a.di) ? cx + a.di * scale : null;
      ctx.strokeStyle = '#e8eaf0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, 30); ctx.lineTo(cx, h - 30); ctx.stroke();
      ctx.fillStyle = '#4f8cff'; ctx.fillRect(objX - 3, h / 2 - 70, 6, 70);
      ctx.fillStyle = '#9aa0ae'; ctx.fillText('Vật', objX - 10, h / 2 - 78);
      if (imgX !== null && imgX > 0 && imgX < w) {
        const ih = Math.abs(a.m) * 70;
        ctx.fillStyle = '#f08c00'; ctx.fillRect(imgX - 3, h / 2, 6, -Math.sign(a.m) * ih);
        ctx.fillText('Ảnh', imgX - 10, h / 2 + 20);
      }
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`f=${p.f} cm · d₀=${p.do} cm · dᵢ=${Number.isFinite(a.di) ? fmt(a.di) : '∞'} cm`, 16, 20);
    },
    circuit() {
      const a = circuitAnalytic(p);
      ctx.strokeStyle = '#e8eaf0'; ctx.lineWidth = 2; ctx.strokeRect(90, 70, w - 180, h - 140);
      ctx.fillStyle = '#37b24d'; ctx.fillText(`Nguồn ${p.V} V`, 100, 60);
      ctx.fillStyle = '#f08c00';
      if (p.mode === 'series') { ctx.fillText(`R₁ ${p.R1} Ω (trên)`, w / 2 - 40, 62); ctx.fillText(`R₂ ${p.R2} Ω (dưới)`, w / 2 - 40, h - 52); }
      else { ctx.fillText(`R₁ ${p.R1} Ω ‖ R₂ ${p.R2} Ω`, w / 2 - 60, 62); }
      ctx.fillStyle = '#e8eaf0'; ctx.fillText(`I = ${fmt(a.I)} A · R tương đương ${fmt(a.R)} Ω · P = ${fmt(a.P)} W`, 16, h - 16);
    },
    circular() {
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 50;
      ctx.strokeStyle = '#333845'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
      const bx = cx + Math.cos(s.theta) * R, by = cy - Math.sin(s.theta) * R;
      ctx.strokeStyle = '#f08c00'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(bx, by); ctx.stroke();
      ctx.fillStyle = '#4f8cff'; ctx.beginPath(); ctx.arc(bx, by, 12, 0, 7); ctx.fill();
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`ω=${p.omega} rad/s · r=${p.r} m · F hướng tâm=${fmt(circularAnalytic(p).F)} N`, 16, 20);
    },
    friction() {
      const X = 60 + s.x * 12;
      ctx.fillStyle = '#9aa0ae'; ctx.fillRect(0, h - 70, w, 2);
      ctx.fillStyle = '#4f8cff'; ctx.fillRect(Math.min(X, w - 90), h - 120, 70, 48);
      ctx.strokeStyle = '#f08c00'; ctx.beginPath(); ctx.moveTo(Math.min(X, w - 90) + 70, h - 96); ctx.lineTo(Math.min(X, w - 90) + 120, h - 96); ctx.stroke();
      ctx.fillStyle = '#e8eaf0'; ctx.fillText(`F = ${p.F} N →`, Math.min(X, w - 90) + 74, h - 104);
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`f nghỉ cực đại ${fmt(frictionAnalytic(p).fSmax)} N`, 16, 20);
    },
    forces() {
      const a = forcesAnalytic(p);
      const cx = w / 2, cy = h / 2, sc = 6;
      const arrow = (F, ang, color) => {
        const r = (ang * Math.PI) / 180;
        const x2 = cx + Math.cos(r) * F * sc, y2 = cy - Math.sin(r) * F * sc;
        ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x2, y2, 5, 0, 7); ctx.fill();
      };
      arrow(p.F1, p.a1, '#4f8cff'); arrow(p.F2, p.a2, '#f08c00'); arrow(a.R, a.angle, '#37b24d');
      ctx.fillStyle = '#9aa0ae'; ctx.fillText(`Xanh F₁ · Cam F₂ · Lục hợp lực R=${fmt(a.R)} N`, 16, 20);
    },
  };
  (D[id] || (() => {}))();
}
function drawChart(id) {
  const cv = $('lab-chart'); if (!cv || !CHART_LABEL[id] || CHART_LABEL[id] === '—') return;
  const { ctx, w, h } = setupCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#101218'; ctx.fillRect(0, 0, w, h);
  if (history.length < 2) { ctx.fillStyle = '#9aa0ae'; ctx.fillText('Bấm Chạy để vẽ đồ thị…', 12, 20); return; }
  const vals = history.map((pt) => pt.v);
  let mn = Math.min(...vals), mx = Math.max(...vals);
  if (mx - mn < 1e-6) { mx += 1; mn -= 1; }
  ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 2; ctx.beginPath();
  history.forEach((pt, i) => {
    const x = 8 + (i / (history.length - 1)) * (w - 16);
    const y = h - 10 - ((pt.v - mn) / (mx - mn)) * (h - 24);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#9aa0ae'; ctx.fillText(`${CHART_LABEL[id]} — min ${fmt(mn)} · max ${fmt(mx)}`, 12, 16);
}

// ---------- UI ----------
function buildNav() {
  navEl.innerHTML = '';
  LABS.forEach((lab) => {
    const b = document.createElement('button');
    b.className = 'pack' + (lab.id === activeId ? ' active' : '');
    b.innerHTML = `<b>${lab.title}</b><span>${lab.desc}</span>`;
    b.onclick = () => selectLab(lab.id);
    navEl.appendChild(b);
  });
}
function renderPanel() {
  const lab = LABS.find((l) => l.id === activeId);
  params = { ...(DEFAULTS[activeId] || {}), ...(params || {}) };
  // Fresh defaults when switching labs (params object is per-lab).
  params = { ...DEFAULTS[activeId] };
  state = freshState(activeId, params);
  history = [];
  const defs = PARAM_DEFS[activeId] || [];
  const isCircuit = activeId === 'circuit';
  panelEl.innerHTML = `
    <h2 style="margin:4px 0">${lab.title}</h2>
    <p class="muted">${lab.desc}</p>
    <div class="actions" style="margin:8px 0">
      <button id="btn-run" class="primary">▶ Chạy</button>
      <button id="btn-pause">⏸ Tạm dừng</button>
      <button id="btn-reset">↺ Đặt lại</button>
      <label style="display:flex;align-items:center;gap:6px">Tốc độ
        <select id="sel-speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>
      </label>
      ${isCircuit ? `<label style="display:flex;align-items:center;gap:6px">Kiểu nối
        <select id="sel-mode"><option value="series">Nối tiếp</option><option value="parallel">Song song</option></select></label>` : ''}
    </div>
    <div id="lab-params" style="display:flex;flex-wrap:wrap;gap:12px;margin:8px 0"></div>
    <canvas id="lab-canvas" style="width:100%;height:360px;background:#101218;border:1px solid var(--border);border-radius:10px"></canvas>
    <h3 style="margin:12px 0 4px">Số đo trực tiếp</h3>
    <div id="lab-readouts" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px"></div>
    <h3 style="margin:12px 0 4px">Đồ thị</h3>
    <canvas id="lab-chart" style="width:100%;height:140px;background:#101218;border:1px solid var(--border);border-radius:10px"></canvas>
    <p class="muted" id="lab-formula"></p>`;
  const pWrap = $('lab-params');
  defs.forEach((d) => {
    const wrap = document.createElement('label');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-width:180px;flex:1';
    wrap.innerHTML = `<span>${d.label}: <b id="val-${d.key}">${fmt(params[d.key])} ${d.unit}</b></span>
      <input type="range" id="par-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${params[d.key]}">`;
    pWrap.appendChild(wrap);
    $(`par-${d.key}`).addEventListener('input', (e) => {
      params[d.key] = parseFloat(e.target.value);
      $(`val-${d.key}`).textContent = `${fmt(params[d.key])} ${d.unit}`;
      if (['lens', 'circuit', 'forces'].includes(activeId)) { state = freshState(activeId, params); }
      else if (activeId === 'wave') { /* live */ }
      else { state = freshState(activeId, params); history = []; }
      updateReadouts(); drawLab(activeId, state, params); drawChart(activeId);
    });
  });
  $('btn-run').onclick = () => { running = true; };
  $('btn-pause').onclick = () => { running = false; };
  $('btn-reset').onclick = () => { state = freshState(activeId, params); history = []; running = false; updateReadouts(); drawLab(activeId, state, params); drawChart(activeId); };
  $('sel-speed').onchange = (e) => { speed = parseFloat(e.target.value); };
  if (isCircuit) {
    $('sel-mode').onchange = (e) => { params.mode = e.target.value; updateReadouts(); drawLab(activeId, state, params); };
  }
  const formulas = {
    projectile: 'Công thức: tầm xa R = v₀²·sin2θ / g · độ cao cực đại H = v₀²·sin²θ / 2g.',
    pendulum: 'Công thức: chu kỳ T = 2π√(L/g) — độc lập với biên độ (góc nhỏ).',
    spring: 'Công thức: T = 2π√(m/k) · cơ năng E = ½kx² + ½mv² (không đổi nếu lực cản = 0).',
    collision: 'Va chạm đàn hồi: bảo toàn động lượng p và động năng — kiểm tra 2 số cuối bảng.',
    freefall: 'Công thức: t = √(2h/g) · v chạm đất = √(2gh).',
    incline: 'Gia tốc a = g(sinθ − μcosθ). Vật chỉ trượt khi tanθ > μ.',
    wave: 'Sóng: v = λf · giao thoa: cùng pha tăng cường, ngược pha (180°) triệt tiêu.',
    lens: 'Công thức thấu kính mỏng: 1/f = 1/d₀ + 1/dᵢ · độ phóng đại m = −dᵢ/d₀.',
    circuit: 'Nối tiếp: R = R₁+R₂ · Song song: 1/R = 1/R₁ + 1/R₂ · Định luật Ohm: V = IR.',
    circular: 'a hướng tâm = ω²r · F hướng tâm = mω²r · v = ωr.',
    friction: 'f nghỉ cực đại = μₙ·N · f động = μₖ·N · vật chỉ trượt khi F > f nghỉ cực đại.',
    forces: 'Hợp lực: Rₓ = ΣF·cosθ · R_y = ΣF·sinθ · cân bằng khi R = 0.',
  };
  $('lab-formula').textContent = formulas[activeId] || '';
  updateReadouts();
  drawLab(activeId, state, params);
  drawChart(activeId);
}
function updateReadouts() {
  const box = $('lab-readouts'); if (!box) return;
  box.innerHTML = readouts(activeId, state, params)
    .map(([k, v]) => `<div style="background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:8px"><div class="muted">${k}</div><b>${v}</b></div>`)
    .join('');
}
function selectLab(id) {
  activeId = id; running = false;
  cancelAnimationFrame(rafId);
  buildNav(); renderPanel();
}
function loop(ts) {
  rafId = requestAnimationFrame(loop);
  if (!running) { lastTs = ts; return; }
  const dt = Math.min(0.05, ((ts - lastTs) / 1000) || 0.016) * speed;
  lastTs = ts;
  // Sub-step for stability at 2x speed.
  const n = dt > 0.02 ? 2 : 1;
  for (let i = 0; i < n; i++) stepLab(activeId, state, params, dt / n);
  history.push({ t: state.t, v: chartValue(activeId, state, params) });
  if (history.length > 400) history.shift();
  if (['projectile', 'freefall', 'incline', 'collision'].includes(activeId)
    && ((state.landed || state.done) && activeId !== 'collision')) running = false;
  updateReadouts(); drawLab(activeId, state, params); drawChart(activeId);
}
function init() {
  buildNav();
  renderPanel();
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-help').onclick = () => { alert('12 phòng thí nghiệm: chọn phòng ở cột trái, chỉnh tham số, bấm Chạy. Số đo lý thuyết hiện cạnh số đo mô phỏng để đối chiếu.'); };
  rafId = requestAnimationFrame(loop);
}
document.addEventListener('DOMContentLoaded', init);
