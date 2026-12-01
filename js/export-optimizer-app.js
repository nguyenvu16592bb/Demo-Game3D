// export-optimizer-app.js — Export Tối Ưu GLB/FBX (giảm dung lượng tối đa,
// giữ chất lượng rig/animation).
//
// Luật đo được, chạy trong trình duyệt — không API key, không model cloud,
// không gọi API ngoài. Mọi xử lý chạy local trong trình duyệt, file không
// tải lên máy chủ. Trình duyệt KHÔNG xuất trực tiếp FBX — file xuất là GLB;
// muốn FBX thì dùng script Blender (link tải trong trang).
// Không có Draco/meshopt encoder trong trình duyệt — trang này chỉ giảm
// keyframe animation + bỏ track hằng + bỏ clip trùng chuyển động + bỏ dữ
// liệu mồ côi khi xuất lại GLB; mesh/texture giữ nguyên 100%.
//
// Module lõi (builder 1) — js/export-optimizer-core.js — được nạp bằng
// dynamic import và dùng qua ADAPTER (threeClipToPlain/plainClipToThree)
// vì API thực tế lệch so với brief: clip là dữ liệu thuần
// {name, duration, tracks:[{node, path, times, values, itemSize}]} chứ
// không phải THREE.AnimationClip; analyzeGLB() đếm trùng accessor thời
// gian dùng chung; quantizeClip() dùng float16 (tiết kiệm chỉ khi writer
// ghi lại 2 B/giá trị). optimizeWithGates() nằm ở
// js/export-optimizer-autoclaw.js — module này KHÔNG import được trên
// trang thứ ba (nó kéo theo js/glb-optimizer-app.js + js/fbx-optimizer-app.js,
// cả hai đều tự chạy browser-init và phá trang lạ — đo thật bằng trình
// duyệt) nên vòng cổng được cài lại trong trang này bằng đúng các hàm
// core + luật checkGates của autoclaw. Fallback cùng API trong file này
// chỉ dùng khi core vắng/lỗi; UI ghi rõ lõi nào đang chạy
// (window.__exportOpt.coreSource = 'builder-1-core' | 'fallback').
//
// Pure helpers ở đầu file: không import three, không chạm DOM — chạy
// được dưới Node và được test bởi test/test-export-optimizer-app.js
// (theo mẫu test/test-fbx-optimizer.js). Phần trình duyệt ở cuối file
// chỉ chạy khi có `document`, nạp three.js r160 / GLTFLoader / FBXLoader
// / GLTFExporter bằng dynamic import qua importmap trong
// tools/export-optimizer.html.
// KHÔNG import từ js/fbx-viewer-app.js hay js/glb-optimizer-app.js:
// cả hai đều tự chạy browser-init khi được import (fbx-viewer-app không
// có guard; glb-optimizer-app chạy khi trang có #opt-results) và sẽ
// chiếm các id DOM trùng tên trên trang này (file-input, btn-optimize,
// toast, viewport...) — lỗi đã biết trong repo (xem comment ở đầu
// glb-optimizer-app.js). formatBytes / reductionPercent được định nghĩa
// lại tại chỗ (cùng công thức, cùng kết quả) và số liệu scene được thu
// bằng collectSceneStats() cục bộ bên dưới.
export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}
// % giảm (dương = nhẹ đi), làm tròn 0,1%; null khi không tính được.
export function reductionPercent(before, after) {
  if (!before || before <= 0 || after === null || after === undefined || after < 0) return null;
  return Math.round((1 - after / before) * 1000) / 10;
}

export const MAX_BYTES = 100 * 1024 * 1024; // 100 MB, theo quy ước các tool khác

// ---------- mức tối ưu ----------
// Mức chỉ siết ANIMATION (keyframe): sai số góc cho track quaternion,
// sai số vị trí cho track vector (mm), fps đích khi resample. Mesh /
// texture / skin giữ nguyên ở mọi mức.
export const EXPORT_OPT_LEVELS = [
  { id: 'light', label: 'Nhẹ', angleDeg: 0.5, posMm: 1, fps: 30,
    desc: 'Sai số ≤ 0,5° / 1 mm · resample 30 fps — gần như không đổi mắt thường.' },
  { id: 'medium', label: 'Vừa', angleDeg: 1.0, posMm: 2, fps: 24,
    desc: 'Sai số ≤ 1° / 2 mm · resample 24 fps — cân bằng dung lượng / chất lượng.' },
  { id: 'max', label: 'Tối đa', angleDeg: 2.0, posMm: 5, fps: 15,
    desc: 'Sai số ≤ 2° / 5 mm · resample 15 fps — giảm mạnh nhất, vẫn trong cổng kiểm.' },
  { id: 'custom', label: 'Tùy chỉnh', angleDeg: 1.0, posMm: 2, fps: 24,
    desc: 'Nhập tay ngưỡng sai số góc (°) / vị trí (mm) / fps đích.' },
];
export const EXPORT_LEVEL_IDS = EXPORT_OPT_LEVELS.map((l) => l.id);
export function levelById(id) {
  return EXPORT_OPT_LEVELS.find((l) => l.id === id) || EXPORT_OPT_LEVELS[1];
}
// Mốc gợi ý: file càng nặng (animation càng chiếm tỉ trọng) càng nên
// dùng mức mạnh — gợi ý theo tỉ lệ anim ước tính, mặc định Vừa.
export function suggestLevel(fileBytes, animBytes = 0) {
  if (!Number.isFinite(fileBytes) || fileBytes <= 0) return EXPORT_OPT_LEVELS[1];
  if (!animBytes || animBytes <= 0) return EXPORT_OPT_LEVELS[1]; // chưa biết tỉ lệ anim -> mặc định Vừa
  const ratio = animBytes / fileBytes;
  if (ratio >= 0.5) return EXPORT_OPT_LEVELS[2]; // animation chiếm đa số -> Tối đa
  if (ratio >= 0.2) return EXPORT_OPT_LEVELS[1];
  return EXPORT_OPT_LEVELS[0];
}

// ---------- validate file ----------
export function validateExportFile(name, size) {
  if (!name || !/\.(glb|gltf|fbx)$/i.test(name)) {
    return { ok: false, error: 'Chỉ nhận file .glb / .gltf / .fbx — trang này chuyên tối ưu export.' };
  }
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: 'File rỗng hoặc không đọc được kích thước.' };
  if (size > MAX_BYTES) return { ok: false, error: `File vượt giới hạn 100 MB (${formatBytes(size)}).` };
  return { ok: true, error: null };
}

// ---------- phân tích GLB (pure, không cần three) ----------
// Đọc trực tiếp container GLB: JSON chunk + BIN chunk, phân loại từng
// bufferView theo nơi nó được tham chiếu (mesh / animation / skin /
// image); bufferView không ai tham chiếu = dữ liệu mồ côi (xuất lại GLB
// sẽ tự bỏ). Trả số byte từng phần + số clip/keyframe từng clip.
export function analyzeGLB(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const bad = (reason) => ({ ok: false, reason, total: bytes.length });
  if (bytes.length < 20) return bad('File quá ngắn, không phải GLB.');
  const u32 = (o) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24);
  if (u32(0) !== 0x46546C67) return bad('Không phải GLB (magic sai).');
  const jsonLen = u32(12);
  if (20 + jsonLen > bytes.length) return bad('JSON chunk vượt quá file.');
  let json;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(20, 20 + jsonLen)));
  } catch (e) {
    return bad('Không đọc được JSON chunk: ' + (e?.message || e));
  }
  const binStart = 20 + jsonLen + 8;
  const binBytes = Math.max(0, bytes.length - binStart);
  const bvKind = new Map(); // bufferView index -> 'mesh' | 'anim' | 'skin' | 'image'
  const mark = (accIdx, kind) => {
    const acc = (json.accessors || [])[accIdx];
    if (!acc || acc.bufferView === undefined || acc.bufferView === null) return;
    if (!bvKind.has(acc.bufferView)) bvKind.set(acc.bufferView, kind);
  };
  (json.meshes || []).forEach((m) => (m.primitives || []).forEach((pr) => {
    Object.values(pr.attributes || {}).forEach((a) => mark(a, 'mesh'));
    if (pr.indices !== undefined && pr.indices !== null) mark(pr.indices, 'mesh');
  }));
  (json.animations || []).forEach((a) => (a.samplers || []).forEach((s) => {
    mark(s.input, 'anim'); mark(s.output, 'anim');
  }));
  (json.skins || []).forEach((s) => {
    if (s.inverseBindMatrices !== undefined && s.inverseBindMatrices !== null) mark(s.inverseBindMatrices, 'skin');
  });
  (json.images || []).forEach((im) => {
    if (im.bufferView !== undefined && im.bufferView !== null && !bvKind.has(im.bufferView)) bvKind.set(im.bufferView, 'image');
  });
  const sums = { mesh: 0, anim: 0, skin: 0, image: 0, other: 0 };
  (json.bufferViews || []).forEach((bv, i) => {
    const kind = bvKind.get(i) || 'other';
    sums[kind] += bv.byteLength || 0;
  });
  let tris = 0, verts = 0;
  (json.meshes || []).forEach((m) => (m.primitives || []).forEach((pr) => {
    const pos = (json.accessors || [])[pr.attributes?.POSITION];
    if (pos) verts += pos.count || 0;
    const idx = (json.accessors || [])[pr.indices];
    if (idx) tris += Math.floor((idx.count || 0) / 3);
    else if (pos) tris += Math.floor((pos.count || 0) / 3);
  }));
  const clips = (json.animations || []).map((a) => {
    let keys = 0, clipBytes = 0, duration = 0;
    (a.samplers || []).forEach((s) => {
      const inp = (json.accessors || [])[s.input];
      const out = (json.accessors || [])[s.output];
      if (inp) {
        keys += inp.count || 0;
        if (inp.max && Number.isFinite(inp.max[0])) duration = Math.max(duration, inp.max[0]);
      }
      for (const acc of [inp, out]) {
        if (!acc || acc.bufferView === undefined || acc.bufferView === null) continue;
        clipBytes += ((json.bufferViews || [])[acc.bufferView]?.byteLength || 0);
      }
    });
    return { name: a.name || '(không tên)', channels: (a.channels || []).length, keys, bytes: clipBytes, duration };
  });
  return {
    ok: true, reason: '',
    total: bytes.length, jsonBytes: jsonLen, binBytes,
    meshBytes: sums.mesh, animBytes: sums.anim, textureBytes: sums.image,
    skinBytes: sums.skin, otherBytes: sums.other,
    meshes: (json.meshes || []).length, tris, verts,
    nodes: (json.nodes || []).length, skins: (json.skins || []).length,
    images: (json.images || []).length, materials: (json.materials || []).length,
    clips, animKeys: clips.reduce((s, c) => s + c.keys, 0),
  };
}

// ---------- toán keyframe thuần (không cần three) ----------
// Slerp giữa 2 quaternion [x,y,z,w] (mảng thường / typed array).
export function slerpQuat(qa, qb, t) {
  let [x0, y0, z0, w0] = [qa[0], qa[1], qa[2], qa[3]];
  let [x1, y1, z1, w1] = [qb[0], qb[1], qb[2], qb[3]];
  let dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
  if (dot < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; dot = -dot; }
  if (dot > 0.9995) { // gần nhau: lerp + chuẩn hóa
    const out = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t, w0 + (w1 - w0) * t];
    const len = Math.hypot(...out) || 1;
    return out.map((v) => v / len);
  }
  const theta = Math.acos(Math.min(1, dot));
  const sinTheta = Math.sin(theta);
  const a = Math.sin((1 - t) * theta) / sinTheta;
  const b = Math.sin(t * theta) / sinTheta;
  return [x0 * a + x1 * b, y0 * a + y1 * b, z0 * a + z1 * b, w0 * a + w1 * b];
}
// Góc (độ) giữa 2 quaternion.
export function quatAngleDeg(qa, qb) {
  const dot = Math.min(1, Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]));
  return (2 * Math.acos(dot)) * 180 / Math.PI;
}
// Lấy mẫu giá trị tại thời điểm t (lerp cho vector/scalar, slerp cho quat).
export function sampleValues(times, values, itemSize, t, isQuat) {
  const n = times.length;
  if (n === 0) return null;
  if (n === 1 || t <= times[0]) return Array.from(values.slice(0, itemSize));
  if (t >= times[n - 1]) return Array.from(values.slice((n - 1) * itemSize, n * itemSize));
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  const f = (t - times[lo]) / Math.max(1e-9, times[hi] - times[lo]);
  const a = values.slice(lo * itemSize, (lo + 1) * itemSize);
  const b = values.slice(hi * itemSize, (hi + 1) * itemSize);
  if (isQuat) return slerpQuat(a, b, f);
  const out = new Array(itemSize);
  for (let k = 0; k < itemSize; k++) out[k] = a[k] + (b[k] - a[k]) * f;
  return out;
}
// Sai số giữa 2 giá trị cùng 1 thời điểm: góc (độ) cho quat, khoảng cách
// cho vector/scalar (cùng đơn vị với values).
export function valueError(a, b, isQuat) {
  if (isQuat) return quatAngleDeg(a, b);
  let s = 0;
  for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) * (a[k] - b[k]);
  return Math.sqrt(s);
}

// ---------- giảm keyframe (thuật toán 1 lượt, có cổng sai số) ----------
// Giữ key đầu + key cuối. Quét 1 lượt: neo tại key đã giữ a, xét key ứng
// viên i — nội suy các key giữa a..i (kiểm tối đa 8 điểm rải đều, gồm
// điểm giữa) rồi so với giá trị thật; nếu sai số lớn nhất > eps thì giữ
// key i-1 làm neo mới. Sai số đo được (không ước lượng): cổng kiểm cuối
// (measureClipQuality) đo lại toàn bộ và vòng AutoClaw sẽ siết eps nếu
// vượt cổng, nên phép xấp xỉ 8 điểm ở đây không bao giờ lọt lưới âm thầm.
// eps: độ cho quat, cùng đơn vị values (m) cho vector.
export function decimateKeys(times, values, itemSize, eps, isQuat) {
  const n = times.length;
  if (n <= 2) return { times: Array.from(times), values: Array.from(values), kept: n, removed: 0 };
  const keptIdx = [0];
  let anchor = 0;
  for (let i = 1; i < n; i++) {
    // Kiểm các key giữa anchor..i (tối đa 8 điểm rải đều).
    const span = i - anchor;
    const probes = Math.min(8, span - 1);
    let worst = 0;
    for (let p = 0; p < probes; p++) {
      const j = anchor + 1 + Math.floor(((p + 0.5) / probes) * (span - 1));
      if (j <= anchor || j >= i) continue;
      const f = (times[j] - times[anchor]) / Math.max(1e-9, times[i] - times[anchor]);
      const interp = isQuat
        ? slerpQuat(values.slice(anchor * itemSize, (anchor + 1) * itemSize), values.slice(i * itemSize, (i + 1) * itemSize), f)
        : Array.from({ length: itemSize }, (_, k) => values[anchor * itemSize + k] + (values[i * itemSize + k] - values[anchor * itemSize + k]) * f);
      const actual = Array.from(values.slice(j * itemSize, (j + 1) * itemSize));
      worst = Math.max(worst, valueError(interp, actual, isQuat));
      if (worst > eps) break;
    }
    if (worst > eps) { anchor = i - 1; keptIdx.push(anchor); }
  }
  if (keptIdx[keptIdx.length - 1] !== n - 1) keptIdx.push(n - 1);
  const outTimes = keptIdx.map((i) => times[i]);
  const outValues = [];
  for (const i of keptIdx) for (let k = 0; k < itemSize; k++) outValues.push(values[i * itemSize + k]);
  return { times: outTimes, values: outValues, kept: keptIdx.length, removed: n - keptIdx.length };
}

// Track có phải hằng số không (mọi key trong eps so với key đầu).
export function isConstantTrack(times, values, itemSize, eps, isQuat) {
  if (times.length <= 1) return true;
  const first = Array.from(values.slice(0, itemSize));
  for (let i = 1; i < times.length; i++) {
    const v = Array.from(values.slice(i * itemSize, (i + 1) * itemSize));
    if (valueError(first, v, isQuat) > eps) return false;
  }
  return true;
}

// Resample đều theo fps đích trên [0, duration] (luôn giữ key cuối).
export function resampleKeys(times, values, itemSize, fps, duration, isQuat) {
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(duration) || duration <= 0) {
    return { times: Array.from(times), values: Array.from(values), kept: times.length };
  }
  const step = 1 / fps;
  const outTimes = [];
  for (let t = 0; t < duration - 1e-6; t += step) outTimes.push(t);
  if (outTimes[outTimes.length - 1] < duration - 1e-9) outTimes.push(duration);
  if (outTimes.length < 2) outTimes.push(duration);
  const outValues = [];
  for (const t of outTimes) {
    const v = sampleValues(times, values, itemSize, t, isQuat);
    for (let k = 0; k < itemSize; k++) outValues.push(v[k]);
  }
  return { times: outTimes, values: outValues, kept: outTimes.length };
}

// Làm tròn giá trị (quantize): quat chuẩn hóa lại sau khi làm tròn.
export function quantizeValues(values, itemSize, decimals, isQuat) {
  const f = Math.pow(10, Math.max(0, decimals || 0));
  const out = Array.from(values, (v) => Math.round(v * f) / f);
  if (isQuat) {
    for (let i = 0; i < out.length; i += itemSize) {
      const len = Math.hypot(out[i], out[i + 1], out[i + 2], out[i + 3]) || 1;
      out[i] /= len; out[i + 1] /= len; out[i + 2] /= len; out[i + 3] /= len;
    }
  }
  return out;
}

// Đo sai số giữa 2 bộ key của cùng 1 track: lấy mẫu đều N thời điểm
// trên [0, duration], trả max/mean (độ cho quat, cùng đơn vị values
// cho vector). Đây là số đo thật dùng cho cổng chất lượng AutoClaw.
export function trackErrorAt(origTimes, origValues, optTimes, optValues, itemSize, isQuat, duration, samples = 33) {
  if (!origTimes.length || !optTimes.length || !Number.isFinite(duration) || duration <= 0) {
    return { max: 0, mean: 0, samples: 0 };
  }
  let max = 0, sum = 0, n = 0;
  for (let s = 0; s < samples; s++) {
    const t = (s / (samples - 1)) * duration;
    const a = sampleValues(origTimes, origValues, itemSize, t, isQuat);
    const b = sampleValues(optTimes, optValues, itemSize, t, isQuat);
    const e = valueError(a, b, isQuat);
    max = Math.max(max, e); sum += e; n++;
  }
  return { max, mean: n ? sum / n : 0, samples: n };
}

// ---------- bảng so sánh trước/sau ----------
// before/after: { bytes, meshBytes, animBytes, textureBytes, jsonBytes,
//   skinBytes, otherBytes, clips, animKeys, maxAngleDeg, meanAngleDeg,
//   maxPosMm, meanPosMm, wristBeforeM, wristAfterM } (thiếu thì '—').
export function buildExportCompareRows(before = {}, after = {}) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  const row = (label, b, a, fmt) => {
    const bb = num(b), aa = num(a);
    const delta = (bb !== null && aa !== null && bb > 0) ? reductionPercent(bb, aa) : null;
    return { label, before: bb === null ? '—' : fmt(bb), after: aa === null ? '—' : fmt(aa), deltaPct: delta };
  };
  const fmtInt = (v) => Math.round(v).toLocaleString('en-US');
  const fmtDeg = (v) => `${v.toFixed(2)}°`;
  const fmtMm = (v) => `${v.toFixed(2)} mm`;
  const fmtM = (v) => `${v.toFixed(3)} m`;
  const wristDelta = (num(before.wristBeforeM) !== null && num(after.wristAfterM) !== null && before.wristBeforeM > 0)
    ? reductionPercent(before.wristBeforeM, after.wristAfterM) : null;
  const rows = [
    row('Tổng dung lượng file', before.bytes, after.bytes, formatBytes),
    row('Mesh (geometry)', before.meshBytes, after.meshBytes, formatBytes),
    row('Animation (tất cả clip)', before.animBytes, after.animBytes, formatBytes),
    row('Texture nhúng', before.textureBytes, after.textureBytes, formatBytes),
    row('JSON chunk', before.jsonBytes, after.jsonBytes, formatBytes),
    row('Skin (inverse bind)', before.skinBytes, after.skinBytes, formatBytes),
    row('Dữ liệu mồ côi (không ai tham chiếu)', before.otherBytes, after.otherBytes, formatBytes),
    row('Số clip', before.clips, after.clips, fmtInt),
    row('Tổng keyframe animation', before.animKeys, after.animKeys, fmtInt),
  ];
  rows.push(
    { label: 'Lệch khớp tối đa (đo trên track)', before: '—', after: num(after.maxAngleDeg) === null ? '—' : fmtDeg(after.maxAngleDeg), deltaPct: null },
    { label: 'Lệch khớp trung bình (đo trên track)', before: '—', after: num(after.meanAngleDeg) === null ? '—' : fmtDeg(after.meanAngleDeg), deltaPct: null },
    { label: 'Lệch vị trí tối đa (đo trên track)', before: '—', after: num(after.maxPosMm) === null ? '—' : fmtMm(after.maxPosMm), deltaPct: null },
    { label: 'Quãng cổ tay (tổng 2 tay, 1 clip)', before: num(before.wristBeforeM) === null ? '—' : fmtM(before.wristBeforeM), after: num(after.wristAfterM) === null ? '—' : fmtM(after.wristAfterM), deltaPct: wristDelta },
  );
  return rows;
}

// ---------- xương cổ tay / bàn tay ----------
// Ưu tiên tên chứa wrist/cổ tay, sau đó hand/bàn tay (Mixamo:
// mixamorig:LeftHand). Trả {left, right} là tên xương tìm được (null nếu
// không có). Dùng để đo quãng cổ tay trước/sau.
export function findWristBoneNames(boneNames) {
  const list = (boneNames || []).filter(Boolean);
  const pick = (re) => list.find((n) => re.test(n));
  const leftWrist = pick(/wrist/i) && list.find((n) => /left/i.test(n) && /wrist/i.test(n));
  const rightWrist = pick(/wrist/i) && list.find((n) => /right/i.test(n) && /wrist/i.test(n));
  if (leftWrist || rightWrist) return { left: leftWrist || null, right: rightWrist || null, kind: 'wrist' };
  const leftHand = list.find((n) => /left/i.test(n) && /hand/i.test(n));
  const rightHand = list.find((n) => /right/i.test(n) && /hand/i.test(n));
  if (leftHand || rightHand) return { left: leftHand || null, right: rightHand || null, kind: 'hand' };
  const anyHand = list.find((n) => /hand|wrist/i.test(n));
  return { left: anyHand || null, right: null, kind: anyHand ? 'hand' : 'none' };
}

// ---------- chữ ký chuyển động (phát hiện clip trùng) ----------
// Lấy mẫu mỗi track tại 8 thời điểm đều, làm tròn 2 chữ số thập phân,
// sắp xếp rồi nối — 2 clip có cùng chuyển động (dù keyframe khác nhau,
// tên node khác nhau) sẽ cho chữ ký gần giống nhau. So bằng sai số tối
// đa từng thành phần (tol mặc định 0,01 ≈ dưới 1° cho quat).
export function clipMotionSignature(tracks, sampleCount = 8) {
  // tracks: [{times, values, itemSize, isQuat, duration}] — dạng thuần.
  const perTrack = [];
  for (const tr of tracks || []) {
    if (!tr.times || tr.times.length === 0) continue;
    const dur = tr.duration || tr.times[tr.times.length - 1] || 0;
    if (dur <= 0) continue;
    const vals = [];
    for (let s = 0; s < sampleCount; s++) {
      const t = (s / (sampleCount - 1)) * dur;
      const v = sampleValues(tr.times, tr.values, tr.itemSize, t, tr.isQuat);
      for (let k = 0; k < v.length; k++) vals.push(Math.round(v[k] * 100) / 100);
    }
    perTrack.push(vals);
  }
  // Sắp xếp theo chuỗi để thứ tự track không ảnh hưởng.
  perTrack.sort((a, b) => {
    const sa = a.join(','), sb = b.join(',');
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  return perTrack;
}
export function motionSignaturesEqual(sigA, sigB, tol = 0.01) {
  if (!sigA || !sigB || sigA.length !== sigB.length) return false;
  for (let i = 0; i < sigA.length; i++) {
    const a = sigA[i], b = sigB[i];
    if (a.length !== b.length) return false;
    for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > tol) return false;
  }
  return true;
}

// ---------- tiến độ + hủy thật (mẫu js/fbx-optimizer-app.js) ----------
export const OPTIMIZE_STEPS = [
  { id: 'measure', label: 'Đo mô hình gốc', weight: 5 },
  { id: 'constant', label: 'Bỏ track hằng số', weight: 10 },
  { id: 'reduce', label: 'Giảm keyframe theo ngưỡng', weight: 30 },
  { id: 'resample', label: 'Resample về fps đích + quantize', weight: 15 },
  { id: 'gates', label: 'Đo lại + cổng chất lượng (AutoClaw)', weight: 15 },
  { id: 'wrist', label: 'Đo quãng cổ tay trước/sau', weight: 5 },
  { id: 'export', label: 'Xuất GLB + đo thật dung lượng sau', weight: 20 },
];
export function createCancelToken() {
  const token = {
    cancelled: false,
    cancel() { token.cancelled = true; },
    throwIfCancelled() { if (token.cancelled) throw new Error('cancelled'); },
  };
  return token;
}
// % tiến độ từ bước đang chạy (0-based) + phần đã xong trong bước.
export function stepProgress(stepIndex, fracInStep = 0) {
  const total = OPTIMIZE_STEPS.reduce((s, st) => s + st.weight, 0);
  let done = 0;
  for (let i = 0; i < OPTIMIZE_STEPS.length; i++) {
    if (i < stepIndex) done += OPTIMIZE_STEPS[i].weight;
    else if (i === stepIndex) done += OPTIMIZE_STEPS[i].weight * Math.min(1, Math.max(0, fracInStep));
  }
  return Math.min(100, Math.round((done / total) * 100));
}

// ---------- hợp nhất số liệu core builder-1 + số vật lý ----------
// b1: kết quả analyzeGLB() của js/export-optimizer-core.js; physical:
// kết quả analyzeGLB() vật lý của file này (bufferView duy nhất).
// Trả dạng chuẩn của trang: bytes VẬT LÝ (cộng lại bằng kích thước
// file — core đếm trùng accessor thời gian dùng chung nên số animation
// logic của nó lớn hơn số vật lý, chỉ giữ lại để đối chiếu).
export function normalizeCoreAnalysis(b1, physical) {
  if (!b1 || !physical) return physical;
  return {
    ...physical,
    meshBytes: b1.mesh?.bytes ?? physical.meshBytes,
    animBytes: physical.animBytes, // vật lý, không đếm trùng accessor dùng chung
    animBytesLogical: b1.animations?.totalBytes ?? null,
    textureBytes: b1.images?.bytes ?? physical.textureBytes,
    jsonBytes: b1.jsonBytes ?? physical.jsonBytes,
    otherBytes: physical.otherBytes, // vật lý: bufferView không ai tham chiếu
    clips: (b1.animations?.clips || []).map((c) => ({
      name: c.name, channels: c.channels, keys: c.keyframes, bytes: c.bytes,
      duration: c.duration, constantChannels: c.constantChannels ?? null,
    })),
    animKeys: b1.animations?.keyframes ?? physical.animKeys,
    tris: b1.mesh?.triangles ?? physical.tris,
    verts: b1.mesh?.vertices ?? physical.verts,
    meshes: b1.mesh?.meshes ?? physical.meshes,
    images: b1.images?.count ?? physical.images,
  };
}

// ---------- cổng chất lượng (luật của autoclaw.js: checkGates) ----------
// quality: {maxAngleDeg, maxPosMm, wristMeasured, wristTravelKeptPct}.
// Quãng cổ tay chỉ kiểm khi đo được (wristMeasured) — không đo được thì
// cổng đó được báo SKIPPED (wristChecked=false), không bao giờ tính là qua.
export function checkGatesLocal(quality, gates = {}) {
  const g = { maxAngleErrDeg: 0.5, maxPosErrMm: 1, minWristTravelKeptPct: 98, ...gates };
  const failures = [];
  if (Number.isFinite(quality?.maxAngleDeg) && quality.maxAngleDeg > g.maxAngleErrDeg) {
    failures.push(`lệch góc tối đa ${quality.maxAngleDeg.toFixed(4)}° > ${g.maxAngleErrDeg}°`);
  }
  if (Number.isFinite(quality?.maxPosMm) && quality.maxPosMm > g.maxPosErrMm) {
    failures.push(`lệch vị trí tối đa ${quality.maxPosMm.toFixed(4)} mm > ${g.maxPosErrMm} mm`);
  }
  let wristChecked = false;
  if (quality?.wristMeasured && quality.wristTravelKeptPct !== null && quality.wristTravelKeptPct !== undefined) {
    wristChecked = true;
    if (quality.wristTravelKeptPct < g.minWristTravelKeptPct) {
      failures.push(`quãng cổ tay giữ ${quality.wristTravelKeptPct.toFixed(2)}% < ${g.minWristTravelKeptPct}%`);
    }
  }
  return { pass: failures.length === 0, failures, wristChecked, gates: g };
}


// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));

let THREE = null, GLTFExporter = null, Viewer = null, SkeletonUtils = null;
let wireAutoGenBar = null, runSteps = null;
let viewer = null, viewerOrig = null, viewerOpt = null;
let originalObj = null, optimizedObj = null;
let fileName = '', fileBytes = 0, fileKind = ''; // 'glb' | 'fbx'
let rawBuffer = null; // ArrayBuffer gốc (chỉ GLB)
let beforeStats = null, afterStats = null, beforeAnalysis = null, afterAnalysis = null;
let lastExportedBuf = null, lastExportedName = '';
let cancelToken = null, optimizing = false, startMs = 0;
let coreSource = 'fallback', coreLoadNote = '', coreApiMismatch = '';
let core = null; // module lõi đang dùng (builder 1 hoặc fallback)
let qualityReport = null; // [{clip, ...}] — kết quả cổng từng clip
let droppedClips = []; // [{name, reason}]
let wristReport = null; // {clip, left, right, beforeM, afterM, bones}
let restMap = null; // tên node -> {quaternion:[...], position:[...]} lúc nạp
let compareState = { clipName: '', time: 0, playing: false, speed: 1 };
let compareMixers = { orig: null, opt: null };
let compareActions = { orig: null, opt: null };

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap'];

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 5000);
}
function setStatus(text, ok) {
  const el = $('char-status'); if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
  el.classList.toggle('bad', !ok);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập một file .glb / .gltf / .fbx (tối đa 100 MB).',
    'Tiếp theo: chọn mức tối ưu + tùy chọn, rồi bấm “Tối ưu (AutoClaw)”.',
    'Tiếp theo: so sánh Bản gốc / Đã tối ưu (viewport + ảnh), rồi xuất GLB.',
    'Xong — GLB đã tối ưu sẵn sàng để tải xuống (có thể bấm “Kiểm lại GLB”).',
  ][n] || '';
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------- fallback trong file (cùng API, dùng khi core builder-1 vắng/lỗi) ----------
function buildFallbackCore() {
  const trackKind = (tr) => {
    const isQuat = tr.ValueTypeName === 'quaternion';
    const itemSize = typeof tr.getValueSize === 'function' ? tr.getValueSize() : (isQuat ? 4 : 3);
    return { isQuat, itemSize };
  };
  const rebuildTrack = (tr, times, values) => new tr.constructor(tr.name, times, values);
  // restMap: tên node -> {quaternion, position} lúc nạp. Track hằng CHỈ
  // được bỏ khi giá trị hằng của nó ≈ giá trị nghỉ của xương — bỏ track
  // hằng mà giá trị khác nghỉ sẽ làm xương nhảy về tư thế nghỉ (lỗi
  // này cổng đo sẽ bắt được, nhưng kiểm trước ở đây rẻ hơn).
  const restValueOf = (trackName) => {
    if (!restMap) return null;
    const nodeName = trackName.split('.')[0];
    const rest = restMap[nodeName];
    if (!rest) return null;
    const isQuat = /\.quaternion$/.test(trackName);
    const isPos = /\.position$/.test(trackName);
    if (isQuat) return { values: rest.quaternion, isQuat: true };
    if (isPos) return { values: rest.position, isQuat: false };
    return null;
  };
  function removeConstantTracks(clip, epsDeg = 0.5, epsMm = 1) {
    const kept = [], removed = [];
    for (const tr of clip.tracks || []) {
      const { isQuat, itemSize } = trackKind(tr);
      const eps = isQuat ? epsDeg : epsMm / 1000;
      if (!isConstantTrack(tr.times, tr.values, itemSize, eps, isQuat)) { kept.push(tr); continue; }
      const rest = restValueOf(tr.name);
      const first = Array.from(tr.values.slice(0, itemSize));
      const okToDrop = rest ? valueError(first, rest.values, isQuat) <= eps : (isQuat ? quatAngleDeg(first, [0, 0, 0, 1]) <= eps : false);
      if (okToDrop) removed.push(tr.name);
      else kept.push(tr);
    }
    const out = clip.clone();
    out.tracks = kept;
    out.name = clip.name;
    return { clip: out, removed, kept: kept.length, bakeable: [] };
  }
  function reduceKeyframes(clip, epsDeg = 1, epsMm = 2) {
    const tracks = [];
    let removedKeys = 0, keptKeys = 0;
    for (const tr of clip.tracks || []) {
      const { isQuat, itemSize } = trackKind(tr);
      const eps = isQuat ? epsDeg : epsMm / 1000;
      const d = decimateKeys(tr.times, tr.values, itemSize, eps, isQuat);
      removedKeys += d.removed; keptKeys += d.kept;
      tracks.push(rebuildTrack(tr, d.times, d.values));
    }
    const out = clip.clone();
    out.tracks = tracks; out.name = clip.name;
    return { clip: out, removedKeys, keptKeys };
  }
  function resampleClip(clip, fps) {
    const tracks = [];
    for (const tr of clip.tracks || []) {
      const { isQuat, itemSize } = trackKind(tr);
      const r = resampleKeys(tr.times, tr.values, itemSize, fps, clip.duration, isQuat);
      tracks.push(rebuildTrack(tr, r.times, r.values));
    }
    const out = clip.clone();
    out.tracks = tracks; out.name = clip.name;
    return { clip: out, applied: true };
  }
  function quantizeClip(clip, decimals = 4) {
    const tracks = [];
    for (const tr of clip.tracks || []) {
      const { isQuat, itemSize } = trackKind(tr);
      const q = quantizeValues(tr.values, itemSize, decimals, isQuat);
      tracks.push(rebuildTrack(tr, Array.from(tr.times), q));
    }
    const out = clip.clone();
    out.tracks = tracks; out.name = clip.name;
    return { clip: out, bytesSavedEstimated: false };
  }
  // Đo sai số giữa 2 clip: khớp track theo tên; track thiếu ở clip tối
  // ưu được so với giá trị nghỉ của xương đó (không có track = giữ nghỉ).
  function measureClipQuality(origClip, optClip) {
    const optByName = new Map((optClip.tracks || []).map((t) => [t.name, t]));
    let maxAngle = 0, sumAngle = 0, nAngle = 0, maxPos = 0, sumPos = 0, nPos = 0;
    const worst = [];
    for (const tr of origClip.tracks || []) {
      const { isQuat, itemSize } = trackKind(tr);
      const dur = origClip.duration || 0;
      if (dur <= 0) continue;
      const opt = optByName.get(tr.name);
      let err;
      if (opt) {
        err = trackErrorAt(tr.times, tr.values, opt.times, opt.values, itemSize, isQuat, dur, 33);
      } else {
        const rest = restValueOf(tr.name);
        const restVals = rest ? rest.values : (isQuat ? [0, 0, 0, 1] : new Array(itemSize).fill(0));
        err = trackErrorAt(tr.times, tr.values, [0, dur], [...restVals, ...restVals], itemSize, isQuat, dur, 33);
      }
      if (isQuat) { maxAngle = Math.max(maxAngle, err.max); sumAngle += err.mean; nAngle++; }
      else { maxPos = Math.max(maxPos, err.max); sumPos += err.mean; nPos++; }
      worst.push({ track: tr.name, max: err.max, mean: err.mean, isQuat });
    }
    worst.sort((a, b) => b.max - a.max);
    return {
      maxAngleDeg: maxAngle, meanAngleDeg: nAngle ? sumAngle / nAngle : 0,
      maxPosMm: maxPos * 1000, meanPosMm: nPos ? (sumPos / nPos) * 1000 : 0,
      wristTravelBeforeM: null, wristTravelAfterM: null, wristTravelKeptPct: null,
      wristMeasured: false,
      worst: worst.slice(0, 5),
    };
  }
  return { analyzeGLB, removeConstantTracks, reduceKeyframes, resampleClip, quantizeClip, measureClipQuality };
}

// ---------- lõi: builder 1 (core) + adapter THREE <-> plain ----------
// API THỰC TẾ của builder 1 (đo từ file đã giao 2026-11-30 ~23:55) LỆCH
// so với brief ở 4 điểm — ghi lại để coordinator xử lý:
//  (1) Clip là dữ liệu THUẦN {name, duration, tracks:[{node, path,
//      times, values, itemSize}]} chứ KHÔNG phải THREE.AnimationClip.
//      Trang này chuyển đổi ở biên (threeClipToPlain/plainClipToThree).
//  (2) analyzeGLB() đếm bytes animation THEO TỪNG SAMPLER — accessor
//      thời gian dùng chung bị đếm trùng (nv2: 11.579.400 B logic trong
//      khi bytes vật lý chỉ 8.917.444 B; boss1: 10 accessor thời gian
//      dùng chung cho 924 sampler). Bảng trước/sau dùng số VẬT LÝ
//      (bufferView duy nhất — cộng lại bằng kích thước file); số logic
//      của core chỉ để đối chiếu (normalizeCoreAnalysis).
//  (3) quantizeClip() dùng float16 — tiết kiệm bytes CHỈ khi writer ghi
//      lại 2 B/giá trị; GLTFExporter trong trình duyệt ghi float32 nên
//      tiết kiệm đó là ước tính (bytesSavedEstimated: true). Dung lượng
//      "Sau" trong bảng là số đo thật sau khi xuất, không phải ước tính.
//  (4) optimizeWithGates() nằm ở js/export-optimizer-autoclaw.js —
//      module này KHÔNG import được trên trang thứ ba: nó import
//      js/glb-optimizer-app.js (tự chạy init khi trang có #opt-results,
//      chiếm id DOM trùng tên) và js/fbx-optimizer-app.js (init không có
//      guard — đo thật: console error + pageerror khi import trên trang
//      này). Vì vậy optimizeWithGates() được cài lại trong trang này
//      bằng đúng các hàm core + luật cổng của autoclaw (checkGates:
//      góc/vị trí + quãng cổ tay giữ ≥ 98% khi đo được; bước lỗi thì
//      rollback về clip gốc). Cần builder 1 tách optimizeWithGates khỏi
//      2 module app đó thì trang này mới import trực tiếp được.
//  Core (js/export-optimizer-core.js) là PURE, không import gì — nạp
//  trực tiếp, an toàn. Fallback trong file này chỉ dùng khi core vắng
//  hoặc lỗi — UI ghi rõ lõi nào đang chạy.
const CORE_FNS = ['analyzeGLB', 'removeConstantTracks', 'reduceKeyframes', 'resampleClip', 'quantizeClip', 'measureClipQuality'];

let b1 = null; // module core builder 1 (null khi vắng/lỗi)
let b1Skeleton = null; // skeleton từ analyzeGLB (GLB input) — cho measureClipQuality
let b1ParsedClips = null;

function noteCoreMismatch(fnName, e) {
  const msg = `API builder-1 lệch ở ${fnName} (${e?.message || e}) — đã dùng fallback cho hàm này.`;
  if (!coreApiMismatch) coreApiMismatch = msg;
}

// Chuyển THREE.AnimationClip -> clip thuần của core. Trả {plain} hoặc
// {skipped, reason} khi clip có track không biểu diễn được (layout
// values lạ — vd CUBICSPLINE có 3 giá trị/key — hoặc path ngoài
// rotation/translation/scale). Clip bị skipped được giữ nguyên, không
// tối ưu — an toàn hơn là làm sai.
function threeClipToPlain(clip) {
  const tracks = [];
  for (const tr of clip.tracks || []) {
    const itemSize = typeof tr.getValueSize === 'function' ? tr.getValueSize() : 3;
    if (!tr.times || !tr.values || tr.values.length !== tr.times.length * itemSize) {
      return { skipped: true, reason: `track “${tr.name}” có layout values lạ (không phải LINEAR chuẩn) — giữ nguyên clip` };
    }
    const dot = tr.name.lastIndexOf('.');
    const node = dot >= 0 ? tr.name.slice(0, dot) : tr.name;
    const prop = dot >= 0 ? tr.name.slice(dot + 1) : '';
    const path = prop === 'quaternion' ? 'rotation' : prop === 'position' ? 'translation' : prop === 'scale' ? 'scale' : null;
    if (!path) return { skipped: true, reason: `track “${tr.name}” có path “${prop}” ngoài mô hình core (rotation/translation/scale) — giữ nguyên clip` };
    tracks.push({ node, path, times: Array.from(tr.times), values: Array.from(tr.values), itemSize, interpolation: 'LINEAR' });
  }
  const rest = {};
  if (restMap) {
    for (const [node, r] of Object.entries(restMap)) {
      rest[node] = { rotation: [...r.quaternion], translation: [...r.position], scale: [1, 1, 1] };
    }
  }
  return { plain: { name: clip.name, duration: clip.duration, tracks, rest } };
}
function plainClipToThree(plain, template) {
  const byName = new Map((template.tracks || []).map((t) => [t.name, t]));
  const suffix = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
  const out = template.clone();
  const tracks = [];
  for (const t of plain.tracks || []) {
    const name = `${t.node}.${suffix[t.path]}`;
    const tpl = byName.get(name);
    if (!tpl) continue;
    tracks.push(new tpl.constructor(name, Float32Array.from(t.times), Float32Array.from(t.values)));
  }
  out.tracks = tracks;
  out.name = plain.name;
  return out;
}

// Adapter: cùng tên hàm + cùng quy ước gọi (THREE clip) như fallback,
// bên trong dùng core builder-1 khi có, lỗi thì rơi về fallback.
function buildAdapter(b1mod) {
  const fb = buildFallbackCore();
  const adapter = {
    analyzeGLB(buf) {
      const physical = analyzeGLB(buf); // số vật lý (bufferView duy nhất)
      if (!physical.ok) return physical;
      if (!b1mod) return physical;
      try {
        const b = b1mod.analyzeGLB(buf);
        b1Skeleton = b.skeleton || null;
        b1ParsedClips = b.clips || null;
        return normalizeCoreAnalysis(b, physical);
      } catch (e) { noteCoreMismatch('analyzeGLB', e); return physical; }
    },
    removeConstantTracks(threeClip, epsDeg = 0.5, epsMm = 1) {
      const conv = threeClipToPlain(threeClip);
      if (conv.skipped || !b1mod) {
        const r = fb.removeConstantTracks(threeClip, epsDeg, epsMm);
        return { ...r, skippedReason: conv.skipped ? conv.reason : null };
      }
      try {
        // Core chỉ bỏ track hằng BẰNG tư thế nghỉ (epsilon mặc định);
        // track hằng giữ tư thế khác nghỉ được báo là bakeable, giữ lại.
        const r = b1mod.removeConstantTracks(conv.plain);
        return {
          clip: plainClipToThree(r.clip, threeClip),
          removed: r.removedSummary || [],
          kept: r.keptCount,
          bakeable: r.bakeableSummary || [],
          bytesSaved: r.bytesSaved,
          skippedReason: null,
        };
      } catch (e) { noteCoreMismatch('removeConstantTracks', e); return fb.removeConstantTracks(threeClip, epsDeg, epsMm); }
    },
    reduceKeyframes(threeClip, epsDeg = 1, epsMm = 2) {
      const conv = threeClipToPlain(threeClip);
      if (conv.skipped || !b1mod) return fb.reduceKeyframes(threeClip, epsDeg, epsMm);
      try {
        const r = b1mod.reduceKeyframes(conv.plain, { maxAngleErrDeg: epsDeg, maxPosErrMm: epsMm });
        return {
          clip: plainClipToThree(r.clip, threeClip),
          removedKeys: r.removedKeys, keptKeys: r.keysAfter,
          maxAngleErrDeg: r.maxAngleErrDeg, maxPosErrMm: r.maxPosErrMm,
          withinLimits: r.withinLimits,
        };
      } catch (e) { noteCoreMismatch('reduceKeyframes', e); return fb.reduceKeyframes(threeClip, epsDeg, epsMm); }
    },
    resampleClip(threeClip, fps) {
      const conv = threeClipToPlain(threeClip);
      if (conv.skipped || !b1mod) return fb.resampleClip(threeClip, fps);
      try {
        const r = b1mod.resampleClip(conv.plain, fps, {});
        // Core tự từ chối khi sai số vượt giới hạn (applied=false) —
        // khi đó giữ nguyên clip gốc, không resample.
        return { clip: r.applied ? plainClipToThree(r.clip, threeClip) : threeClip, applied: !!r.applied, reason: r.reason || '' };
      } catch (e) { noteCoreMismatch('resampleClip', e); return fb.resampleClip(threeClip, fps); }
    },
    quantizeClip(threeClip) {
      const conv = threeClipToPlain(threeClip);
      if (conv.skipped || !b1mod) return fb.quantizeClip(threeClip, 4);
      try {
        const r = b1mod.quantizeClip(conv.plain, 'float16');
        return {
          clip: plainClipToThree(r.clip, threeClip),
          bytesSavedEstimated: r.bytesSavedEstimated === true,
          bytesSaved: r.bytesSaved,
          maxAngleErrDeg: r.maxAngleErrDeg, maxPosErrMm: r.maxPosErrMm,
        };
      } catch (e) { noteCoreMismatch('quantizeClip', e); return fb.quantizeClip(threeClip, 4); }
    },
    measureClipQuality(origThree, optThree) {
      const a = threeClipToPlain(origThree), b = threeClipToPlain(optThree);
      if (a.skipped || b.skipped || !b1mod) return fb.measureClipQuality(origThree, optThree);
      try {
        // Khai báo track hằng đã bỏ để core không tính vắng track là lỗi.
        const removedDecl = [];
        const optKeys = new Set((b.plain.tracks || []).map((t) => `${t.node}.${t.path}`));
        for (const t of a.plain.tracks || []) {
          if (!optKeys.has(`${t.node}.${t.path}`) && b1mod.isConstantTrack(t)) {
            removedDecl.push({ node: t.node, path: t.path });
          }
        }
        const q = b1mod.measureClipQuality(a.plain, b.plain, {
          skeleton: b1Skeleton || undefined,
          wristNodes: b1Skeleton?.wristNodes || undefined,
          removedConstantTracks: removedDecl,
        });
        return {
          maxAngleDeg: q.maxAngleErrDeg, meanAngleDeg: q.meanAngleErrDeg,
          maxPosMm: q.maxPosErrMm, meanPosMm: q.meanPosErrMm,
          wristTravelBeforeM: q.wristTravelBeforeM ?? null,
          wristTravelAfterM: q.wristTravelAfterM ?? null,
          wristTravelKeptPct: q.wristTravelKeptPct ?? null,
          wristMeasured: !!q.wristMeasured,
          worst: (q.perJoint || []).slice(0, 5).map((j) => ({ track: j.node, max: j.maxAngleErrDeg, mean: j.meanAngleErrDeg, isQuat: true })),
        };
      } catch (e) { noteCoreMismatch('measureClipQuality', e); return fb.measureClipQuality(origThree, optThree); }
    },
    // optimizeWithGates — CÀI LẠI TRONG TRANG (không import được từ
    // autoclaw.js, xem ghi chú đầu mục): thử từ siết mạnh → nhẹ dần,
    // nhận lần đầu tiên qua cổng (checkGatesLocal — luật của autoclaw);
    // không lần nào qua thì GIỮ NGUYÊN clip gốc (rollback).
    optimizeWithGates(threeClip, opts = {}, gates = {}) {
      const level = levelById(opts.level || 'medium');
      const angle0 = Number.isFinite(opts.angleDeg) ? opts.angleDeg : level.angleDeg;
      const pos0 = Number.isFinite(opts.posMm) ? opts.posMm : level.posMm;
      const fps0 = Number.isFinite(opts.fps) ? opts.fps : level.fps;
      const gateAngle = Number.isFinite(gates.maxAngleDeg) ? gates.maxAngleDeg : angle0;
      const gatePos = Number.isFinite(gates.maxPosMm) ? gates.maxPosMm : pos0;
      const keysBefore = (threeClip.tracks || []).reduce((s, t) => s + t.times.length, 0);
      const tracksBefore = (threeClip.tracks || []).length;
      const attempts = [
        { label: 'siết theo mức chọn', angleDeg: angle0, posMm: pos0, fps: fps0 },
        { label: 'nới một nửa', angleDeg: angle0 / 2, posMm: pos0 / 2, fps: Math.min(60, fps0 * 2) },
        { label: 'gần như giữ nguyên', angleDeg: 0.25, posMm: 0.5, fps: 60 },
      ];
      let tried = 0;
      for (const a of attempts) {
        tried++;
        const step1 = adapter.removeConstantTracks(threeClip, a.angleDeg, a.posMm);
        const step2 = adapter.reduceKeyframes(step1.clip, a.angleDeg, a.posMm);
        const step3 = adapter.resampleClip(step2.clip, a.fps);
        const step4 = adapter.quantizeClip(step3.clip);
        const quality = adapter.measureClipQuality(threeClip, step4.clip);
        const pass = checkGatesLocal(quality, { maxAngleErrDeg: gateAngle, maxPosErrMm: gatePos }).pass;
        const keysAfter = (step4.clip.tracks || []).reduce((s, t) => s + t.times.length, 0);
        const stats = {
          keysBefore, keysAfter, tracksBefore, tracksAfter: (step4.clip.tracks || []).length,
          removedConstant: (step1.removed || []).length, removedKeys: step2.removedKeys || 0,
        };
        if (pass) return { clip: step4.clip, accepted: true, attempt: a.label, attemptsTried: tried, quality, stats };
        if (tried === attempts.length) {
          return { clip: threeClip, accepted: false, gateFailed: true, attempt: a.label, attemptsTried: tried, quality, stats: { keysBefore, keysAfter: keysBefore, tracksBefore, tracksAfter: tracksBefore, removedConstant: 0, removedKeys: 0 } };
        }
      }
      return { clip: threeClip, accepted: false, gateFailed: true, attemptsTried: tried, quality: null, stats: { keysBefore, keysAfter: keysBefore, tracksBefore, tracksAfter: tracksBefore, removedConstant: 0, removedKeys: 0 } };
    },
  };
  return adapter;
}

async function loadCore() {
  try {
    const m = await import('./export-optimizer-core.js');
    const missing = CORE_FNS.filter((f) => typeof m[f] !== 'function');
    if (missing.length) throw new Error(`core builder-1 thiếu hàm: ${missing.join(', ')}`);
    b1 = m;
    coreSource = 'builder-1-core';
    return buildAdapter(m);
  } catch (e) {
    b1 = null;
    coreSource = 'fallback';
    coreLoadNote = e?.message || String(e);
    return buildAdapter(null);
  }
}


// ---------- đo scene (thu thập cục bộ — xem ghi chú ở đầu file) ----------
// Cùng các trường mà các trang khác dùng (meshes/tris/verts/bones/clips/
// materials/textures/skinnedMeshes), đếm bằng traverse trực tiếp.
function collectSceneStats(root, animations) {
  const stats = {
    verts: 0, tris: 0, meshes: 0, skinnedMeshes: 0, nodes: 0,
    materials: 0, bones: 0, textures: 0,
    clips: Array.isArray(animations) ? animations.length : 0,
    fileSize: fileBytes,
  };
  const materialIds = new Set();
  const textureIds = new Set();
  root.traverse((o) => {
    stats.nodes++;
    if (o.isBone) stats.bones++;
    if (o.isMesh || o.isSkinnedMesh) {
      stats.meshes++;
      if (o.isSkinnedMesh) stats.skinnedMeshes++;
      const g = o.geometry;
      if (g?.attributes?.position) {
        stats.verts += g.attributes.position.count;
        stats.tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        materialIds.add(m.uuid || m);
        for (const slot of TEXTURE_SLOTS) {
          const tex = m[slot];
          if (tex && typeof tex === 'object') textureIds.add(tex.uuid || tex);
        }
      }
    }
  });
  stats.materials = materialIds.size;
  stats.textures = textureIds.size;
  return stats;
}
async function collectStats(root, animations) {
  const base = collectSceneStats(root, animations || []);
  let morphs = 0, texBytes = 0;
  const seenTex = new Set();
  root.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.morphAttributes) {
      for (const arr of Object.values(o.geometry.morphAttributes)) morphs += arr.length;
    }
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      for (const slot of TEXTURE_SLOTS) {
        const tex = m[slot];
        if (!tex || typeof tex !== 'object' || seenTex.has(tex.uuid || tex)) continue;
        seenTex.add(tex.uuid || tex);
        const img = tex.image;
        if (img && Number.isFinite(img.width) && Number.isFinite(img.height) && img.width > 0) {
          texBytes += Math.floor(img.width) * Math.floor(img.height) / 2; // ≈ JPEG, ước tính
        }
      }
    }
  });
  // Ước tính bytes animation FBX (không có container GLB để đo thật):
  // mỗi key = (itemSize + 1) số float32 (giá trị + thời gian).
  let animBytesEst = 0, animKeys = 0;
  for (const c of animations || []) {
    for (const tr of c.tracks || []) {
      const n = tr.times ? tr.times.length : 0;
      const itemSize = typeof tr.getValueSize === 'function' ? tr.getValueSize() : 3;
      animKeys += n;
      animBytesEst += n * (itemSize + 1) * 4;
    }
  }
  return { ...base, morphs, texBytes, animBytesEst, animKeys, bytes: fileBytes };
}

// ---------- hiển thị kết quả ----------
function renderClipList(animations) {
  const box = $('clip-list');
  if (!box) return;
  const clips = animations || [];
  if (!clips.length) { box.innerHTML = '<p class="muted">File này không có clip hoạt ảnh.</p>'; return; }
  box.innerHTML = clips.map((c, i) => {
    const dur = Number.isFinite(c.duration) ? `${c.duration.toFixed(1)}s` : '—';
    const keys = (c.tracks || []).reduce((s, t) => s + (t.times ? t.times.length : 0), 0);
    return `<label><input type="checkbox" class="clip-keep" data-clip="${i}" checked> ${esc(c.name || `(clip ${i + 1})`)} · ${dur} · ${keys.toLocaleString('en-US')} keys</label><br>`;
  }).join('') + '<p class="muted">Bỏ chọn clip nào thì clip đó không xuất kèm GLB. Clip trùng chuyển động (đã đo giống nhau) được gợi ý bỏ ở bước tối ưu.</p>';
}

function renderResults() {
  const el = $('opt-results');
  if (!el || !beforeStats) return;
  let html = `<p class="muted">Lõi tối ưu đang dùng: <b>${coreSource === 'builder-1-core' ? 'builder 1 — core (js/export-optimizer-core.js)' : 'fallback trong trang (core builder-1 lỗi/vắng — cùng API)'}</b>${coreLoadNote && coreSource === 'fallback' ? ` — ${esc(coreLoadNote)}` : ''}${coreApiMismatch ? ` — ${esc(coreApiMismatch)}` : ''}</p>
  <p class="muted">optimizeWithGates chạy trong trang bằng các hàm core (autoclaw.js không import được trên trang thứ ba — nó kéo theo 2 module app tự chạy init; xem ghi chú trong js/export-optimizer-app.js).</p>`;
  html += `<h3>Mô hình gốc — ${esc(fileName)}</h3>
    <p>${formatBytes(fileBytes)} · ${beforeStats.meshes} mesh · ${beforeStats.tris.toLocaleString('en-US')} tris · ${beforeStats.verts.toLocaleString('en-US')} verts · ${beforeStats.bones} xương · ${beforeStats.clips} clip · ${beforeStats.materials} material · ${beforeStats.textures} texture${fileKind === 'glb' && beforeAnalysis ? ` · mesh ${formatBytes(beforeAnalysis.meshBytes)} · anim ${formatBytes(beforeAnalysis.animBytes)} · texture ${formatBytes(beforeAnalysis.textureBytes)} · JSON ${formatBytes(beforeAnalysis.jsonBytes)}${beforeAnalysis.otherBytes ? ` · mồ côi ${formatBytes(beforeAnalysis.otherBytes)}` : ''}` : ' · (FBX: chia theo phần là ước tính từ scene)'}</p>`;
  if (!afterStats) {
    html += '<p class="muted">Chưa tối ưu — chọn mức tối ưu rồi bấm “Tối ưu (AutoClaw)”. Bảng trước/sau từng hạng mục sẽ hiện ở đây.</p>';
  } else {
    const rows = buildExportCompareRows(
      {
        bytes: beforeStats.bytes, meshBytes: beforeAnalysis?.meshBytes, animBytes: beforeAnalysis?.animBytes,
        textureBytes: beforeAnalysis?.textureBytes, jsonBytes: beforeAnalysis?.jsonBytes,
        skinBytes: beforeAnalysis?.skinBytes, otherBytes: beforeAnalysis?.otherBytes,
        clips: beforeStats.clips, animKeys: beforeAnalysis?.animKeys ?? beforeStats.animKeys,
        wristBeforeM: wristReport?.beforeM ?? null,
      },
      {
        bytes: afterStats.bytes, meshBytes: afterAnalysis?.meshBytes, animBytes: afterAnalysis?.animBytes,
        textureBytes: afterAnalysis?.textureBytes, jsonBytes: afterAnalysis?.jsonBytes,
        skinBytes: afterAnalysis?.skinBytes, otherBytes: afterAnalysis?.otherBytes,
        clips: afterStats.clipsKept, animKeys: afterAnalysis?.animKeys ?? afterStats.animKeys,
        maxAngleDeg: qualityReport?.maxAngleDeg, meanAngleDeg: qualityReport?.meanAngleDeg,
        maxPosMm: qualityReport?.maxPosMm,
        wristAfterM: wristReport?.afterM ?? null,
      },
    );
    const totalDelta = beforeStats.bytes > 0 ? reductionPercent(beforeStats.bytes, afterStats.bytes) : 0;
    html += `<h3>Trước / Sau tối ưu (từng hạng mục)</h3>
    <p><b>Tổng: ${formatBytes(beforeStats.bytes)} → ${formatBytes(afterStats.bytes)} (−${totalDelta.toFixed(1)}%)</b> · thời gian chạy ${afterStats.elapsedSec != null ? afterStats.elapsedSec.toFixed(1) + 's' : '—'}</p>
    <table class="compare"><tr><th align="left">Hạng mục</th><th align="right">Trước</th><th align="right">Sau</th><th align="right">Giảm</th></tr>
    ${rows.map((r) => `<tr><td>${r.label}</td><td align="right">${r.before}</td><td align="right">${r.after}</td><td align="right">${r.deltaPct === null ? '—' : `−${r.deltaPct.toFixed(1)}%`}</td></tr>`).join('')}
    </table>
    <p class="muted">Dung lượng “Sau” là kích thước GLB xuất thật (đo sau khi xuất), không phải ước tính. Mesh/texture giữ nguyên 100% — trang này chỉ siết animation (keyframe) + bỏ clip trùng + bỏ dữ liệu mồ côi khi xuất lại. Lệch khớp đo trên track (so mẫu 33 điểm/clip); quãng cổ tay đo bằng mixer thật trên xương ${wristReport ? esc(wristReport.bones.join(', ')) : '—'} ở clip “${wristReport ? esc(wristReport.clip) : '—'}”.</p>`;
    if (droppedClips.length) {
      html += `<p><b>Clip đã bỏ (${droppedClips.length}):</b> ${droppedClips.map((d) => `${esc(d.name)} — ${esc(d.reason)}`).join('; ')}</p>`;
    }
    if (qualityReport?.gateFailed?.length) {
      html += `<p class="warn">Cổng chất lượng KHÔNG qua — giữ nguyên clip gốc: ${qualityReport.gateFailed.map(esc).join(', ')}. Các clip này không bị siết (an toàn hơn là xuất clip lỗi).</p>`;
    }
    if (qualityReport?.perClip?.length) {
      html += `<h3>Chất lượng từng clip (cổng: ≤ ${qualityReport.gateAngle}° / ≤ ${qualityReport.gatePos} mm)</h3>
      <table class="compare"><tr><th align="left">Clip</th><th align="right">Keys trước→sau</th><th align="right">Lệch tối đa</th><th align="right">Lệch TB</th><th align="right">Kết quả</th></tr>
      ${qualityReport.perClip.map((c) => `<tr><td>${esc(c.name)}</td><td align="right">${c.keysBefore.toLocaleString('en-US')} → ${c.keysAfter.toLocaleString('en-US')}</td><td align="right">${c.maxAngleDeg.toFixed(2)}° / ${c.maxPosMm.toFixed(2)} mm</td><td align="right">${c.meanAngleDeg.toFixed(2)}°</td><td align="right">${c.accepted ? 'Qua cổng' : 'Giữ gốc'}</td></tr>`).join('')}
      </table>`;
    }
    if (afterStats.verify) html += `<p><b>Kiểm lại GLB:</b> ${esc(afterStats.verify)}</p>`;
    if (afterStats.note) html += `<p class="warn">${esc(afterStats.note)}</p>`;
  }
  el.innerHTML = html;
}

function buildRestMap(root) {
  const map = {};
  root.traverse((o) => {
    if (!o.isBone && !o.isObject3D) return;
    if (o.isBone || o.name) {
      map[o.name] = {
        quaternion: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w],
        position: [o.position.x, o.position.y, o.position.z],
      };
    }
  });
  return map;
}

async function onImport(file) {
  if (!file) return;
  const v = validateExportFile(file.name, file.size);
  if (!v.ok) { toast(v.error); return; }
  try {
    setStatus('Đang đọc file…', false);
    const buf = await file.arrayBuffer();
    fileKind = /\.fbx$/i.test(file.name) ? 'fbx' : 'glb';
    rawBuffer = fileKind === 'glb' ? buf : null;
    let obj, animations;
    if (fileKind === 'glb') {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const res = await new GLTFLoader().parseAsync(buf.slice(0), '');
      obj = res.scene;
      animations = res.animations || [];
    } else {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      obj = new FBXLoader().parse(buf, '');
      animations = obj.animations || [];
    }
    // GLTFLoader trả animations riêng (res.animations), scene không có
    // sẵn .animations — gắn vào để mọi bước sau (tối ưu, so sánh, xuất)
    // đều đọc từ originalObj.animations. (FBXLoader thì parse() đã gắn.)
    obj.animations = animations;
    originalObj = obj;
    optimizedObj = null; afterStats = null; afterAnalysis = null; lastExportedBuf = null;
    qualityReport = null; droppedClips = []; wristReport = null;
    fileName = file.name; fileBytes = file.size;
    restMap = buildRestMap(originalObj);
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    beforeStats = await collectStats(originalObj, animations);
    beforeAnalysis = null;
    if (fileKind === 'glb') {
      const r = core.analyzeGLB(buf.slice(0));
      beforeAnalysis = r.ok ? r : null;
      if (!beforeAnalysis) toast('Không phân tích được GLB theo từng phần — chỉ đo tổng.');
    } else {
      // FBX: chia theo phần là ước tính từ scene (không có container GLB).
      beforeAnalysis = {
        meshBytes: null, animBytes: beforeStats.animBytesEst, textureBytes: beforeStats.texBytes,
        jsonBytes: null, skinBytes: null, otherBytes: null,
        clips: animations.length, animKeys: beforeStats.animKeys,
      };
    }
    renderClipList(animations);
    const sug = suggestLevel(fileBytes, beforeAnalysis?.animBytes || 0);
    const levelInput = document.querySelector(`input[name="level"][value="${sug.id}"]`);
    if (levelInput) levelInput.checked = true;
    updateCustomInputs();
    const rig = beforeStats.skinnedMeshes > 0 || beforeStats.bones > 0;
    const warn = $('rig-warning');
    if (warn) warn.style.display = rig ? 'block' : 'none';
    setStatus(`Đã tải: ${file.name} · ${formatBytes(fileBytes)} · ${beforeStats.tris.toLocaleString('en-US')} tris${rig ? ` · rig ${beforeStats.bones} xương` : ''} · ${beforeStats.clips} clip`, true);
    $('btn-optimize').disabled = false;
    $('btn-export').disabled = true;
    $('btn-verify').disabled = true;
    $('btn-opt').disabled = true;
    renderResults();
    setStep(1);
    toast(`Đã tải ${file.name} — mức gợi ý: ${sug.label}${beforeAnalysis?.animBytes ? ` (animation chiếm ${Math.round((beforeAnalysis.animBytes / fileBytes) * 100)}% dung lượng)` : ''}.`);
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được file: ' + (e?.message || e));
  }
}

// ---------- mức + tùy chỉnh ----------
function updateCustomInputs() {
  const custom = document.querySelector('input[name="level"]:checked')?.value === 'custom';
  const box = $('custom-inputs');
  if (box) box.style.display = custom ? '' : 'none';
}
function readLevelOpts() {
  const level = levelById(document.querySelector('input[name="level"]:checked')?.value || 'medium');
  if (level.id !== 'custom') return { level: level.id, angleDeg: level.angleDeg, posMm: level.posMm, fps: level.fps };
  const num = (id, def) => {
    const v = parseFloat($(id)?.value);
    return Number.isFinite(v) && v > 0 ? v : def;
  };
  return {
    level: 'custom',
    angleDeg: Math.min(10, num('inp-angle', 1)),
    posMm: Math.min(50, num('inp-pos', 2)),
    fps: Math.min(120, Math.max(1, num('inp-fps', 24))),
  };
}
function keptClipIndices() {
  return new Set([...document.querySelectorAll('.clip-keep:checked')].map((el) => parseInt(el.dataset.clip, 10)));
}

// ---------- phát hiện clip trùng chuyển động ----------
function trackDescriptor(tr, duration) {
  return {
    times: Array.from(tr.times || []),
    values: Array.from(tr.values || []),
    itemSize: typeof tr.getValueSize === 'function' ? tr.getValueSize() : 3,
    isQuat: tr.ValueTypeName === 'quaternion',
    duration,
  };
}
function findDuplicateGroups(clips) {
  const sigs = clips.map((c) => clipMotionSignature((c.tracks || []).map((t) => trackDescriptor(t, c.duration || 0))));
  const groups = [];
  const used = new Set();
  for (let i = 0; i < clips.length; i++) {
    if (used.has(i)) continue;
    const group = [i];
    for (let j = i + 1; j < clips.length; j++) {
      if (!used.has(j) && motionSignaturesEqual(sigs[i], sigs[j], 0.01)) { group.push(j); used.add(j); }
    }
    used.add(i);
    if (group.length > 1) groups.push(group);
  }
  return groups;
}

// ---------- đo quãng cổ tay bằng mixer thật ----------
function measureWristTravel(rootObj, clip, wristNames) {
  if (!clip || !rootObj) return null;
  const work = SkeletonUtils.clone(rootObj);
  const mixer = new THREE.AnimationMixer(work);
  const action = mixer.clipAction(clip);
  action.play();
  const bones = [];
  for (const n of [wristNames.left, wristNames.right]) {
    if (!n) continue;
    const b = work.getObjectByName(n);
    if (b) bones.push(b);
  }
  if (!bones.length) return null;
  const N = 60, dur = clip.duration || 0;
  if (dur <= 0) return null;
  const per = bones.map(() => 0);
  let prev = null, total = 0;
  for (let s = 0; s <= N; s++) {
    action.time = (s / N) * dur;
    mixer.update(0);
    work.updateMatrixWorld(true);
    const cur = bones.map((b) => b.getWorldPosition(new THREE.Vector3()));
    if (prev) for (let i = 0; i < bones.length; i++) { const d = cur[i].distanceTo(prev[i]); per[i] += d; total += d; }
    prev = cur;
  }
  mixer.stopAllAction();
  return { total, left: per[0] ?? 0, right: per[1] ?? 0, bones: bones.map((b) => b.name) };
}
function pickWristClip(clips) {
  if (!clips.length) return null;
  const pref = ['run', 'walk', 'attack', 'combo'];
  for (const p of pref) {
    const c = clips.find((x) => (x.name || '').toLowerCase().includes(p));
    if (c) return c;
  }
  return clips.reduce((a, b) => ((b.duration || 0) > (a.duration || 0) ? b : a), clips[0]);
}

// ---------- tối ưu (AutoClaw) ----------
let progBar = null;
function setRunning(running) {
  optimizing = running;
  const opt = $('btn-optimize');
  if (opt) opt.disabled = running || !originalObj;
  if ($('btn-export')) $('btn-export').disabled = running || !optimizedObj;
}

// Tạm dừng vòng render WebGL trong lúc tối ưu: vòng render (SwiftShader
// trong headless / GPU yếu) chiếm gần hết CPU và làm bước tính keyframe
// chậm ~100× (đo: toàn bộ pipeline boss1 Nhẹ 1,3 s trong Node và 4,3 s
// trong trang trống, nhưng >2 phút trên trang có viewer đang render).
// Tạm dừng rồi khôi phục đúng vòng tick cũ; thanh tiến độ vẫn chạy vì
// nó dùng setInterval/DOM, không phụ thuộc rAF.
function pauseViewerRender() {
  if (viewer?.renderer) viewer.renderer.setAnimationLoop(null);
}
function resumeViewerRender() {
  if (viewer?.renderer) viewer.renderer.setAnimationLoop(() => viewer.tick());
}

async function onOptimize() {
  if (!originalObj || optimizing) return;
  const levelOpts = readLevelOpts();
  const level = levelById(levelOpts.level);
  const gates = { maxAngleDeg: levelOpts.angleDeg, maxPosMm: levelOpts.posMm };
  const keepIdx = keptClipIndices();
  const allClips = originalObj.animations || [];
  const clips = allClips.filter((_, i) => keepIdx.has(i));
  if (!clips.length) { toast('Không có clip nào được chọn để tối ưu.'); return; }
  const dropDup = $('chk-drop-dup')?.checked !== false;
  cancelToken = createCancelToken();
  setRunning(true);
  startMs = Date.now();
  setStep(1);
  qualityReport = null; droppedClips = []; wristReport = null;
  afterStats = null; afterAnalysis = null; lastExportedBuf = null;
  const t0 = Date.now();
  const stepClips = { intermediate: new Map(), final: new Map(), quality: [] }; // name -> clip
  try {
    progBar.start(OPTIMIZE_STEPS.length, 'Bắt đầu tối ưu…');
    pauseViewerRender(); // dành CPU cho bước tính keyframe (xem ghi chú trên)
    const signal = progBar.signal;
    const throwIf = () => { cancelToken.throwIfCancelled(); if (signal?.aborted) throw new Error('cancelled'); };
    const res = await runSteps([
      { label: 'Đo mô hình gốc', run: async () => { await tick(); throwIf(); } },
      { label: 'Phát hiện clip trùng chuyển động', run: async ({ progress }) => {
        const groups = findDuplicateGroups(clips);
        for (const g of groups) {
          // Giữ clip nhiều key nhất trong nhóm (fidelity cao nhất).
          let best = g[0];
          for (const i of g) {
            const ki = (clips[i].tracks || []).reduce((s, t) => s + t.times.length, 0);
            const kb = (clips[best].tracks || []).reduce((s, t) => s + t.times.length, 0);
            if (ki > kb) best = i;
          }
          for (const i of g) {
            if (i === best) continue;
            if (dropDup) {
              droppedClips.push({ name: clips[i].name || `(clip ${i + 1})`, reason: `trùng chuyển động với “${clips[best].name || `(clip ${best + 1})`}” (đã đo giống nhau, sai số ≤ 0,01)` });
              stepClips.final.set(clips[i].name, null); // đánh dấu bỏ
            }
          }
          await tick(); throwIf();
        }
        progress(1);
      } },
      { label: 'Bỏ track hằng + giảm keyframe', run: async ({ progress }) => {
        let done = 0;
        for (const c of clips) {
          throwIf();
          if (stepClips.final.get(c.name) === null) { done++; continue; } // đã bỏ vì trùng
          const s1 = core.removeConstantTracks(c, levelOpts.angleDeg, levelOpts.posMm);
          const s2 = core.reduceKeyframes(s1.clip, levelOpts.angleDeg, levelOpts.posMm);
          stepClips.intermediate.set(c.name, { clip: s2.clip, removedConstant: s1.removed?.length || 0, removedKeys: s2.removedKeys || 0, bakeable: s1.bakeable || [] });
          done++;
          progress(done / clips.length, `Bỏ track hằng + giảm keyframe (${done}/${clips.length} clip)`);
          await tick();
        }
      } },
      { label: 'Resample về fps đích + quantize', run: async ({ progress }) => {
        let done = 0;
        for (const c of clips) {
          throwIf();
          if (stepClips.final.get(c.name) === null) { done++; continue; }
          const inter = stepClips.intermediate.get(c.name);
          if (!inter) { done++; continue; }
          const s3 = core.resampleClip(inter.clip, levelOpts.fps);
          const s4 = core.quantizeClip(s3.clip);
          stepClips.intermediate.set(c.name, { ...inter, clip: s4.clip });
          done++;
          progress(done / clips.length, `Resample + quantize (${done}/${clips.length} clip)`);
          await tick();
        }
      } },
      { label: 'Đo lại + cổng chất lượng (AutoClaw)', run: async ({ progress }) => {
        let done = 0;
        const perClip = [];
        const gateFailed = [];
        let maxAngle = 0, sumAngle = 0, maxPos = 0;
        for (const c of clips) {
          throwIf();
          if (stepClips.final.get(c.name) === null) { done++; continue; }
          const inter = stepClips.intermediate.get(c.name);
          if (!inter) { done++; continue; }
          const q = core.measureClipQuality(c, inter.clip);
          const gateCheck = checkGatesLocal(q, gates);
          const pass = gateCheck.pass;
          let finalClip = inter.clip, accepted = pass;
          if (!pass) {
            // Vòng AutoClaw: thử lại với optimizeWithGates (siết nhẹ dần);
            // vẫn không qua cổng thì giữ nguyên clip gốc.
            const retry = core.optimizeWithGates(c, levelOpts, gates);
            if (retry.accepted) {
              finalClip = retry.clip;
              const q2 = retry.quality || q;
              perClip.push({ name: c.name, keysBefore: retry.stats.keysBefore, keysAfter: retry.stats.keysAfter, maxAngleDeg: q2.maxAngleDeg, meanAngleDeg: q2.meanAngleDeg, maxPosMm: q2.maxPosMm, accepted: true });
              maxAngle = Math.max(maxAngle, q2.maxAngleDeg); sumAngle += q2.meanAngleDeg; maxPos = Math.max(maxPos, q2.maxPosMm);
            } else {
              finalClip = c; accepted = false;
              gateFailed.push(c.name);
              const failNote = checkGatesLocal(retry.quality || q, gates).failures.join('; ');
              perClip.push({ name: c.name, keysBefore: (c.tracks || []).reduce((s, t) => s + t.times.length, 0), keysAfter: (c.tracks || []).reduce((s, t) => s + t.times.length, 0), maxAngleDeg: q.maxAngleDeg, meanAngleDeg: q.meanAngleDeg, maxPosMm: q.maxPosMm, accepted: false, note: failNote });
            }
          } else {
            perClip.push({ name: c.name, keysBefore: (c.tracks || []).reduce((s, t) => s + t.times.length, 0), keysAfter: (finalClip.tracks || []).reduce((s, t) => s + t.times.length, 0), maxAngleDeg: q.maxAngleDeg, meanAngleDeg: q.meanAngleDeg, maxPosMm: q.maxPosMm, accepted: true });
            maxAngle = Math.max(maxAngle, q.maxAngleDeg); sumAngle += q.meanAngleDeg; maxPos = Math.max(maxPos, q.maxPosMm);
          }
          stepClips.final.set(c.name, finalClip);
          done++;
          progress(done / clips.length, `Cổng chất lượng (${done}/${clips.length} clip)`);
          await tick();
        }
        const n = Math.max(1, perClip.filter((p) => p.accepted).length);
        qualityReport = { gateAngle: gates.maxAngleDeg, gatePos: gates.maxPosMm, maxAngleDeg: maxAngle, meanAngleDeg: sumAngle / n, maxPosMm: maxPos, perClip, gateFailed };
      } },
      { label: 'Đo quãng cổ tay trước/sau', run: async () => {
        await tick(); throwIf();
        const boneNames = [];
        originalObj.traverse((o) => { if (o.isBone) boneNames.push(o.name); });
        const wrist = findWristBoneNames(boneNames);
        const wristClip = pickWristClip(clips.filter((c) => stepClips.final.get(c.name) !== null));
        if (wristClip && (wrist.left || wrist.right)) {
          const optClip = stepClips.final.get(wristClip.name);
          const before = measureWristTravel(originalObj, wristClip, wrist);
          const after = optClip ? measureWristTravel(originalObj, optClip, wrist) : null;
          if (before && after) {
            wristReport = { clip: wristClip.name, bones: before.bones, beforeM: before.total, afterM: after.total };
          }
        }
      } },
      { label: 'Xuất GLB + đo thật dung lượng sau', run: async ({ progress }) => {
        await tick(); throwIf();
        const { clone } = SkeletonUtils;
        const work = clone(originalObj);
        const keptClips = [];
        for (const c of clips) {
          const f = stepClips.final.get(c.name);
          if (f) keptClips.push(f);
        }
        work.animations = keptClips;
        optimizedObj = work;
        progress(0.5, 'Xuất GLB đã tối ưu…');
        const exporter = new GLTFExporter();
        const result = await exporter.parseAsync(work, { binary: true, animations: keptClips });
        const buf = result instanceof ArrayBuffer ? result : result;
        lastExportedBuf = buf;
        lastExportedName = fileName.replace(/\.(glb|gltf|fbx)$/i, '') + '-optimized.glb';
        progress(0.8, 'Đo thật GLB đã xuất…');
        const r = core.analyzeGLB(buf.slice(0));
        afterAnalysis = r.ok ? r : null;
        afterStats = {
          bytes: buf.byteLength,
          clipsKept: keptClips.length,
          animKeys: afterAnalysis?.animKeys ?? 0,
          elapsedSec: (Date.now() - t0) / 1000,
          note: [
            droppedClips.length ? `Đã bỏ ${droppedClips.length} clip trùng chuyển động.` : '',
            qualityReport?.gateFailed?.length ? `${qualityReport.gateFailed.length} clip không qua cổng — giữ nguyên gốc.` : '',
            coreApiMismatch,
          ].filter(Boolean).join(' '),
        };
        progress(1, 'Xong');
      } },
    ], { bar: progBar, signal });
    if (res.cancelled) {
      toast('Đã hủy tối ưu — giữ nguyên bản gốc.');
      viewer.setObject(originalObj);
      renderResults();
      return;
    }
    if (res.error) throw res.error;
    progBar.complete('Xong');
    renderResults();
    $('btn-opt').disabled = false;
    $('btn-export').disabled = false;
    $('btn-verify').disabled = false;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
    setupCompareViewers();
    setStep(2);
    const totalDelta = beforeStats.bytes > 0 ? reductionPercent(beforeStats.bytes, afterStats.bytes) : 0;
    toast(`Đã tối ưu: ${formatBytes(beforeStats.bytes)} → ${formatBytes(afterStats.bytes)} (−${totalDelta.toFixed(1)}%) trong ${afterStats.elapsedSec.toFixed(1)}s · lệch tối đa ${qualityReport.maxAngleDeg.toFixed(2)}° / ${qualityReport.maxPosMm.toFixed(2)} mm.`);
  } catch (e) {
    if (e && e.message === 'cancelled') {
      toast('Đã hủy tối ưu — giữ nguyên bản gốc.');
      viewer.setObject(originalObj);
    } else {
      console.error(e);
      toast('Tối ưu thất bại: ' + (e?.message || e));
    }
  } finally {
    resumeViewerRender();
    setRunning(false);
  }
}

// ---------- so sánh cạnh nhau (2 viewport, cùng pose/cùng camera) ----------
function setupCompareViewers() {
  if (!originalObj || !optimizedObj) return;
  const hostO = $('viewport-orig'), hostQ = $('viewport-opt');
  if (!hostO || !hostQ) return;
  if (!viewerOrig) {
    viewerOrig = new Viewer(hostO);
    viewerOpt = new Viewer(hostQ);
    viewerOrig.onTick = (dt) => { if (compareState.playing) advanceCompare(dt); };
    viewerOpt.onTick = () => {};
    window.addEventListener('resize', () => { viewerOrig.resize(); viewerOpt.resize(); });
  }
  viewerOrig.setObject(SkeletonUtils.clone(originalObj));
  viewerOpt.setObject(SkeletonUtils.clone(optimizedObj));
  viewerOrig.resize(); viewerOpt.resize();
  syncCompareCamera();
  // Clip chung cho cả 2 phía (theo tên).
  const optNames = new Set((optimizedObj.animations || []).map((c) => c.name));
  const common = (originalObj.animations || []).map((c) => c.name).filter((n) => optNames.has(n));
  const sel = $('sel-compare-clip');
  if (sel) {
    sel.innerHTML = common.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    sel.value = common.includes(compareState.clipName) ? compareState.clipName : (common[0] || '');
  }
  const sec = $('compare-section');
  if (sec) sec.style.display = '';
  if (common.length) setupCompareClip(sel ? sel.value : common[0]);
}
function setupCompareClip(name) {
  if (!viewerOrig || !viewerOpt) return;
  const oc = (originalObj.animations || []).find((c) => c.name === name);
  const qc = (optimizedObj.animations || []).find((c) => c.name === name);
  if (!oc || !qc) { compareMixers = { orig: null, opt: null }; compareActions = { orig: null, opt: null }; return; }
  compareState.clipName = name;
  compareState.time = 0;
  compareState.playing = false;
  const playBtn = $('btn-compare-play');
  if (playBtn) playBtn.textContent = '▶ Phát';
  compareMixers.orig = new THREE.AnimationMixer(viewerOrig.model);
  compareMixers.opt = new THREE.AnimationMixer(viewerOpt.model);
  compareActions.orig = compareMixers.orig.clipAction(oc);
  compareActions.opt = compareMixers.opt.clipAction(qc);
  compareActions.orig.play(); compareActions.opt.play();
  compareActions.orig.paused = true; compareActions.opt.paused = true;
  const slider = $('compare-time');
  if (slider) { slider.max = oc.duration || 0; slider.step = 0.01; slider.value = 0; }
  const lab = $('compare-time-label');
  if (lab) lab.textContent = `0.00s / ${(oc.duration || 0).toFixed(2)}s`;
  setCompareTime(0);
}
function setCompareTime(t) {
  compareState.time = t;
  for (const side of ['orig', 'opt']) {
    const action = compareActions[side], mixer = compareMixers[side];
    if (!action || !mixer) continue;
    action.time = t;
    mixer.update(0);
  }
  const slider = $('compare-time');
  if (slider && document.activeElement !== slider) slider.value = String(t);
  const clip = (originalObj.animations || []).find((c) => c.name === compareState.clipName);
  const lab = $('compare-time-label');
  if (lab && clip) lab.textContent = `${t.toFixed(2)}s / ${clip.duration.toFixed(2)}s`;
}
function advanceCompare(dt) {
  const clip = (originalObj.animations || []).find((c) => c.name === compareState.clipName);
  if (!clip || !compareMixers.orig) return;
  const dur = clip.duration || 0;
  let t = compareState.time + dt * compareState.speed;
  if (t >= dur) t = 0;
  setCompareTime(t);
}
function syncCompareCamera() {
  if (!viewerOrig || !viewerOpt) return;
  viewerOpt.camera.position.copy(viewerOrig.camera.position);
  viewerOpt.controls.target.copy(viewerOrig.controls.target);
  viewerOpt.controls.update();
}
function captureCompareShots() {
  if (!viewerOrig || !viewerOpt) { toast('Chưa có bản tối ưu để so sánh.'); return; }
  const t = compareState.time;
  setCompareTime(t);
  const shots = {};
  for (const [side, vw] of [['orig', viewerOrig], ['opt', viewerOpt]]) {
    vw.scene.updateMatrixWorld(true);
    vw.renderer.render(vw.scene, vw.camera);
    shots[side] = vw.renderer.domElement.toDataURL('image/png');
  }
  const imgO = $('shot-orig'), imgQ = $('shot-opt');
  if (imgO) imgO.src = shots.orig;
  if (imgQ) imgQ.src = shots.opt;
  const box = $('compare-shots');
  if (box) box.style.display = '';
  const cap = $('shot-caption');
  if (cap) cap.textContent = `Cùng clip “${compareState.clipName}” — cùng thời điểm ${t.toFixed(2)}s — cùng góc camera. Xem bằng mắt: 2 ảnh phải giống nhau (tư thế, tỉ lệ, vị trí tay/chân).`;
  if (window.__exportOpt) window.__exportOpt.shots = shots;
  toast('Đã chụp ảnh so sánh — xem 2 ảnh cạnh nhau bên dưới.');
}

// ---------- xuất / kiểm lại / script Blender ----------
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function onExport() {
  if (!optimizedObj || !lastExportedBuf) return;
  const blob = new Blob([lastExportedBuf], { type: 'model/gltf-binary' });
  downloadBlob(blob, lastExportedName);
  if (afterStats) { afterStats.bytes = blob.size; renderResults(); }
  setStep(3);
  toast(`Đã xuất ${lastExportedName} (${formatBytes(blob.size)}). Bấm “Kiểm lại GLB” để nạp lại và đối chiếu mesh/xương/clip.`);
}
async function onVerify() {
  if (!lastExportedBuf) return;
  try {
    $('btn-verify').disabled = true;
    toast('Đang nạp lại GLB vừa xuất để kiểm…');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const res = await new GLTFLoader().parseAsync(lastExportedBuf.slice(0), '');
    let meshes = 0, bones = 0, tris = 0;
    const clips = (res.animations || []).length;
    res.scene.traverse((o) => {
      if (o.isBone) bones++;
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g?.attributes?.position) tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
    });
    if (afterStats) {
      afterStats.verify = `GLB xuất lại đọc được: ${meshes} mesh · ${tris.toLocaleString('en-US')} tris · ${bones} xương · ${clips} clip (so với sau tối ưu: ${(afterAnalysis?.tris ?? afterStats.tris ?? 0).toLocaleString('en-US')} tris · ${afterStats.clipsKept} clip).`;
      renderResults();
    }
    toast(`Kiểm lại GLB OK: ${meshes} mesh, ${tris.toLocaleString('en-US')} tris, ${bones} xương, ${clips} clip.`);
  } catch (e) {
    console.error(e);
    toast('Kiểm lại GLB thất bại: ' + (e?.message || e));
  } finally {
    $('btn-verify').disabled = false;
  }
}
async function checkBlenderScript() {
  const link = $('btn-blender-script'), note = $('blender-script-note');
  if (!link) return;
  try {
    const r = await fetch('../scripts/export_optimized_fbx_blender51.py', { method: 'HEAD' });
    if (r.ok) {
      link.href = '../scripts/export_optimized_fbx_blender51.py';
      link.removeAttribute('aria-disabled');
      if (note) note.textContent = 'Script Blender đã có trong repo — tải về, mở trong Blender 5.1, chọn GLB đã tối ưu để xuất FBX.';
    } else throw new Error('HTTP ' + r.status);
  } catch (e) {
    link.removeAttribute('href');
    link.setAttribute('aria-disabled', 'true');
    link.classList.add('disabled');
    if (note) note.textContent = 'Script Blender (scripts/export_optimized_fbx_blender51.py) chưa có trong repo — builder 3 đang làm. Tạm thời: mở GLB đã tối ưu trong Blender rồi File → Export → FBX thủ công.';
  }
}

// ---------- init ----------
async function init() {
  THREE = await import('three');
  ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  ({ Viewer } = await import('./viewer.js'));
  const { clone: skClone } = await import('three/addons/utils/SkeletonUtils.js');
  SkeletonUtils = { clone: skClone };
  ({ wireAutoGenBar, runSteps } = await import('./autogen-progress.js'));
  core = await loadCore();
  viewer = new Viewer($('viewport'));
  progBar = wireAutoGenBar($('opt-progress-host')).bar;
  $('opt-progress-host').style.display = 'none';
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onImport(e.target.files[0]); e.target.value = ''; });
  const vp = $('viewport');
  if (vp) {
    vp.addEventListener('dragover', (e) => { e.preventDefault(); });
    vp.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) onImport(f); });
  }
  document.querySelectorAll('input[name="level"]').forEach((el) => el.addEventListener('change', updateCustomInputs));
  $('btn-optimize').onclick = onOptimize;
  $('btn-export').onclick = onExport;
  $('btn-verify').onclick = onVerify;
  $('btn-orig').onclick = () => {
    if (!originalObj) return;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on');
    viewer.setObject(originalObj);
  };
  $('btn-opt').onclick = () => {
    if (!optimizedObj) return;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
  };
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => viewer.resetCamera();
  const selClip = $('sel-compare-clip');
  if (selClip) selClip.addEventListener('change', (e) => setupCompareClip(e.target.value));
  const slider = $('compare-time');
  if (slider) slider.addEventListener('input', (e) => { compareState.playing = false; const b = $('btn-compare-play'); if (b) b.textContent = '▶ Phát'; setCompareTime(parseFloat(e.target.value) || 0); });
  const playBtn = $('btn-compare-play');
  if (playBtn) playBtn.onclick = () => {
    if (!compareActions.orig) return;
    compareState.playing = !compareState.playing;
    playBtn.textContent = compareState.playing ? '⏸ Tạm dừng' : '▶ Phát';
    if (compareActions.orig) compareActions.orig.paused = !compareState.playing;
    if (compareActions.opt) compareActions.opt.paused = !compareState.playing;
  };
  const syncBtn = $('btn-sync-cam');
  if (syncBtn) syncBtn.onclick = syncCompareCamera;
  const capBtn = $('btn-capture');
  if (capBtn) capBtn.onclick = captureCompareShots;
  updateCustomInputs();
  checkBlenderScript();
  setStep(0);
  window.__exportOpt = {
    get coreSource() { return coreSource; },
    get coreLoadNote() { return coreLoadNote; },
    get coreApiMismatch() { return coreApiMismatch; },
    get beforeStats() { return beforeStats; },
    get afterStats() { return afterStats; },
    get beforeAnalysis() { return beforeAnalysis; },
    get afterAnalysis() { return afterAnalysis; },
    get qualityReport() { return qualityReport; },
    get droppedClips() { return droppedClips; },
    get wristReport() { return wristReport; },
    get fileName() { return fileName; },
    shots: null,
  };
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
