// model-optimizer-anim.js — Tối ưu ANIMATION cho rig (pure, Node + browser).
//
// Data model (không DOM, không THREE — thao tác trên dữ liệu track thuần):
//   track = { bone, axis, unit, times, values }
//     axis: 'rotation' | 'translation' | 'scale'
//     unit: 'quat' (rotation, 4 số/key [x,y,z,w])
//         | 'deg'  (rotation, Euler XYZ độ, 3 số/key)
//         | 'm'    (translation, 3 số/key, mét)
//         | 'unitless' (scale, 3 số/key)
//     times: giây, tăng dần. values: mảng phẳng, comps số/key theo unit.
//   clip = { name, duration, fps, tracks: [track] }
//   skeletonInfo (tùy chọn, cho measureClip FK cổ tay):
//     { bones: [{ name, parent: string|null, restOffset: [x,y,z] (m),
//                 restRotation?: [x,y,z,w] (node.rotation gốc, dùng khi
//                 xương không có track rotation) }],
//       wristBones: [tên cổ tay trái, phải], rootBone?: string }
//
// GHI RÕ — giới hạn thật, không phóng đại:
//   * Không có encoder Draco / meshopt trong trình duyệt — module này chỉ
//     tối ưu ở mức track/keyframe (bỏ track hằng, giảm keyframe, resample,
//     lượng tử float), không nén mesh bằng Draco/meshopt.
//   * Không xuất FBX trực tiếp — đầu ra là clip đã tối ưu trong cùng data
//     model; việc ghi lại GLB/FBX thuộc về builder tích hợp (dùng
//     js/export.js / GLTFExporter), module này không tự ghi file.
//   * Bỏ track hằng: CHỈ bỏ track hằng mà giá trị hằng = giá trị đồng nhất
//     (identity: rotation identity, translation 0, scale 1) — khi đó pose
//     tuyệt đối không đổi. Track hằng khác identity chỉ bỏ khi
//     opts.bakeConstants=true, và giá trị hằng được trả về trong `baked`
//     để bên tích hợp bake vào TRS gốc của node — nếu không bake, pose sẽ
//     sai. measureClip đo BIÊN ĐỘ khớp (range) nên không đổi khi bỏ track
//     hằng dù có bake hay không; nhưng pose tuyệt đối chỉ giữ nguyên khi
//     track hằng là identity hoặc đã được bake.
//   * bytesEst là ƯỚC TÍNH (keys × comps × bytes/số + 48 B overhead/track),
//     không phải kích thước file GLB thật (còn JSON, mesh, texture...).
//
// Quan hệ với module sẵn có (TÁI DÙNG bằng import, KHÔNG viết lại):
//   * js/clip-smooth.js — làm mượt clip (sửa spike); chạy TRƯỚC module này
//     trong pipeline (smooth → tối ưu). Module này không import nó để giữ
//     pure/standalone; builder tích hợp nối 2 bước lại.
//   * js/rigbiendang.js — chỉ import detectDeformation để KIỂM biến dạng
//     (bên tích hợp, không phải ở đây).
//   * js/lod.js / js/export.js — tối ưu mesh / xuất GLB (bên tích hợp).
//
// Thuật toán giảm keyframe: Ramer–Douglas–Peucker (RDP) trên từng track,
// sai số đo theo từng loại trục:
//   rotation (quat): góc (độ) giữa quat gốc tại t và quat nội suy slerp
//     giữa 2 key được giữ; rotation (deg): độ lệch Euclid của Euler.
//   translation: khoảng cách Euclid (m); scale: độ lệch tuyệt đối.
// RDP giữ key đầu + cuối; key giữa chỉ giữ khi sai số nội suy > ngưỡng.
// Sai số tối đa trả về là số ĐO LẠI trên toàn bộ key gốc (không phải ước
// tính), nên maxErrDeg ≤ rotTolDeg và maxErrMm ≤ posTolMm theo cấu trúc
// (nếu vượt — ví dụ do làm tròn float — test sẽ FAIL, không giấu).

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const DEFAULT_TOLERANCES = Object.freeze({
  rotTolDeg: 0.5, // xoay ≤ 0,5°
  posTolMm: 1, // vị trí ≤ 1 mm
  eps: 1e-4, // track được xem là hằng khi mọi giá trị lệch ≤ eps
  targetFps: 24,
  rotBits: 16,
  posBits: 16,
});

export const DEFAULT_GATES = Object.freeze({
  maxJointDevDeg: 0.5, // lệch biên độ khớp tối đa cho phép sau mỗi bước
  wristTravelRetentionPct: 98, // cổ tay phải giữ ≥ 98% quãng di chuyển
  maxErrDeg: 0.5,
  maxErrMm: 1,
});

const TRACK_OVERHEAD_BYTES = 48; // ước tính: accessor + sampler + JSON/track

// ---------- helpers ----------
export function trackComponents(track) {
  return track.unit === 'quat' ? 4 : 3;
}

export function trackKeyCount(track) {
  return track.times.length;
}

export function cloneTrack(track) {
  return {
    bone: track.bone,
    axis: track.axis,
    unit: track.unit,
    times: [...track.times],
    values: [...track.values],
    ...(track.quantizedBits != null ? { quantizedBits: track.quantizedBits } : {}),
  };
}

export function cloneClip(clip) {
  return {
    name: clip.name,
    duration: clip.duration,
    fps: clip.fps,
    tracks: clip.tracks.map(cloneTrack),
  };
}

export function trackBytesEst(track) {
  const bytesPerNum = (track.quantizedBits != null ? track.quantizedBits : 32) / 8;
  return trackKeyCount(track) * trackComponents(track) * bytesPerNum + TRACK_OVERHEAD_BYTES;
}

export function estimateClipBytes(clip) {
  return clip.tracks.reduce((s, t) => s + trackBytesEst(t), 0);
}

export function clipKeyCount(clip) {
  return clip.tracks.reduce((s, t) => s + trackKeyCount(t), 0);
}

// --- quat helpers (flat [x,y,z,w], tự viết — không phụ thuộc THREE) ---
function quatNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function quatAngleDeg(a, b) {
  // Góc giữa 2 rotation; q và -q là cùng 1 rotation nên dùng |dot|.
  let d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  if (d > 1) d = 1;
  return (2 * Math.acos(d)) * RAD2DEG;
}

function quatSlerp(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; } // shortest arc
  if (dot > 0.9995) {
    // Gần trùng: nlerp.
    return quatNormalize([
      a[0] + t * (bx - a[0]), a[1] + t * (by - a[1]),
      a[2] + t * (bz - a[2]), a[3] + t * (bw - a[3]),
    ]);
  }
  const theta = Math.acos(dot);
  const sin = Math.sin(theta);
  const s0 = Math.sin((1 - t) * theta) / sin;
  const s1 = Math.sin(t * theta) / sin;
  return [
    a[0] * s0 + bx * s1, a[1] * s0 + by * s1,
    a[2] * s0 + bz * s1, a[3] * s0 + bw * s1,
  ];
}

function eulerDegToQuat(e) {
  // Euler XYZ (độ) -> quat. Đủ cho đo biên độ / nội suy gần đúng của track deg.
  const [hx, hy, hz] = [e[0] * DEG2RAD / 2, e[1] * DEG2RAD / 2, e[2] * DEG2RAD / 2];
  const cx = Math.cos(hx), sx = Math.sin(hx);
  const cy = Math.cos(hy), sy = Math.sin(hy);
  const cz = Math.cos(hz), sz = Math.sin(hz);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function keyAt(track, i) {
  const n = trackComponents(track);
  return track.values.slice(i * n, i * n + n);
}

// Nội suy giá trị track tại thời điểm t (slerp cho quat, lerp cho vec).
export function sampleTrack(track, t) {
  const n = trackComponents(track);
  const { times } = track;
  if (times.length === 0) return null;
  if (t <= times[0]) return keyAt(track, 0);
  if (t >= times[times.length - 1]) return keyAt(track, times.length - 1);
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const span = times[hi] - times[lo];
  const a = span > 0 ? (t - times[lo]) / span : 0;
  const v0 = keyAt(track, lo), v1 = keyAt(track, hi);
  if (track.unit === 'quat') return quatSlerp(v0, v1, a);
  const out = new Array(n);
  for (let k = 0; k < n; k++) out[k] = v0[k] + (v1[k] - v0[k]) * a;
  return out;
}

// ---------- 1) dropConstantTracks ----------
function identityValue(track) {
  if (track.axis === 'rotation') return track.unit === 'quat' ? [0, 0, 0, 1] : [0, 0, 0];
  if (track.axis === 'translation') return [0, 0, 0];
  return [1, 1, 1]; // scale
}

// Đo độ lệch lớn nhất của 1 track so với key đầu (độ cho rotation, đơn vị
// gốc cho vec). Dùng chung cho isConstantTrack + đo sai số.
function trackMaxDevFromFirst(track) {
  const n = trackComponents(track);
  const first = keyAt(track, 0);
  let maxDev = 0;
  for (let i = 1; i < track.times.length; i++) {
    const v = keyAt(track, i);
    let d;
    if (track.unit === 'quat') d = quatAngleDeg(first, v);
    else {
      d = 0;
      for (let k = 0; k < n; k++) d = Math.max(d, Math.abs(v[k] - first[k]));
    }
    if (d > maxDev) maxDev = d;
  }
  return maxDev;
}

export function isConstantTrack(track, eps = DEFAULT_TOLERANCES.eps) {
  if (track.times.length <= 1) return { constant: true, maxDev: 0, value: keyAt(track, 0) };
  // eps cho quat là độ; cho vec là đơn vị gốc (m / unitless / deg).
  const maxDev = trackMaxDevFromFirst(track);
  const tol = track.unit === 'quat' ? eps * RAD2DEG : eps;
  // eps mặc định 1e-4: với quat hiểu là ~1e-4 rad ≈ 0,0057° — dùng ngưỡng
  // góc trực tiếp: maxDev(độ) ≤ eps*RAD2DEG. Với vec: lệch tuyệt đối ≤ eps.
  return { constant: maxDev <= tol, maxDev, value: keyAt(track, 0) };
}

function isIdentityValue(track, value, eps = DEFAULT_TOLERANCES.eps) {
  const id = identityValue(track);
  if (track.unit === 'quat') return quatAngleDeg(value, id) <= Math.max(eps * RAD2DEG, 0.01);
  const n = trackComponents(track);
  for (let k = 0; k < n; k++) if (Math.abs(value[k] - id[k]) > eps) return false;
  return true;
}

export function dropConstantTracks(clip, opts = {}) {
  const { eps = DEFAULT_TOLERANCES.eps, bakeConstants = false } = opts;
  const kept = [];
  const dropped = [];
  const baked = [];
  let bytesSavedEst = 0;
  for (const track of clip.tracks) {
    const { constant, value } = isConstantTrack(track, eps);
    if (!constant) { kept.push(cloneTrack(track)); continue; }
    if (isIdentityValue(track, value, eps)) {
      dropped.push({ bone: track.bone, axis: track.axis, constant: value, baked: false });
      bytesSavedEst += trackBytesEst(track);
    } else if (bakeConstants) {
      // Track hằng khác identity: chỉ bỏ khi caller bake giá trị vào TRS
      // gốc của node. Trả về `baked` để bên tích hợp thực hiện việc đó.
      dropped.push({ bone: track.bone, axis: track.axis, constant: value, baked: true });
      baked.push({ bone: track.bone, axis: track.axis, value: [...value] });
      bytesSavedEst += trackBytesEst(track);
    } else {
      kept.push(cloneTrack(track)); // giữ lại — bỏ sẽ đổi pose tuyệt đối
    }
  }
  const out = cloneClip(clip);
  out.tracks = kept;
  return { clip: out, dropped, baked, bytesSavedEst };
}

// ---------- 2) reduceKeyframes (RDP) ----------
// Sai số nội suy của key k giữa 2 key giữ (i0,i1) — cùng đơn vị đo với tol.
function interpError(track, i0, i1, k) {
  const t0 = track.times[i0], t1 = track.times[i1], tk = track.times[k];
  const a = t1 > t0 ? (tk - t0) / (t1 - t0) : 0;
  const v0 = keyAt(track, i0), v1 = keyAt(track, i1), vk = keyAt(track, k);
  if (track.unit === 'quat') {
    return quatAngleDeg(vk, quatSlerp(v0, v1, a)); // độ
  }
  const n = trackComponents(track);
  let d = 0;
  for (let c = 0; c < n; c++) {
    const interp = v0[c] + (v1[c] - v0[c]) * a;
    d = Math.max(d, Math.abs(vk[c] - interp));
  }
  // translation: trả về khoảng cách Euclid (m) thay vì max-component.
  if (track.axis === 'translation') {
    let s = 0;
    for (let c = 0; c < n; c++) {
      const interp = v0[c] + (v1[c] - v0[c]) * a;
      s += (vk[c] - interp) ** 2;
    }
    return Math.sqrt(s);
  }
  return d;
}

function reduceTrackRDP(track, tol) {
  const n = track.times.length;
  if (n <= 2) return track;
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop();
    if (i1 - i0 < 2) continue;
    let worst = -1, worstErr = 0;
    for (let k = i0 + 1; k < i1; k++) {
      const e = interpError(track, i0, i1, k);
      if (e > worstErr) { worstErr = e; worst = k; }
    }
    if (worst >= 0 && worstErr > tol) {
      keep[worst] = 1;
      stack.push([i0, worst], [worst, i1]);
    }
  }
  const idx = [];
  for (let i = 0; i < n; i++) if (keep[i]) idx.push(i);
  const comps = trackComponents(track);
  const times = idx.map((i) => track.times[i]);
  const values = [];
  for (const i of idx) for (let c = 0; c < comps; c++) values.push(track.values[i * comps + c]);
  return { ...cloneTrack(track), times, values };
}

// Đo sai số tối đa của track rút gọn so với track gốc (tại mọi key gốc).
function measureReducedError(orig, reduced) {
  let maxErrDeg = 0, maxErrMm = 0;
  for (let i = 0; i < orig.times.length; i++) {
    const t = orig.times[i];
    const origV = keyAt(orig, i);
    const redV = sampleTrack(reduced, t);
    if (orig.unit === 'quat') {
      maxErrDeg = Math.max(maxErrDeg, quatAngleDeg(origV, redV));
    } else if (orig.unit === 'deg') {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(origV[c] - redV[c]));
      maxErrDeg = Math.max(maxErrDeg, d);
    } else if (orig.axis === 'translation') {
      let s = 0;
      for (let c = 0; c < 3; c++) s += (origV[c] - redV[c]) ** 2;
      maxErrMm = Math.max(maxErrMm, Math.sqrt(s) * 1000);
    } else {
      // scale: độ lệch tuyệt đối, quy ra mm-equivalent (×1000) để chung cổng.
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(origV[c] - redV[c]));
      maxErrMm = Math.max(maxErrMm, d * 1000);
    }
  }
  return { maxErrDeg, maxErrMm };
}

export function reduceKeyframes(clip, opts = {}) {
  const { rotTolDeg = DEFAULT_TOLERANCES.rotTolDeg, posTolMm = DEFAULT_TOLERANCES.posTolMm } = opts;
  const keysBefore = clipKeyCount(clip);
  let maxErrDeg = 0, maxErrMm = 0;
  const out = cloneClip(clip);
  out.tracks = clip.tracks.map((track) => {
    let tol;
    if (track.unit === 'quat' || track.unit === 'deg') tol = rotTolDeg;
    else if (track.axis === 'translation') tol = posTolMm / 1000; // m
    else tol = posTolMm / 1000; // scale: đơn vị tuyệt đối
    const reduced = reduceTrackRDP(track, tol);
    const e = measureReducedError(track, reduced);
    maxErrDeg = Math.max(maxErrDeg, e.maxErrDeg);
    maxErrMm = Math.max(maxErrMm, e.maxErrMm);
    return reduced;
  });
  return { clip: out, keysBefore, keysAfter: clipKeyCount(out), maxErrDeg, maxErrMm };
}

// ---------- 3) resampleClip ----------
// Biên độ đỉnh của 1 track = độ lệch lớn nhất so với key đầu.
function trackPeak(track) {
  return trackMaxDevFromFirst(track);
}

export function resampleClip(clip, targetFps) {
  const fpsBefore = clip.fps || 0;
  const keysBefore = clipKeyCount(clip);
  if (!targetFps || targetFps <= 0 || (fpsBefore && targetFps >= fpsBefore)) {
    return { clip: cloneClip(clip), fpsBefore, fpsAfter: fpsBefore, keysBefore, keysAfter: keysBefore, peakRetentionPct: 100, revertedTracks: [], note: 'no-op: targetFps >= fps gốc' };
  }
  const duration = clip.duration;
  const outTimes = [];
  const step = 1 / targetFps;
  for (let t = 0; t < duration - 1e-9; t += step) outTimes.push(+t.toFixed(6));
  if (outTimes[outTimes.length - 1] < duration - 1e-9) outTimes.push(duration);
  const revertedTracks = [];
  let worstRetention = 100;
  let maxErrDeg = 0, maxErrMm = 0;
  const out = cloneClip(clip);
  out.fps = targetFps;
  out.tracks = clip.tracks.map((track) => {
    const comps = trackComponents(track);
    const values = [];
    for (const t of outTimes) {
      const v = sampleTrack(track, t);
      for (let c = 0; c < comps; c++) values.push(v[c]);
    }
    let candidate = { ...cloneTrack(track), times: [...outTimes], values };
    // Cổng giữ biên độ đỉnh: nếu resample làm mất > 1% biên độ đỉnh của
    // track này (đỉnh rơi giữa 2 mẫu), giữ nguyên track gốc.
    const before = trackPeak(track);
    const after = trackPeak(candidate);
    let retention = 100;
    if (before > 1e-9) retention = (after / before) * 100;
    if (retention < 99) {
      revertedTracks.push({ bone: track.bone, axis: track.axis, retentionPct: +retention.toFixed(2) });
      candidate = cloneTrack(track);
      retention = 100;
    }
    if (retention < worstRetention) worstRetention = retention;
    const e = measureReducedError(track, candidate);
    maxErrDeg = Math.max(maxErrDeg, e.maxErrDeg);
    maxErrMm = Math.max(maxErrMm, e.maxErrMm);
    return candidate;
  });
  return {
    clip: out, fpsBefore, fpsAfter: targetFps,
    keysBefore, keysAfter: clipKeyCount(out),
    peakRetentionPct: +worstRetention.toFixed(2),
    revertedTracks, maxErrDeg, maxErrMm,
  };
}

// ---------- 4) quantizeClip ----------
// Lượng tử rồi giải lượng tử ngay trong clip (clip vẫn dùng trực tiếp
// được); maxErr đo được là sai số thật của biểu diễn đã lượng tử.
// bytesEst dùng quantizedBits nên phản ánh kích thước sau lượng tử.
function quantizeValue(v, bits, min, max) {
  if (max <= min) return v;
  const levels = 2 ** bits - 1;
  const q = Math.round(((v - min) / (max - min)) * levels);
  return min + (q / levels) * (max - min);
}

export function quantizeClip(clip, opts = {}) {
  const { rotBits = DEFAULT_TOLERANCES.rotBits, posBits = DEFAULT_TOLERANCES.posBits } = opts;
  let maxErrDeg = 0, maxErrMm = 0;
  const out = cloneClip(clip);
  out.tracks = clip.tracks.map((track) => {
    const comps = trackComponents(track);
    const n = track.times.length;
    const bits = track.unit === 'quat' ? rotBits : posBits;
    const values = [...track.values];
    if (track.unit === 'quat') {
      // Quat: lượng tử từng component trên [-1, 1], rồi chuẩn hóa lại.
      for (let i = 0; i < n; i++) {
        const q = [];
        for (let c = 0; c < 4; c++) q.push(quantizeValue(values[i * 4 + c], bits, -1, 1));
        const nq = quatNormalize(q);
        for (let c = 0; c < 4; c++) values[i * 4 + c] = nq[c];
      }
    } else {
      // Vec: lượng tử từng component trên [min,max] riêng của track.
      for (let c = 0; c < comps; c++) {
        let mn = Infinity, mx = -Infinity;
        for (let i = 0; i < n; i++) {
          const v = values[i * comps + c];
          if (v < mn) mn = v; if (v > mx) mx = v;
        }
        for (let i = 0; i < n; i++) values[i * comps + c] = quantizeValue(values[i * comps + c], bits, mn, mx);
      }
    }
    const qTrack = { ...cloneTrack(track), values, quantizedBits: bits };
    const e = measureReducedError(track, qTrack);
    maxErrDeg = Math.max(maxErrDeg, e.maxErrDeg);
    maxErrMm = Math.max(maxErrMm, e.maxErrMm);
    return qTrack;
  });
  return { clip: out, maxErrDeg, maxErrMm, rotBits, posBits };
}

// ---------- 5) measureClip ----------
// jointRangesDeg: biên độ góc từng khớp = góc lớn nhất so với key đầu
// (pose nghỉ của track). wristTravelM: quãng đường cổ tay đi được (tổng
// độ dài quỹ đạo, FK qua chain từ skeletonInfo); null khi không đủ thông
// tin xương (không bịa số).
function trackRotationQuat(track, t) {
  const v = sampleTrack(track, t);
  if (track.unit === 'quat') return quatNormalize(v);
  return eulerDegToQuat(v); // unit 'deg'
}

function buildFkChains(skeletonInfo) {
  // Map bone -> {parent, restOffset}. Trả về chain root->wrist cho mỗi wrist.
  if (!skeletonInfo || !Array.isArray(skeletonInfo.bones)) return null;
  const byName = new Map(skeletonInfo.bones.map((b) => [b.name, b]));
  const chains = [];
  for (const wrist of skeletonInfo.wristBones || []) {
    const chain = [];
    let cur = byName.get(wrist);
    const guard = new Set();
    while (cur && !guard.has(cur.name)) {
      guard.add(cur.name);
      chain.unshift(cur);
      cur = cur.parent ? byName.get(cur.parent) : null;
    }
    if (chain.length >= 2) chains.push({ wrist, chain });
  }
  return chains.length ? { byName, chains } : null;
}

function quatRotateVec(q, v) {
  // q * v * q^-1 (q unit).
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function wristPositionsAt(clip, fk, t) {
  // FK: world pos của cổ tay tại thời điểm t.
  const rotByBone = new Map();
  const transByBone = new Map();
  for (const track of clip.tracks) {
    if (track.axis === 'rotation') rotByBone.set(track.bone, trackRotationQuat(track, t));
    else if (track.axis === 'translation') transByBone.set(track.bone, sampleTrack(track, t));
  }
  const out = {};
  for (const { wrist, chain } of fk.chains) {
    let pos = [0, 0, 0];
    let rot = [0, 0, 0, 1];
    for (const bone of chain) {
      const off = bone.restOffset || [0, 0, 0];
      // Offset nghỉ được xoay bởi rotation tích lũy của các khớp cha.
      const rotated = quatRotateVec(rot, off);
      pos = [pos[0] + rotated[0], pos[1] + rotated[1], pos[2] + rotated[2]];
      // Xương không có track rotation dùng restRotation gốc của node (nếu có).
      const local = rotByBone.get(bone.name) || (bone.restRotation ? quatNormalize(bone.restRotation) : null);
      if (local) rot = quatMultiply(rot, local);
    }
    // Root motion: translation track của bone đầu chain (root) cộng thêm.
    const rootTrans = transByBone.get(chain[0].name);
    if (rootTrans) pos = [pos[0] + rootTrans[0], pos[1] + rootTrans[1], pos[2] + rootTrans[2]];
    out[wrist] = pos;
  }
  return out;
}

export function measureClip(clip, skeletonInfo = null) {
  const jointRangesDeg = {};
  let maxJointRangeDeg = 0;
  for (const track of clip.tracks) {
    if (track.axis !== 'rotation') continue;
    let range = 0;
    const first = keyAt(track, 0);
    const firstQ = track.unit === 'quat' ? quatNormalize(first) : eulerDegToQuat(first);
    for (let i = 0; i < track.times.length; i++) {
      const v = keyAt(track, i);
      const q = track.unit === 'quat' ? quatNormalize(v) : eulerDegToQuat(v);
      range = Math.max(range, quatAngleDeg(firstQ, q));
    }
    // Cùng 1 bone có thể có nhiều track rotation (hiếm): giữ max.
    jointRangesDeg[track.bone] = Math.max(jointRangesDeg[track.bone] || 0, range);
    if (range > maxJointRangeDeg) maxJointRangeDeg = range;
  }

  let wristTravelM = null;
  let wristRangeM = null;
  const wristTravelByBone = {};
  const fk = buildFkChains(skeletonInfo);
  if (fk) {
    // Mẫu tại hợp các thời điểm của mọi track (giới hạn 2000 mẫu).
    const timeSet = new Set();
    for (const track of clip.tracks) for (const t of track.times) timeSet.add(t);
    let sampleTimes = [...timeSet].sort((a, b) => a - b);
    if (sampleTimes.length > 2000) {
      const stride = Math.ceil(sampleTimes.length / 2000);
      sampleTimes = sampleTimes.filter((_, i) => i % stride === 0);
      if (sampleTimes[sampleTimes.length - 1] !== clip.duration) sampleTimes.push(clip.duration);
    }
    let maxTravel = 0, maxRange = 0;
    for (const { wrist } of fk.chains) {
      let prev = null, travel = 0, minP = null, maxP = null;
      const pts = [];
      for (const t of sampleTimes) {
        const p = wristPositionsAt(clip, fk, t)[wrist];
        pts.push(p);
        if (prev) {
          travel += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
        }
        prev = p;
      }
      // Range = khoảng cách lớn nhất giữa 2 điểm bất kỳ (xấp xỉ qua bbox).
      let range = 0;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]);
          if (d > range) range = d;
        }
      }
      wristTravelByBone[wrist] = +travel.toFixed(4);
      if (travel > maxTravel) maxTravel = travel;
      if (range > maxRange) maxRange = range;
    }
    wristTravelM = +maxTravel.toFixed(4);
    wristRangeM = +maxRange.toFixed(4);
  }

  return {
    name: clip.name,
    duration: clip.duration,
    fps: clip.fps,
    keys: clipKeyCount(clip),
    channels: clip.tracks.length,
    bytesEst: estimateClipBytes(clip),
    jointRangesDeg,
    maxJointRangeDeg: +maxJointRangeDeg.toFixed(3),
    wristTravelM,
    wristRangeM,
    wristTravelByBone,
    wristBonesUsed: fk ? fk.chains.map((c) => c.wrist) : [],
  };
}

// ---------- 6) optimizeClipAutoClaw ----------
// Vòng AutoClaw: đo gốc → áp từng bước → ĐO LẠI sau mỗi bước → cổng chất
// lượng → bước nào rớt cổng thì ROLLBACK bước đó và ghi vào report.
// Không bao giờ báo "giữ chất lượng" khi số đo nói khác.
export function optimizeClipAutoClaw(clip, skeletonInfo = null, gates = {}, opts = {}) {
  const g = { ...DEFAULT_GATES, ...gates };
  const o = { ...DEFAULT_TOLERANCES, ...opts };
  const baseline = measureClip(clip, skeletonInfo);
  let current = cloneClip(clip);
  const steps = [];

  function checkStep(stepName, before, after, stepErr) {
    const mAfter = measureClip(after, skeletonInfo);
    let maxJointDevDeg = 0;
    for (const bone of new Set([...Object.keys(baseline.jointRangesDeg), ...Object.keys(mAfter.jointRangesDeg)])) {
      const d = Math.abs((mAfter.jointRangesDeg[bone] || 0) - (baseline.jointRangesDeg[bone] || 0));
      if (d > maxJointDevDeg) maxJointDevDeg = d;
    }
    let wristRetention = null;
    if (baseline.wristTravelM != null && baseline.wristTravelM > 1e-9 && mAfter.wristTravelM != null) {
      wristRetention = (mAfter.wristTravelM / baseline.wristTravelM) * 100;
    }
    const reasons = [];
    if (maxJointDevDeg > g.maxJointDevDeg) reasons.push(`jointDev ${maxJointDevDeg.toFixed(3)}° > ${g.maxJointDevDeg}°`);
    if (wristRetention != null && wristRetention < g.wristTravelRetentionPct) {
      reasons.push(`wristRetention ${wristRetention.toFixed(1)}% < ${g.wristTravelRetentionPct}%`);
    }
    if ((stepErr.maxErrDeg || 0) > g.maxErrDeg) reasons.push(`maxErr ${(stepErr.maxErrDeg || 0).toFixed(3)}° > ${g.maxErrDeg}°`);
    if ((stepErr.maxErrMm || 0) > g.maxErrMm) reasons.push(`maxErr ${(stepErr.maxErrMm || 0).toFixed(2)}mm > ${g.maxErrMm}mm`);
    // Cổng kích thước: bước tối ưu không được làm file LỚN hơn. (Thực tế
    // gặp: resample 24fps trên clip đã RDP-rút gọn làm tăng keys 204→1287
    // vì lưới đều dày hơn các key thưa còn lại — bước đó phải rollback
    // dù chất lượng vẫn đạt.)
    if (mAfter.bytesEst > before.bytesEst) reasons.push(`tăng bytes ${before.bytesEst} -> ${mAfter.bytesEst}`);
    const passed = reasons.length === 0;
    return {
      name: stepName,
      keysBefore: before.keys, keysAfter: mAfter.keys,
      bytesBefore: before.bytesEst, bytesAfter: mAfter.bytesEst,
      maxJointDevDeg: +maxJointDevDeg.toFixed(3),
      wristTravelRetentionPct: wristRetention == null ? null : +wristRetention.toFixed(2),
      maxErrDeg: +(stepErr.maxErrDeg || 0).toFixed(4),
      maxErrMm: +(stepErr.maxErrMm || 0).toFixed(3),
      passed, rolledBack: !passed,
      reason: passed ? '' : reasons.join('; '),
    };
  }

  function runStep(name, fn) {
    const beforeMeasure = measureClip(current, skeletonInfo);
    const beforeClip = current;
    const result = fn(current);
    const afterClip = result.clip;
    const stepErr = { maxErrDeg: result.maxErrDeg || 0, maxErrMm: result.maxErrMm || 0 };
    const rec = checkStep(name, beforeMeasure, afterClip, stepErr);
    if (rec.passed) {
      current = afterClip;
    } else {
      current = beforeClip; // ROLLBACK: giữ clip trước bước này
      rec.keysAfter = beforeMeasure.keys;
      rec.bytesAfter = beforeMeasure.bytesEst;
    }
    steps.push(rec);
    return result;
  }

  runStep('dropConstantTracks', (c) => dropConstantTracks(c, { eps: o.eps, bakeConstants: !!o.bakeConstants }));
  runStep('reduceKeyframes', (c) => reduceKeyframes(c, { rotTolDeg: o.rotTolDeg, posTolMm: o.posTolMm }));
  runStep('resampleClip', (c) => resampleClip(c, o.targetFps));
  runStep('quantizeClip', (c) => quantizeClip(c, { rotBits: o.rotBits, posBits: o.posBits }));

  const final = measureClip(current, skeletonInfo);
  const totalReductionPct = baseline.bytesEst > 0
    ? +(((baseline.bytesEst - final.bytesEst) / baseline.bytesEst) * 100).toFixed(2)
    : 0;
  return {
    clip: current,
    report: { steps, baseline, final, totalReductionPct },
  };
}
