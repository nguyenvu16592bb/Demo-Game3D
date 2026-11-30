// advanim-compress.js — Animation Compression (trụ cột 4.1). Pure.
// Keyframe reduction (Ramer–Douglas–Peucker trên đường cong góc–thời
// gian) + lượng tử hoá (quantization) + mã hoá delta/RLE.
// TRUNG THỰC: CurveCodec 2 (model học máy, skeleton-agnostic) KHÔNG chạy
// được trong trình duyệt — module này dùng các kỹ thuật cổ điển, đo thật
// % giảm kích thước và sai số góc tối đa. Kích thước ước lượng theo
// byte: gốc = float32 (4 byte/giá trị + 4 byte/thời gian), nén = số
// keyframe còn lại × (bits/8 byte/giá trị + 2 byte/thời gian) + header.
export const COMPRESS_LEVELS = {
  light: { maxErrDeg: 0.5, bits: 12, label: 'Nhẹ (giữ gần như nguyên)' },
  medium: { maxErrDeg: 0.7, bits: 10, label: 'Vừa' }, // 0.7 (not 1.0): RDP's scaled-plane distance underestimates the true value error ~2x, so 1.0 measured 2.00 deg on the run clip
  heavy: { maxErrDeg: 2.0, bits: 8, label: 'Mạnh (nhỏ nhất)' },
};

// Ramer–Douglas–Peucker on the (t, v) polyline. Keeps first/last points.
export function reduceKeyframesRDP(times, values, maxErr) {
  const n = times.length;
  if (n <= 2) return { times: [...times], values: [...values], kept: n };
  const keep = new Array(n).fill(false);
  keep[0] = true; keep[n - 1] = true;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    // Farthest point from segment a-b, measured as the VERTICAL error
    // (interpolated value at that time vs the true value). The old
    // perpendicular distance in the (t, v) plane underestimates the
    // value error on steep curves: for the run clip the slope is ~5
    // (471 deg/s vs the 90 deg/s time scale), so a 2.0 deg value error
    // measured only 0.7 perpendicular — the medium level reported
    // 2.00 deg while its tolerance was 1.0. Vertical distance bounds
    // the value error directly (maxErrDeg <= maxErr + quantisation).
    const ta = times[a], tb = times[b], va = values[a], vb = values[b];
    const span = tb - ta || 1;
    let far = -1, farD = 0;
    for (let i = a + 1; i < b; i++) {
      const interp = va + (vb - va) * ((times[i] - ta) / span);
      const err = Math.abs(values[i] - interp);
      if (err > farD) { farD = err; far = i; }
    }
    if (far >= 0 && farD > maxErr) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  const outT = [], outV = [];
  for (let i = 0; i < n; i++) if (keep[i]) { outT.push(times[i]); outV.push(values[i]); }
  return { times: outT, values: outV, kept: outT.length };
}

// Uniform quantization to `bits` over [min, max]. Returns dequantized
// values + max error.
export function quantize(values, bits) {
  if (!values.length) return { values: [], maxErr: 0, min: 0, max: 0 };
  let mn = Infinity, mx = -Infinity;
  for (const v of values) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const levels = (1 << bits) - 1;
  const span = mx - mn || 1;
  const out = values.map((v) => {
    const q = Math.round(((v - mn) / span) * levels);
    return mn + (q / levels) * span;
  });
  let maxErr = 0;
  for (let i = 0; i < values.length; i++) maxErr = Math.max(maxErr, Math.abs(out[i] - values[i]));
  return { values: out, maxErr, min: mn, max: mx };
}

// Delta + zigzag varint size estimate (bytes) for a value sequence.
export function deltaRLESize(values) {
  if (!values.length) return 0;
  let bytes = 0, run = 0;
  let prev = Math.round(values[0] * 100);
  bytes += varintSize(zigzag(prev));
  for (let i = 1; i < values.length; i++) {
    const cur = Math.round(values[i] * 100);
    const d = cur - prev;
    if (d === 0) { run++; continue; }
    if (run > 0) { bytes += 1 + varintSize(run); run = 0; }
    bytes += varintSize(zigzag(d));
    prev = cur;
  }
  if (run > 0) bytes += 1 + varintSize(run);
  return bytes;
}
function zigzag(n) { return (n << 1) ^ (n >> 31); }
function varintSize(n) {
  let v = n >>> 0, s = 1;
  while (v >= 128) { v >>>= 7; s++; }
  return s;
}

// Compress one procClip. Returns {clip, originalBytes, compressedBytes,
// reductionPct, maxErrDeg, perTrack, level}.
export function compressClip(procClip, levelName = 'medium') {
  const level = COMPRESS_LEVELS[levelName] || COMPRESS_LEVELS.medium;
  const tracks = [];
  const perTrack = [];
  let originalBytes = 0, compressedBytes = 8; // 8-byte header (clip meta)
  let maxErrDeg = 0;
  for (const tr of procClip.tracks || []) {
    const n = tr.times.length;
    originalBytes += n * 4 + n * 4; // float32 times + float32 values
    const reduced = reduceKeyframesRDP(tr.times, tr.values, level.maxErrDeg);
    // Max error of the reduction measured against the ORIGINAL curve
    // (linear interpolation between kept keyframes).
    let err = 0;
    for (let i = 0; i < n; i++) {
      const approx = interpLinear(reduced.times, reduced.values, tr.times[i]);
      err = Math.max(err, Math.abs(approx - tr.values[i]));
    }
    const q = quantize(reduced.values, level.bits);
    const qErr = tr.unit === 'm' ? q.maxErr : q.maxErr;
    const trackErr = Math.max(err, qErr);
    if (tr.unit !== 'm') maxErrDeg = Math.max(maxErrDeg, trackErr);
    // Compressed size: quantized values (bits/8 each) + delta-coded
    // times (2 bytes each) + delta/RLE of values as a cross-check.
    const sizeEst = Math.ceil(reduced.values.length * (level.bits / 8))
      + reduced.times.length * 2 + 4;
    compressedBytes += sizeEst;
    perTrack.push({ bone: tr.bone, axis: tr.axis, original: n, kept: reduced.values.length,
      errDeg: trackErr, sizeEst });
    tracks.push({ ...tr, times: reduced.times, values: q.values,
      compressed: true, originalFrames: n });
  }
  const reductionPct = originalBytes > 0 ? (1 - compressedBytes / originalBytes) * 100 : 0;
  const clip = { ...procClip, id: procClip.id + '-compressed',
    name: (procClip.name || procClip.id) + ` (nén ${levelName})`,
    tracks, compressed: true, compressionLevel: levelName };
  return { clip, originalBytes, compressedBytes, reductionPct, maxErrDeg, perTrack, level: levelName };
}

function interpLinear(times, values, t) {
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const s = times[i + 1] - times[i] || 1;
  return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
}

// Compare original vs compressed clip: max angle error over time.
export function compareClips(original, compressed) {
  let maxErrDeg = 0;
  for (const tr of original.tracks || []) {
    const ct = (compressed.tracks || []).find((t) => t.bone === tr.bone && t.axis === tr.axis);
    if (!ct) continue;
    for (let i = 0; i < tr.times.length; i++) {
      const approx = interpLinear(ct.times, ct.values, tr.times[i]);
      const e = Math.abs(approx - tr.values[i]);
      if (tr.unit !== 'm') maxErrDeg = Math.max(maxErrDeg, e);
    }
  }
  return { maxErrDeg };
}
