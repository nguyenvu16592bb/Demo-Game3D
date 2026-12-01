// ik-smooth.js — làm mượt chuyển động IK: lọc target IK theo thời gian.
// Pure (không THREE, không DOM, không import module repo nào) — chạy được
// trong Node + trình duyệt, như js/clip-smooth.js.
//
// PHẠM VI — khác với js/clip-smooth.js (đã có, KHÔNG trùng):
//   - clip-smooth.js làm mượt TRACK QUATERNION của clip (per-bone quat
//     track, Savitzky-Golay trên quat, sửa spike, Catmull-Rom resample).
//   - Module này làm mượt CHUỖI TARGET IK (vị trí vec3 [x,y,z] theo thời
//     gian, đơn vị mét như GLB) TRƯỚC KHI đưa vào solver IK: One Euro
//     filter + Savitzky-Golay trên vec3 + ease in/out ở đầu/cuối IK.
//   - Không đụng tới quat track, không sửa clip, không thay solver IK.
//
// THUẬT TOÁN:
//   - One Euro filter (Casiez et al. 2012): low-pass thích ứng — tần số
//     cắt tăng theo tốc độ (cutoff = minCutoff + beta * |dx/dt|), nên lọc
//     nhiễu khi đứng yên mà vẫn theo kịp chuyển động nhanh. Mỗi trục lọc
//     độc lập bằng cùng một bộ tham số; dt lấy từ mảng times (clamp
//     [1e-4, 0.1] s để một khoảng trống bất thường không phá filter).
//   - Savitzky-Golay (làm mượt, giữ hình dạng tín hiệu tốt hơn trung bình
//     trượt): cửa sổ 5 bậc 2 ([-3,12,17,12,-3]/35), cửa sổ 7 bậc 2
//     ([-2,3,6,7,6,3,-2]/21). Với hệ số làm mượt (đạo hàm bậc 0), bậc 3
//     cho cùng hệ số với bậc 2 trên cửa sổ đối xứng — tham số poly 2/3
//     đều được chấp nhận và cho cùng kết quả (ghi rõ, không giả vờ khác).
//     Mẫu ở rìa (không đủ cửa sổ) giữ nguyên, như smoothQuatTrack.
//   - Ease in/out: trộn raw -> filtered bằng smoothstep trên easeFrames
//     mẫu đầu/cuối, để IK không giật khi bật/tắt.
//
// ĐO LƯỜNG: jitter = độ lệch chuẩn của độ lệch khỏi nội suy tuyến tính
// giữa 2 mẫu kề (p[i] - (p[i-1]+p[i+1])/2), tính bằng mm (nhân 1000,
// GLB dùng mét). Jitter 0 trên đường thẳng / chuyển động tuyến tính;
// nhiễu răng cưa (xen kẽ +/-) cho jitter lớn. measureJitterMm trả về
// cả meanAbsMm và maxMm để thấy cả nhiễu trung bình lẫn spike.
//
// Data model: samples là mảng phẳng [x,y,z] * n (Float32Array hoặc
// number[]), hoặc mảng các [x,y,z]. times là mảng giây tăng dần.
// Mọi hàm trả về mảng MỚI — input không bao giờ bị sửa.

export const IK_SMOOTH_VERSION = '1.0.0';

// ---------- helpers (local, không export) ----------
function _isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function _toFlat(samples) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (Array.isArray(samples[0])) {
    const out = new Float32Array(samples.length * 3);
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      if (!p || p.length < 3 || !_isFiniteNumber(p[0]) || !_isFiniteNumber(p[1]) || !_isFiniteNumber(p[2])) {
        throw new TypeError(`ik-smooth: sample ${i} phải là [x, y, z] số hữu hạn`);
      }
      out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
    }
    return out;
  }
  const flat = Float32Array.from(samples);
  if (flat.length % 3 !== 0) throw new TypeError('ik-smooth: samples phẳng phải có độ dài chia hết cho 3');
  for (let i = 0; i < flat.length; i++) {
    if (!Number.isFinite(flat[i])) throw new TypeError(`ik-smooth: sample chứa giá trị không hữu hạn ở index ${i}`);
  }
  return flat;
}

function _checkTimes(times, n) {
  if (!times || times.length !== n) throw new TypeError(`ik-smooth: times phải có đúng ${n} phần tử`);
  for (let i = 0; i < n; i++) {
    if (!_isFiniteNumber(times[i])) throw new TypeError(`ik-smooth: times[${i}] không phải số hữu hạn`);
    if (i > 0 && times[i] <= times[i - 1]) throw new RangeError(`ik-smooth: times phải tăng dần (times[${i}]=${times[i]} <= times[${i - 1}]=${times[i - 1]})`);
  }
}

function _clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Smoothstep 0->1 trên [0,1]: 3t^2 - 2t^3. Dùng cho ease in/out.
export function smoothstep(t) {
  const u = _clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

// Hệ số Savitzky-Golay làm mượt (đạo hàm bậc 0). Bậc 2 và bậc 3 cho cùng
// hệ số trên cửa sổ đối xứng — cả hai đều được chấp nhận.
const SG_COEFFS = {
  5: [-3, 12, 17, 12, -3, 35],
  7: [-2, 3, 6, 7, 6, 3, -2, 21],
};
export function savitzkyGolayCoeffs(window, poly = 2) {
  if (window !== 5 && window !== 7) throw new RangeError(`ik-smooth: SG window phải là 5 hoặc 7, got ${window}`);
  if (poly !== 2 && poly !== 3) throw new RangeError(`ik-smooth: SG poly phải là 2 hoặc 3, got ${poly}`);
  const c = SG_COEFFS[window];
  return { coeffs: c.slice(0, window).map((v) => v / c[window]), divisor: c[window], window, poly };
}

// ---------- 1) One Euro filter ----------
// Trả về bộ lọc 1 chiều có trạng thái: { filter(x, t), reset() }.
// freq: tần số lấy mẫu danh nghĩa (Hz) khi times không cho dt; minCutoff:
// tần số cắt khi đứng yên (Hz); beta: độ nhạy với tốc độ (Hz per (unit/s));
// dCutoff: tần số cắt của bộ lọc đạo hàm (Hz). Mặc định: minCutoff 1 Hz,
// beta 0.02, dCutoff 1 Hz — với target IK tính bằng mét, beta 0.02 nghĩa
// là tay di chuyển 1 m/s nâng cutoff thêm 0.02 Hz (gần như không đổi);
// beta lớn hơn (0.1-1) mới thấy thích ứng rõ — người gọi tự chọn theo
// thang đo của mình, hàm đo jitter cho biết hiệu quả thật.
export function createOneEuroFilter(opts = {}) {
  const freq = opts.freq !== undefined ? opts.freq : 30;
  const minCutoff = opts.minCutoff !== undefined ? opts.minCutoff : 1.0;
  const beta = opts.beta !== undefined ? opts.beta : 0.02;
  const dCutoff = opts.dCutoff !== undefined ? opts.dCutoff : 1.0;
  if (!(freq > 0)) throw new RangeError(`ik-smooth: OneEuro freq phải > 0, got ${freq}`);
  if (!(minCutoff > 0)) throw new RangeError(`ik-smooth: OneEuro minCutoff phải > 0, got ${minCutoff}`);
  if (!(beta >= 0)) throw new RangeError(`ik-smooth: OneEuro beta phải >= 0, got ${beta}`);
  if (!(dCutoff > 0)) throw new RangeError(`ik-smooth: OneEuro dCutoff phải > 0, got ${dCutoff}`);
  const alpha = (cutoff, dt) => {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  };
  let xPrev = null;
  let dxPrev = 0;
  let tPrev = null;
  let initialized = false;
  function reset() {
    xPrev = null; dxPrev = 0; tPrev = null; initialized = false;
  }
  function filter(x, t) {
    if (!_isFiniteNumber(x)) throw new TypeError('ik-smooth: OneEuro input phải là số hữu hạn');
    if (!initialized) {
      initialized = true; xPrev = x; dxPrev = 0; tPrev = (t === undefined ? 0 : t);
      return x;
    }
    let dt;
    if (t === undefined || tPrev === null) dt = 1 / freq;
    else dt = t - tPrev;
    dt = _clamp(dt, 1e-4, 0.1);
    tPrev = t;
    // Đạo hàm qua low-pass riêng (dCutoff), rồi cutoff thích ứng.
    const dx = (x - xPrev) / dt;
    const aD = alpha(dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * dxPrev;
    const cutoff = minCutoff + beta * Math.abs(dxHat);
    const a = alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * xPrev;
    xPrev = xHat; dxPrev = dxHat;
    return xHat;
  }
  return { filter, reset, params: { freq, minCutoff, beta, dCutoff } };
}

// One Euro trên vec3: 3 bộ lọc độc lập (x/y/z) cùng tham số.
export function createOneEuroVec3(opts = {}) {
  const filters = [createOneEuroFilter(opts), createOneEuroFilter(opts), createOneEuroFilter(opts)];
  return {
    filter(p, t) {
      return [filters[0].filter(p[0], t), filters[1].filter(p[1], t), filters[2].filter(p[2], t)];
    },
    reset() { for (const f of filters) f.reset(); },
    params: filters[0].params,
  };
}

// Lọc cả chuỗi target bằng One Euro. Trả về Float32Array mới cùng độ dài.
// opts: { freq, minCutoff, beta, dCutoff } (xem createOneEuroFilter).
export function oneEuroFilterSeries(samples, times, opts = {}) {
  const flat = _toFlat(samples);
  const n = Math.floor(flat.length / 3);
  const out = new Float32Array(flat.length);
  if (n === 0) return out;
  _checkTimes(times, n);
  const vec = createOneEuroVec3(opts);
  for (let i = 0; i < n; i++) {
    const p = vec.filter([flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]], times[i]);
    out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
  }
  return out;
}

// ---------- 2) Savitzky-Golay trên chuỗi vec3 ----------
// opts: { window: 5|7 (mặc định 5), poly: 2|3 (mặc định 2) }.
// Mẫu ở rìa (không đủ cửa sổ) giữ nguyên. Input không bị sửa.
export function savitzkyGolaySmoothSeries(samples, opts = {}) {
  const window = opts.window !== undefined ? opts.window : 5;
  const poly = opts.poly !== undefined ? opts.poly : 2;
  const { coeffs } = savitzkyGolayCoeffs(window, poly);
  const flat = _toFlat(samples);
  const n = Math.floor(flat.length / 3);
  const out = Float32Array.from(flat);
  const half = Math.floor(window / 2);
  if (n <= window) return out; // quá ngắn: không đủ cửa sổ, giữ nguyên
  for (let i = half; i < n - half; i++) {
    for (let k = 0; k < 3; k++) {
      let acc = 0;
      for (let w = -half; w <= half; w++) acc += flat[(i + w) * 3 + k] * coeffs[w + half];
      out[i * 3 + k] = acc;
    }
  }
  return out;
}

// ---------- 3) Ease in/out khi bắt đầu/kết thúc IK ----------
// easeWeights(n, easeFrames): trọng số trộn raw->filtered cho từng mẫu:
// 0 ở mẫu đầu, tăng smoothstep tới 1 sau easeFrames mẫu; 1 ở giữa;
// giảm smoothstep về 0 trong easeFrames mẫu cuối. easeFrames=0 -> toàn 1.
// Trả về Float64Array độ dài n.
export function easeWeights(n, easeFrames = 0) {
  const w = new Float64Array(n);
  const e = Math.max(0, Math.floor(easeFrames));
  for (let i = 0; i < n; i++) {
    let wi = 1;
    if (e > 0) {
      if (i < e) wi = smoothstep(i / e);
      else if (i >= n - e) wi = smoothstep((n - 1 - i) / e);
    }
    w[i] = wi;
  }
  return w;
}

// Trộn raw và filtered theo trọng số ease: out = raw*(1-w) + filtered*w.
// raw/filtered cùng độ dài; weights từ easeWeights() hoặc mảng tùy ý.
export function applyEaseBlend(raw, filtered, weights) {
  const r = _toFlat(raw);
  const f = _toFlat(filtered);
  if (r.length !== f.length) throw new TypeError('ik-smooth: raw và filtered phải cùng độ dài');
  const n = Math.floor(r.length / 3);
  if (!weights || weights.length !== n) throw new TypeError(`ik-smooth: weights phải có đúng ${n} phần tử`);
  const out = new Float32Array(r.length);
  for (let i = 0; i < n; i++) {
    const w = _clamp(weights[i], 0, 1);
    for (let k = 0; k < 3; k++) out[i * 3 + k] = r[i * 3 + k] * (1 - w) + f[i * 3 + k] * w;
  }
  return out;
}

// ---------- 4) Đo jitter ----------
// Jitter (mm): độ lệch chuẩn (RMS) của độ lệch khỏi nội suy tuyến tính
// giữa 2 mẫu kề: d[i] = p[i] - (p[i-1]+p[i+1])/2. samples tính bằng mét
// (GLB); unitScale=1000 đổi sang mm. Trả về { jitterMm, meanAbsMm,
// maxMm, count } — count là số mẫu trong (n-2). Chuỗi < 3 mẫu -> 0.
export function measureJitterMm(samples, opts = {}) {
  const unitScale = opts.unitScale !== undefined ? opts.unitScale : 1000;
  const flat = _toFlat(samples);
  const n = Math.floor(flat.length / 3);
  if (n < 3) return { jitterMm: 0, meanAbsMm: 0, maxMm: 0, count: 0 };
  let sumSq = 0;
  let sumAbs = 0;
  let maxMm = 0;
  let count = 0;
  for (let i = 1; i < n - 1; i++) {
    for (let k = 0; k < 3; k++) {
      const d = (flat[i * 3 + k] - (flat[(i - 1) * 3 + k] + flat[(i + 1) * 3 + k]) / 2) * unitScale;
      sumSq += d * d;
      sumAbs += Math.abs(d);
      if (Math.abs(d) > maxMm) maxMm = Math.abs(d);
      count++;
    }
  }
  return {
    jitterMm: Math.sqrt(sumSq / count),
    meanAbsMm: sumAbs / count,
    maxMm,
    count,
  };
}

// Tỉ lệ giảm jitter: { beforeMm, afterMm, reductionPct, factor }.
// factor = before/after (Infinity khi after=0 và before>0).
export function jitterReduction(beforeSamples, afterSamples, opts = {}) {
  const b = measureJitterMm(beforeSamples, opts);
  const a = measureJitterMm(afterSamples, opts);
  return {
    beforeMm: b.jitterMm,
    afterMm: a.jitterMm,
    reductionPct: b.jitterMm > 0 ? ((b.jitterMm - a.jitterMm) / b.jitterMm) * 100 : 0,
    factor: a.jitterMm > 0 ? b.jitterMm / a.jitterMm : (b.jitterMm > 0 ? Infinity : 1),
    before: b,
    after: a,
  };
}

// ---------- 5) Pipeline đầy đủ: One Euro -> Savitzky-Golay -> ease ----------
// opts: { oneEuro: {freq, minCutoff, beta, dCutoff}, sg: {window, poly},
//   easeFrames, skipOneEuro, skipSG }.
// Trả về { samples, jitterBefore, jitterAfter, reductionPct,
//   oneEuroApplied, sgApplied, easeFrames }.
// Thứ tự có lý do: One Euro khử nhiễu tần số cao theo thời gian thực,
// SG làm mượt tiếp hình dạng đường đi, ease chỉ trộn ở đầu/cuối.
export function smoothIkTargets(samples, times, opts = {}) {
  const flat = _toFlat(samples);
  const n = Math.floor(flat.length / 3);
  if (n === 0) {
    return { samples: new Float32Array(0), jitterBefore: measureJitterMm(flat), jitterAfter: measureJitterMm(flat), reductionPct: 0, oneEuroApplied: false, sgApplied: false, easeFrames: 0 };
  }
  _checkTimes(times, n);
  const jitterBefore = measureJitterMm(flat);
  let cur = flat;
  let oneEuroApplied = false;
  let sgApplied = false;
  if (!opts.skipOneEuro) {
    cur = oneEuroFilterSeries(cur, times, opts.oneEuro || {});
    oneEuroApplied = true;
  }
  if (!opts.skipSG) {
    cur = savitzkyGolaySmoothSeries(cur, opts.sg || {});
    sgApplied = true;
  }
  const easeFrames = opts.easeFrames !== undefined ? opts.easeFrames : 0;
  let out = cur;
  if (easeFrames > 0) {
    out = applyEaseBlend(flat, cur, easeWeights(n, easeFrames));
  }
  const jitterAfter = measureJitterMm(out);
  return {
    samples: out,
    jitterBefore,
    jitterAfter,
    reductionPct: jitterBefore.jitterMm > 0
      ? ((jitterBefore.jitterMm - jitterAfter.jitterMm) / jitterBefore.jitterMm) * 100 : 0,
    oneEuroApplied,
    sgApplied,
    easeFrames,
  };
}
