// fbx-auto-gen-ai-app.js — Trang "FBX Auto Gen AI" (tools/fbx-auto-gen-ai.html).
//
// MỘT NÚT "Auto Gen AI" chạy toàn bộ pipeline FBX tự động trong trình duyệt:
//   1. Nhập FBX (kéo-thả + chọn file)
//   2. Phân tích (rig? clip? texture nhúng? tỉ lệ/chiều cao? hướng up-axis?
//      biến dạng theo detectDeformation)
//   3. Tự sửa theo nguyên nhân đo được (engine Auto AI có sẵn)
//   4. Tự rig nếu mesh-only (luồng rig có sẵn)
//   5. Gắn clip + phát thử (clip của file, hoặc 1 clip procedural có sẵn)
//   6. Xuất GLB (GLTFExporter)
//
// TRUNG THỰC (bắt buộc): mọi xử lý chạy hoàn toàn trong trình duyệt theo
// luật đo được — KHÔNG phải model AI cloud, KHÔNG gọi API ngoài.
// Chuỗi HONESTY_NOTE được import dùng lại từ js/autogen-ai-fix.js.
//
// TÁI DÙNG (CHỈ import, KHÔNG sửa, KHÔNG viết lại):
//   - js/autogen-ai-fix.js: diagnoseToPlan, renderPlan, formatAutoFixReport,
//     autoFix, detectForm, HONESTY_NOTE / HONESTY_SHORT, CAUSES.
//   - js/rigbiendang.js: detectDeformation, runGates, formatGatesSummary,
//     DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT.
//   - js/rig.js (pure): detectUpAxis, canonicalizePositions,
//     measureBodyProportions, generateRig, skinWeights,
//     checkNeckHeadGeometry — cho bước tỉ lệ/hướng + fallback rig.
//   - js/mapping.js: autoMapWithFallbacks — mapping xương -> vai trò.
//   - js/autogen-progress.js: runSteps, wireAutoGenBar, stepLabel,
//     stepPercent — % + tên bước + Hủy thật.
//   - js/testrig-measure.js: measureTestRigAsync — cổng Test Rig thật.
//   - 3 hàm pure formatBytes / computeFitDistance / parseFBXHeader được
//     định nghĩa NGAY TRONG module này (bản sao y hệt fbx-viewer-app.js):
//     KHÔNG import từ js/fbx-viewer-app.js vì module đó boot cả app FBX
//     Viewer khi import (xem chú thích ở chỗ import).
//   - js/auto-rig.js (dynamic import, trình duyệt): runAutoRigPipeline —
//     luồng rig có sẵn (cần adapter api; xem tryAutoRigPipeline()).
//   - js/packs.js: KHÔNG dùng nữa (2026-12-01, LỖI 1): file này import
//     data/packs.json bằng import attribute `with` — trình duyệt cũ parse
//     lỗi "Unexpected token 'with'" làm chết bước clip 6/7. Clip
//     procedural Idle được sinh nội bộ (buildLocalProceduralIdle, đúng
//     spec KIND_TRACKS.idle của packs.js) nên trang không còn import
//     packs.js ở bất cứ đường nào.
//
// BƯỚC TỰ LÀM RIÊNG TRONG MODULE NÀY (engine Auto AI chưa có cho FBX —
// ghi rõ điểm tích hợp, KHÔNG viết lại engine biến dạng):
//   (A) Sửa tỉ lệ + hướng cho FBX: planScaleFix() (cm -> m khi chiều cao
//       đo được trong khoảng cm) + planUpAxisFix() (xoay object về Y-up
//       theo detectUpAxis). Engine chỉ biết sửa tư thế/mapping/cổ/skin,
//       không có bước scale/up-axis cho FBX.
//   (B) Fallback rig khi runAutoRigPipeline() từ chối (adapter của nó gắn
//       với state/viewer của js/app.js): generateRig + skinWeights (rig.js)
//       + bind THREE.Skeleton — chỉ dùng khi pipeline chính báo không ok.
//   (C) Phát thử clip + đo chuyển động thật (mixer + đo vị trí world của
//       xương tay/chân theo thời gian).
//   (D) Xuất GLB + ghi rõ trình duyệt không xuất FBX trực tiếp.
//
// Pure helpers được export và Node-safe: không static import 'three',
// three chỉ được dynamic import trong khối trình duyệt ở cuối file.
import {
  diagnoseToPlan, renderPlan, formatAutoFixReport, autoFix, detectForm,
  HONESTY_NOTE, HONESTY_SHORT, CAUSES,
} from './autogen-ai-fix.js';
import {
  detectDeformation, runGates, formatGatesSummary,
  DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT,
} from './rigbiendang.js';
import {
  detectUpAxis, canonicalizePositions, measureBodyProportions,
  generateRig, skinWeights, checkNeckHeadGeometry,
} from './rig.js';
import { autoMapWithFallbacks, autoMapQuadruped, autoMapByTopology, QUAD_ROLES } from './mapping.js';
import { runSteps, wireAutoGenBar, stepLabel, stepPercent } from './autogen-progress.js';
import { measureTestRigAsync } from './testrig-measure.js';
import { analyzeBlend, decompressBlendGzip, isGzipBlend, BLEND_LIMITS } from './blend-import.js';
import { detectQuadruped } from './rig-quadruped.js';
import { computeNeckAutofix } from './neck-autofix.js';
// KHÔNG import từ './fbx-viewer-app.js': module đó có khối browser chạy
// ngay khi import (initApp() — tạo thêm 1 WebGLRenderer/canvas trong
// #viewport rồi crash vì trang này không có các nút của FBX Viewer như
// opt-skeleton/btn-pause, hiện toast "Lỗi: Cannot read properties of null
// (reading 'addEventListener')"). 3 hàm pure dưới đây là bản sao y hệt
// hành vi của fbx-viewer-app.js (formatBytes/computeFitDistance/
// parseFBXHeader), chỉ để trang này không phải import module đó.

export {
  diagnoseToPlan, renderPlan, formatAutoFixReport, autoFix, detectForm,
  HONESTY_NOTE, HONESTY_SHORT, CAUSES,
  detectDeformation, runGates, formatGatesSummary,
  DEFORM_DEG, MESH_DEFORM_MM, TEST_RIG_MIN, MAPPING_MIN_PCT,
  detectUpAxis, canonicalizePositions, measureBodyProportions,
  generateRig, skinWeights, checkNeckHeadGeometry,
  autoMapWithFallbacks, autoMapQuadruped, autoMapByTopology, QUAD_ROLES,
  detectQuadruped, computeNeckAutofix,
  runSteps, wireAutoGenBar, stepLabel, stepPercent,
  measureTestRigAsync, BLEND_LIMITS,
};

// ---------- 3 hàm pure (bản sao y hệt fbx-viewer-app.js — xem chú thích
// ở import phía trên; KHÔNG import module đó để khỏi boot FBX Viewer) ----------
export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// Distance from the bounding-box centre that fits maxDim in view.
// Pure geometry: half-size / tan(fov/2), times a margin.
export function computeFitDistance(maxDim, fovDeg = 50, margin = 1.25) {
  if (!Number.isFinite(maxDim) || maxDim <= 0) return 5;
  const fov = Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : 50;
  const m = Number.isFinite(margin) && margin > 0 ? margin : 1.25;
  return (maxDim / 2 / Math.tan(((fov / 2) * Math.PI) / 180)) * m;
}

export const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  \0'; // 21 bytes incl. NUL

export function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('parseFBXHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// Binary FBX: 21-byte magic "Kaydara FBX Binary  \0", 2 reserved bytes,
// then uint32 LE version at offset 23 (e.g. 7400 = FBX 2019, 7500 = 2020).
// ASCII FBX: starts with "; FBX" and carries "FileVersion: NNNN".
// Returns { format: 'binary'|'ascii', version } or throws.
export function parseFBXHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 27) throw new Error('File quá ngắn, không phải FBX');
  const magic = String.fromCharCode(...u8.subarray(0, FBX_BINARY_MAGIC.length));
  if (magic === FBX_BINARY_MAGIC) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const version = dv.getUint32(23, true);
    if (version < 6000 || version > 9000) throw new Error(`Phiên bản FBX nhị phân lạ: ${version}`);
    return { format: 'binary', version };
  }
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  if (head.startsWith('; FBX')) {
    const m = head.match(/FileVersion:\s*(\d+)/);
    const version = m ? parseInt(m[1], 10) : 0;
    if (!version || version < 6000 || version > 9000) throw new Error('File FBX ASCII không đọc được phiên bản');
    return { format: 'ascii', version };
  }
  throw new Error('Không phải file FBX (không có magic nhị phân “Kaydara FBX Binary” hay đầu ASCII “; FBX”)');
}

// Trình duyệt KHÔNG xuất FBX trực tiếp — xuất GLB, đổi sang FBX bằng
// Blender (File -> Import GLB -> Export FBX) nếu cần.
export const FBX_EXPORT_NOTE =
  'Trình duyệt không xuất FBX trực tiếp — xuất GLB rồi đổi sang FBX bằng Blender (Import GLB → Export FBX) nếu cần.';

// ---------- đầu vào FBX / .blend / GLB (pure, Node-safe) ----------
// Trình duyệt không đọc hết file .blend (xem BLEND_LIMITS trong
// js/blend-import.js): chỉ đọc được header, danh sách block và tên
// object/mesh/armature/action. Muốn có hình học/rig/animation thật thì
// phải xuất GLB/FBX từ Blender trước (scripts/export_blend_to_*.py).
export const INPUT_EXTS = ['.fbx', '.blend', '.glb'];

export function inputKind(fileName) {
  const n = String(fileName || '').toLowerCase();
  if (n.endsWith('.blend')) return 'blend';
  if (n.endsWith('.glb')) return 'glb';
  if (n.endsWith('.fbx')) return 'fbx';
  return null;
}

// Liệt kê tối đa max tên, còn lại gom thành "+N".
export function listNames(arr, max = 10) {
  const list = Array.isArray(arr) ? arr : [];
  if (!list.length) return '—';
  const shown = list.slice(0, max);
  return list.length > max ? `${shown.join(', ')} +${list.length - max}` : shown.join(', ');
}

// Lệnh CLI chuyển đổi .blend trong Blender (chạy ngoài trình duyệt).
export function blendConvertCommand(fileName, kind = 'glb') {
  const script = kind === 'fbx' ? 'export_blend_to_fbx.py' : 'export_blend_to_glb.py';
  const out = kind === 'fbx' ? 'out.fbx' : 'out.glb';
  return `blender --background ${fileName} --python ${script} -- ${out}`;
}

// Ghi chú khi file GLB/FBX đã chuyển đổi được kéo vào sau khi đã phân
// tích .blend: khớp tên gốc thì ghi khớp, không khớp vẫn tiếp tục nhưng
// ghi rõ là "file chuyển đổi", không khẳng định khớp tên.
export function continuedFromBlendNote(pending, fileName) {
  if (!pending) return null;
  const base = (s) => String(s || '').replace(/\.[^.]*$/, '').toLowerCase();
  const match = base(pending.fileName) === base(fileName);
  return match
    ? `Tiếp tục từ file .blend ${pending.fileName} (Blender ${pending.version}) — tên file chuyển đổi khớp tên gốc.`
    : `Tiếp tục từ file .blend ${pending.fileName} (Blender ${pending.version}) — file chuyển đổi (tên khác tên gốc, không khẳng định cùng nguồn).`;
}

export function blendStepLabel(pending) {
  return pending
    ? `0. Phân tích .blend — ${pending.fileName} (Blender ${pending.version}, ${pending.totalBlocks} block)`
    : '0. Phân tích .blend';
}

// Các dòng báo cáo phân tích .blend (mã ngắn + số liệu; phần giải thích
// dài nằm trong HTML của trang). r là report của analyzeBlend().
export function formatBlendReportLines(r, fileName) {
  if (!r || r.ok !== true) {
    return [
      `File: ${fileName || '—'}`,
      `BLEND: ${r?.code || 'ERROR'} — ${r?.error || ''}`,
      'Không phải file .blend hợp lệ — xuất GLB/FBX từ Blender rồi kéo lại vào trang.',
    ];
  }
  const h = r.header || {};
  const names = r.names || {};
  const lines = [
    `File: ${fileName} (${formatBytes(r.fileSize)})`,
    `Blender: ${h.versionLabel || '?'} (raw ${h.version || '?'}), pointer ${h.pointerSize || '?'} B, ${h.littleEndian === false ? 'big-endian' : 'little-endian'}`,
    `Nén: ${r.compressed ? 'gzip (đã giải nén để đọc)' : 'không nén'}`,
    `Block: ${r.totalBlocks} block`,
    `Object: ${(names.objectNames || []).length} (${listNames(names.objectNames)})`,
    `Mesh: ${(names.meshNames || []).length} (${listNames(names.meshNames)})`,
    `Armature: ${(names.armatureNames || []).length} (${listNames(names.armatureNames)})`,
    `Action: ${(names.actionNames || []).length} (${listNames(names.actionNames)})`,
    'Không đọc được: đỉnh mesh, skin weight, curve animation, modifiers, materials/textures, shape keys',
    'Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước.',
  ];
  for (const w of r.warnings || []) lines.push(`Cảnh báo: ${w}`);
  return lines;
}

// Giải nén gzip .blend có giới hạn thời gian: DecompressionStream trên
// một số môi trường (đã gặp: chrome-headless-shell trên VM) KHÔNG bao giờ
// settle — không resolve cũng không reject — khiến handleBlend kẹt mãi ở
// trạng thái "Đang phân tích .blend…" mà không báo lỗi. Race với timeout
// để bước gzip luôn kết thúc bằng kết quả hoặc lỗi rõ ràng.
export const BLEND_GZIP_TIMEOUT_MS = 15000;
export async function decompressBlendGzipTimed(u8, ms = BLEND_GZIP_TIMEOUT_MS) {
  let timer = null;
  try {
    return await Promise.race([
      decompressBlendGzip(u8),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `Không giải nén được file .blend nén gzip trong trình duyệt này (không phản hồi sau ${Math.round(ms / 1000)} giây) — hãy mở file trong Blender rồi xuất GLB/FBX, kéo file đã xuất vào trang.`,
        )), ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// analyzeBlend() trong handleBlend nhận buffer ĐÃ giải nén nên không tự
// thấy gzip: cờ nén + kích thước file thật phải lấy từ bước giải nén /
// File gốc, nếu không báo cáo gzip sẽ ghi sai "không nén" + số byte sau
// giải nén. Ghi đè 2 trường đó (và thêm cảnh báo gzip như analyzeBlend
// vẫn làm khi nó tự giải nén) rồi trả lại chính report.
export function applyBlendGzipInfo(report, file, gzipInfo) {
  if (!report) return report;
  if (gzipInfo) report.compressed = !!gzipInfo.compressed;
  if (file && Number.isFinite(file.size)) report.fileSize = file.size;
  if (report.compressed && Array.isArray(report.warnings)) {
    const w = 'File was gzip-compressed; header and blocks were read from the decompressed data';
    if (!report.warnings.includes(w)) report.warnings.push(w);
  }
  return report;
}

// Dòng báo cáo khi phân tích .blend lỗi giữa chừng (vd timeout giải nén
// gzip): nêu đúng lỗi thay vì gán "Không phải file .blend hợp lệ".
export function blendErrorReportLines(fileName, err) {
  return [
    `File: ${fileName || '—'}`,
    `BLEND: ERROR — ${err?.message || err || ''}`,
    'Xuất GLB/FBX từ Blender rồi kéo lại vào trang.',
  ];
}

// ---------- (A) bước tự làm riêng: kế hoạch sửa tỉ lệ ----------
// FBX thường lưu độ dài theo cm: nhân vật 1,8 m có bbox cao ~180 đơn vị.
// Quy tắc đo được (giống bboxMetersHint của fbx-viewer-app.js):
//   chiều cao thô trong [50, 300] -> cm, co 0.01 về m.
//   chiều cao thô trong [0.5, 3]  -> đã là m, không co.
//   ngoài 2 khoảng -> không đoán, ghi rõ "không tự co".
export function planScaleFix(heightRaw) {
  if (!Number.isFinite(heightRaw) || heightRaw <= 0) {
    return { action: 'unknown', factor: 1, detail: 'Không đo được chiều cao — không tự co tỉ lệ.' };
  }
  if (heightRaw >= 50 && heightRaw <= 300) {
    return {
      action: 'scale', factor: 0.01,
      detail: `Chiều cao ${heightRaw.toFixed(1)} đơn vị — trong khoảng cm (50–300) nên co ×0.01 về ${(heightRaw / 100).toFixed(2)} m.`,
    };
  }
  if (heightRaw >= 0.5 && heightRaw <= 3) {
    return { action: 'none', factor: 1, detail: `Chiều cao ${heightRaw.toFixed(2)} m — đã đúng đơn vị m, không co.` };
  }
  return { action: 'unknown', factor: 1, detail: `Chiều cao ${heightRaw.toFixed(2)} đơn vị ngoài khoảng đo được — không tự co, giữ nguyên.` };
}

// ---------- (A) bước tự làm riêng: kế hoạch sửa hướng ----------
// up: kết quả detectUpAxis() ({axis:'x'|'y'|'z', headEnd:'min'|'max'}).
// Trả về phép xoay (trục + góc độ) đưa đầu về +Y, hoặc 'none'.
export function planUpAxisFix(up) {
  if (!up || typeof up !== 'object') {
    return { action: 'unknown', axis: null, angleDeg: 0, detail: 'Không đo được trục đứng — không tự xoay.' };
  }
  const key = `${up.axis}-${up.headEnd}`;
  const map = {
    'y-max': { action: 'none', axis: null, angleDeg: 0, detail: 'Đã Y-up, đầu ở +Y — không cần xoay.' },
    'y-min': { action: 'rotate', axis: 'x', angleDeg: 180, detail: 'Đầu ở −Y (lộn ngược) — xoay 180° quanh X.' },
    'z-max': { action: 'rotate', axis: 'x', angleDeg: -90, detail: 'Z-up, đầu ở +Z — xoay −90° quanh X về Y-up.' },
    'z-min': { action: 'rotate', axis: 'x', angleDeg: 90, detail: 'Z-up, đầu ở −Z — xoay +90° quanh X về Y-up.' },
    'x-max': { action: 'rotate', axis: 'z', angleDeg: 90, detail: 'X-up, đầu ở +X — xoay +90° quanh Z về Y-up.' },
    'x-min': { action: 'rotate', axis: 'z', angleDeg: -90, detail: 'X-up, đầu ở −X — xoay −90° quanh Z về Y-up.' },
  };
  return map[key] || { action: 'unknown', axis: null, angleDeg: 0, detail: `Trục đứng ${key} không có phép xoay đã biết — không tự xoay.` };
}

// ---------- clip procedural Idle NỘI BỘ (không import js/packs.js) ----------
// LỖI 1 (2026-12-01, tái hiện đúng chuỗi lỗi): js/packs.js:6 dùng
// `import packsData from '../data/packs.json' with { type: 'json' }` —
// import attribute `with` chỉ có từ Chrome 123 / Firefox 139 / Safari
// 26.2. Trình duyệt cũ hơn (máy PC của user) parse packs.js lỗi ngay:
//   SyntaxError: Unexpected token 'with'
// Bước clip của trang import động packs.js nên pipeline DỪNG ở bước 6/7
// (71%); bước rig cũng import packs.js gián tiếp qua js/auto-rig.js nhưng
// bước đó đã catch lỗi rồi fallback rig nên chỉ bước clip là chết hẳn.
// Sửa tận gốc phía trang này: clip Idle procedural được sinh NGAY TẠI ĐÂY
// từ đúng spec KIND_TRACKS.idle của packs.js (spine x 2.5°, armL/armR z
// 3° lệch pha 0.5, hips y 0.005 m; 2 s, 24 fps, vòng liền mạch last=first)
// — không còn phụ thuộc import attribute, chạy được trên mọi trình duyệt
// hỗ trợ ES module. js/packs.js giữ nguyên cho các trang khác (quyết định
// đổi `with` -> `assert` toàn repo thuộc về coordinator).
export const LOCAL_IDLE_TRACK_SPECS = [
  { bone: 'spine', axis: 'x', amp: 2.5, cycles: 1, phase: 0 },
  { bone: 'armL', axis: 'z', amp: 3, cycles: 1, phase: 0 },
  { bone: 'armR', axis: 'z', amp: 3, cycles: 1, phase: 0.5 },
  { bone: 'hips', axis: 'y', amp: 0.005, cycles: 1, phase: 0, unit: 'm' },
];

export function buildLocalProceduralIdle() {
  const duration = 2, fps = 24;
  const frames = Math.max(2, Math.round(duration * fps));
  const tracks = LOCAL_IDLE_TRACK_SPECS.map((t) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const u = f / frames; // 0..1, u=1 là mối nối (= u=0)
      const ang = 2 * Math.PI * t.cycles * u + t.phase * 2 * Math.PI;
      times.push(u * duration);
      values.push(Math.sin(ang) * t.amp);
    }
    values[values.length - 1] = values[0]; // vòng liền mạch tuyệt đối
    return { bone: t.bone, axis: t.axis, unit: t.unit || 'deg', times, values };
  });
  return {
    id: 'fbx-autogen-idle', name: 'Idle (procedural)', duration, kind: 'idle',
    form: 'human', fps, frames, procedural: true, tracks,
  };
}

// Sai số mối nối của clip procedural: max |last - first| (phải = 0).
export function localProceduralSeamError(procClip) {
  if (!procClip || !Array.isArray(procClip.tracks) || !procClip.tracks.length) return NaN;
  return Math.max(...procClip.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
}

// ---------- texture hỏng (LỖI 2) — vị ngữ pure, mirror GLTFExporter r160 ----------
// GLTFExporter.processImage(image, ...) chỉ throw khi image === null
// (dòng `if (image !== null) ... else throw 'No valid image data found'`).
// Nhưng image undefined / ảnh 0x0 / ảnh chưa tải xong cũng không xuất được
// (canvas.width = NaN / drawImage lỗi) nên đều tính là hỏng ở đây.
// image: {width, height, complete?, naturalWidth?, data?} (đủ cho cả
// HTMLImageElement, ImageBitmap, canvas, DataTexture).
export function isBrokenTextureImage(image) {
  if (image === null || image === undefined) return { broken: true, reason: 'image null/undefined (không có dữ liệu ảnh)' };
  if (typeof image.width !== 'number' || typeof image.height !== 'number') {
    return { broken: true, reason: 'image không có width/height số' };
  }
  if (!(image.width > 0) || !(image.height > 0)) {
    return { broken: true, reason: `image ${image.width}x${image.height} (chưa tải / rỗng)` };
  }
  if (image.complete === false) return { broken: true, reason: 'image chưa tải xong (complete=false)' };
  if (typeof image.naturalWidth === 'number' && image.naturalWidth === 0) {
    return { broken: true, reason: 'image naturalWidth=0 (tải lỗi, vd 404)' };
  }
  if ('data' in image && (image.data === null || image.data === undefined)) {
    return { broken: true, reason: 'DataTexture không có data' };
  }
  return { broken: false, reason: '' };
}

export const EXPORT_TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'specularMap'];

// Liệt kê các khe texture hỏng của 1 material dạng plain
// ({map:{image}, normalMap:{image}, ...}) — không cần THREE.
export function brokenTextureSlots(material) {
  const out = [];
  if (!material || typeof material !== 'object') return out;
  for (const slot of EXPORT_TEXTURE_SLOTS) {
    const tex = material[slot];
    if (tex === undefined || tex === null) continue;
    const r = isBrokenTextureImage(tex.image);
    if (r.broken) out.push({ slot, reason: r.reason });
  }
  return out;
}

// ---------- dạng cơ thể từ HÌNH HỌC (không cần tên xương) ----------
// bbox: {min:[x,y,z], max:[x,y,z]} (Y-up, đơn vị m sau bước tỉ lệ — tỉ lệ
// không đổi nên đo trên bbox thô cũng đúng). positions: triples mẫu.
// Trả 'quadruped' khi thân dài hơn cao rõ rệt (detectQuadruped), còn lại
// 'unknown' để detectForm của engine tự quyết theo tên xương (không đoán
// 'human' từ hình học — trang chỉ phân biệt được thú 4 chân với còn lại).
export function detectBodyFormFromGeometry(bbox, positions = null) {
  if (!bbox || !Array.isArray(bbox.min) || !Array.isArray(bbox.max)) return 'unknown';
  try {
    // rig-quadruped.js: detectQuadruped(bbox, positions) — bbox TRỰC TIẾP
    // {min, max} (khác detectQuadruped(mesh) của js/quadruped-rig.js).
    const det = detectQuadruped({ min: bbox.min, max: bbox.max }, positions || null);
    return det && det.isQuadruped ? 'quadruped' : 'unknown';
  } catch (e) {
    return 'unknown';
  }
}

// ---------- map người theo CÂY XƯƠNG, thử lại khi gốc không phải chậu ----------
// HẠN CHẾ ĐÃ BIẾT của autoMapByTopology (js/mapping.js — file CẤM, không
// sửa): nó chỉ tìm chân ở các con TRỰC TIẾP của root bone. Rig có 1 xương
// Root nằm trên chậu (Standard64: Root -> Pelvis; UniRig nv2: bone_0 ->
// bone_1 mới là chậu, chân gắn vào bone_1) thì chân không được tìm thấy
// (Standard64 đổi tên bone_N: 11/23; nv2 UniRig thật: 15/23 — đều < 80%).
// Sửa phía gọi (không đụng mapping.js): thử lại với từng con trực tiếp
// của root làm gốc mới (bỏ xương Root cũ), lấy kết quả map được nhiều nhất.
// Pure, Node-testable; chỉ chạy khi map thẳng < 80%.
export function topologyHumanBest(bones) {
  let best = autoMapByTopology(bones);
  if (!best || best.coverage >= 0.8) return best;
  if (!bones || !bones.length) return best;
  const byName = new Map(bones.map((b) => [b.name, b]));
  const roots = bones.filter((b) => !b.parent || !byName.has(b.parent));
  for (const r of roots) {
    const kids = bones.filter((b) => b.parent === r.name);
    for (const k of kids) {
      const re = bones
        .filter((b) => b.name !== r.name)
        .map((b) => (b.name === k.name ? { ...b, parent: null } : b));
      let m = null;
      try { m = autoMapByTopology(re); } catch (e) { m = null; }
      if (m && m.mapped > best.mapped) {
        best = m;
        if (best.coverage >= 0.8) return best;
      }
    }
  }
  return best;
}

// Rebind CHỈ hợp lệ cho rig do trang tự tạo — mirror rigbiendangRebind
// ở js/app.js (chỉ state.generatedRig && state.autoRigBound). Rig nhập
// sẵn (UniRig/Mixamo) đã có da thật: bind lại bằng 2 xương gần nhất
// (skinWeights) chỉ làm xấu da thật, lại tốn ~10,6 s / 150k verts mỗi vòng
// (đo Node: 150.000 verts × 26 đoạn = 10 573 ms — dưới tải VM x5–10).
// Trước sửa này, soidown kẹt ở bước autofix > 432 s vì engine gọi rebind
// 3 vòng trên da nhập sẵn. Pure, Node-testable; trả lý do từ chối hoặc
// null khi được bind lại.
export function rebindRefusalReason({ rigGenerated, skinnedMeshes, boneCount }) {
  if (!boneCount) return 'Không có xương — chưa bind được skin weights.';
  if (!skinnedMeshes) return 'Không có skinned mesh — chưa có da để bind lại (mesh-only phải rig trước, file rig sẵn không có skinned mesh thì không bind được).';
  if (!rigGenerated) return 'Rig nhập sẵn — chỉ bind lại được rig do trang tự tạo (như nút Rigbiendang ở animation.html); da nhập sẵn được giữ nguyên, không bind lại bằng 2 xương gần nhất.';
  return null;
}

// Xương để đo chuyển động clip: tay phải -> chân trái -> (thú 4 chân)
// cổ tay trước / bàn chân sau -> tay trái / chân phải -> xương đầu tiên.
// Trước sửa này, soidown (map thú, không có handR/footL) rơi về bones[0]
// là gốc tĩnh nên clip nào cũng báo 0.0 mm dù clip có chuyển động.
// Pure, Node-testable.
export function pickClipProbeBone(map, firstBoneName) {
  if (map) {
    for (const role of ['handR', 'footL', 'wristFL', 'pawHL', 'wristFR', 'pawHR', 'handL', 'footR']) {
      if (map[role]) return map[role];
    }
  }
  return firstBoneName || null;
}

// ---------- mapping xương: tên trước, topology khi tên không đủ ----------
// bones: [{name, parent: string|null, position: [x,y,z]}] (Y-up, cùng hệ
// tọa độ). form: 'human' | 'quadruped' | 'unknown' | ... (normalizeForm
// của engine quyết; ở đây chỉ rẽ nhánh quadruped / còn lại).
//   - Không xương -> null (chưa đo được, KHÔNG báo 0% — 0% chỉ đúng khi
//     đã có xương mà không map được cái nào).
//   - Tên trước: quadruped -> autoMapQuadruped (bảng thú 25 vai trò),
//     còn lại -> autoMapWithFallbacks (bảng người 23 vai trò + shared).
//     (autoMap* đã chuẩn hóa tên: bỏ khoảng trắng/chấm/gạch dưới/gạch nối,
//     không phân biệt hoa thường; alias lệch ForeArm<->LowerArm,
//     Thigh<->UpperLeg, Calf<->LowerLeg đã có trong js/mapping.js.)
//   - Tên < 80% -> topology: quadruped -> mapQuadrupedByTopology (mới,
//     dưới đây), còn lại -> autoMapByTopology (cây xương người, cho rig
//     tên chung bone_0..bone_N như UniRig).
//   - Lấy kết quả map được nhiều vai trò nhất; hòa thì ưu tiên theo tên.
export function computeMappingForBones(bones, form = 'unknown', bbox = null) {
  if (!bones || !bones.length) return null;
  const names = bones.map((b) => b.name);
  const byName = form === 'quadruped'
    ? autoMapQuadruped(names)
    : autoMapWithFallbacks(names);
  const named = { ...byName, method: 'name' };
  if (named.coverage >= 0.8) return named;
  let topo = null;
  try {
    topo = form === 'quadruped'
      ? mapQuadrupedByTopology(bones, bbox)
      : topologyHumanBest(bones);
  } catch (e) {
    topo = null;
  }
  if (!topo || typeof topo.mapped !== 'number') return named;
  if (topo.mapped > named.mapped) return { ...topo, method: topo.method || 'topology' };
  return named;
}

// ---------- map thú 4 chân theo CÂY XƯƠNG (tên chung bone_0..bone_N) ----------
// UniRig đặt tên xương bone_0..bone_N nên map theo tên là không thể (0/25).
// Map theo cấu trúc đo được trên cây xương thật (đã đo trên soidown
// 26 xương, xem test/test-fbx-retest-builder1.js):
//   gốc (pelvis) = root có cây con lớn nhất;
//   cột sống = đi từ gốc, mỗi bước chọn con TRUNG TÂM (|lệch ngang| nhỏ)
//     CAO NHẤT — tai (lệch ngang lớn) và chân (đi xuống) bị loại, hàm/mõm
//     (thấp hơn sọ) cũng bị loại; chuỗi: pelvis -> spine01 -> spine02 ->
//     chest -> neck -> head;
//   đuôi = chuỗi đi NGƯỢC hướng trước, bắt đầu ở gốc/cột sống, lệch ngang ~0;
//   chân = chuỗi đi XUỐNG (tới gần đất) bắt đầu ở xương lệch ngang rõ:
//     trước/sau theo vị trí dọc thân, trái/phải theo left = up x forward
//     (cùng quy ước retarget v8, tránh hoán đổi trái/phải).
// Trả về như autoMapQuadruped + {method:'topology-quad'}.
// QUAD_ROLES (js/mapping.js): 25 vai trò — pelvis, spine01, spine02,
// chest, neck, head, tail01/02/03, shoulder/elbow/wrist/paw FL/FR,
// hip/knee/ankle/paw HL/HR.
export function mapQuadrupedByTopology(bones, bbox = null) {
  const roles = QUAD_ROLES.map((r) => r.id);
  const empty = (reason) => ({
    map: Object.fromEntries(roles.map((r) => [r, null])),
    mapped: 0, total: roles.length, coverage: 0, shared: {}, method: 'topology-quad',
    warnings: [{ role: 'pelvis', level: 'High', text: reason }], ready: false,
    summary: `0/${roles.length} roles mapped (topology-quad: ${reason})`,
  });
  if (!bones || !bones.length) return empty('no bones');
  const byName = new Map(bones.map((b) => [b.name, b]));
  const children = new Map();
  for (const b of bones) {
    if (b.parent && byName.has(b.parent)) {
      if (!children.has(b.parent)) children.set(b.parent, []);
      children.get(b.parent).push(b.name);
    }
  }
  const roots = bones.filter((b) => !b.parent || !byName.has(b.parent));
  if (!roots.length) return empty('no root bone');
  const subSize = (n, seen = new Set()) => {
    if (seen.has(n)) return 0; seen.add(n);
    return 1 + (children.get(n) || []).reduce((a, c) => a + subSize(c, seen), 0);
  };
  const root = roots.map((r) => r.name).sort((a, b) => subSize(b) - subSize(a))[0];
  const rootPos = byName.get(root).position;
  // Bbox từ xương (fallback khi caller không đưa bbox): dùng để tính
  // chiều cao / mặt đất / độ lệch ngang cho phép.
  let min = [...rootPos], max = [...rootPos];
  for (const b of bones) {
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.position[i]); max[i] = Math.max(max[i], b.position[i]); }
  }
  if (bbox && Array.isArray(bbox.min) && Array.isArray(bbox.max)) {
    min = bbox.min; max = bbox.max;
  }
  const height = Math.max(max[1] - min[1], 1e-6);
  const groundY = min[1];
  const extX = Math.max(max[0] - min[0], 1e-6);
  const extZ = Math.max(max[2] - min[2], 1e-6);
  // Hướng trước: trục ngang dài nhất; đầu = đầu có nhiều đỉnh cao hơn
  // (đầu/cổ nhô cao hơn đuôi). Tính trên vị trí XƯƠNG (đủ cho rig thật;
  // mesh positions chính xác hơn nhưng hàm này chỉ nhận xương).
  const longAxis = extZ >= extX ? 2 : 0; // 2 = z, 0 = x
  const latAxis = longAxis === 2 ? 0 : 2;
  const mid = (min[longAxis] + max[longAxis]) / 2;
  const yMid = min[1] + 0.6 * height;
  let plusHi = 0, minusHi = 0;
  for (const b of bones) {
    if (b.position[1] < yMid) continue;
    if (b.position[longAxis] > mid) plusHi++;
    else if (b.position[longAxis] < mid) minusHi++;
  }
  const fwdSign = plusHi >= minusHi ? 1 : -1;
  const fwd = [0, 0, 0]; fwd[longAxis] = fwdSign;
  const latExtent = Math.max(max[latAxis] - min[latAxis], 1e-6);
  const fwdOf = (p) => (p[longAxis] - rootPos[longAxis]) * fwdSign;
  const latOf = (p) => p[latAxis] - rootPos[latAxis];
  // left = up x forward (quy ước retarget v8).
  const leftVec = [0, 0, 0];
  if (longAxis === 2) leftVec[0] = fwdSign; // fwd=+z -> left=+x; fwd=-z -> left=-x
  else leftVec[2] = -fwdSign; // fwd=+x -> left=-z; fwd=-x -> left=+z
  const sideOf = (pos) => {
    const dLat = pos[latAxis] - rootPos[latAxis];
    return (dLat * leftVec[latAxis]) >= 0 ? 'L' : 'R';
  };
  // Chuỗi cột sống: từ gốc, mỗi bước chọn con trung tâm cao nhất.
  const centralLimit = 0.15 * latExtent;
  const chain = [root];
  const seen = new Set([root]);
  let cur = root;
  for (let i = 0; i < 32; i++) {
    const kids = (children.get(cur) || []).filter((k) => !seen.has(k)
      && Math.abs(latOf(byName.get(k).position)) <= centralLimit);
    if (!kids.length) break;
    kids.sort((a, b) => byName.get(b).position[1] - byName.get(a).position[1]);
    cur = kids[0];
    chain.push(cur);
    seen.add(cur);
  }
  if (chain.length < 3) return empty(`spine chain too short (${chain.length})`);
  const head = chain[chain.length - 1];
  const neck = chain[chain.length - 2];
  const chest = chain.length >= 4 ? chain[chain.length - 3] : null;
  const spine02 = chain.length >= 5 ? chain[chain.length - 4] : null;
  const spine01 = chain[1];
  // Chuỗi đi xuống tối đa (đi theo con duy nhất) từ 1 xương bắt đầu.
  const walkDown = (start, maxLen = 6) => {
    const out = [start];
    let c = start;
    const s2 = new Set([start]);
    for (let i = 0; i < maxLen; i++) {
      const kids = (children.get(c) || []).filter((k) => !s2.has(k));
      if (kids.length !== 1) break;
      c = kids[0];
      out.push(c);
      s2.add(c);
    }
    return out;
  };
  // Chân: mọi chuỗi bắt đầu ở xương lệch ngang rõ, đi xuống tới gần đất
  // (đầu cuối < ground + 25% chiều cao), dài >= 3. Đuôi bị loại ở đây vì
  // bắt đầu ở xương trung tâm (|lệch ngang| ~ 0).
  const legStarts = bones.filter((b) => !seen.has(b.name)
    && Math.abs(latOf(b.position)) > 0.1 * latExtent);
  const legChains = [];
  for (const s of legStarts) {
    // Chỉ lấy chuỗi bắt đầu ở "gốc chân": cha của nó nằm trên cột sống
    // (hoặc là gốc pelvis) — tránh lấy đoạn giữa chân làm chân mới.
    const parentOnSpine = chain.includes(s.parent) || s.parent === root;
    if (!parentOnSpine) continue;
    const ch = walkDown(s.name);
    if (ch.length < 3) continue;
    const endY = byName.get(ch[ch.length - 1]).position[1];
    if (endY > groundY + 0.25 * height) continue;
    legChains.push(ch);
  }
  // Đuôi: chuỗi bắt đầu ở gốc/cột sống, đi ngược hướng trước, lệch ngang ~0.
  let tailChain = null;
  for (const n of [root, ...chain]) {
    for (const k of (children.get(n) || [])) {
      if (seen.has(k)) continue;
      if (Math.abs(latOf(byName.get(k).position)) > 0.1 * latExtent) continue;
      if (fwdOf(byName.get(k).position) >= 0) continue;
      const ch = walkDown(k);
      if (ch.length >= 2) { tailChain = ch; break; }
    }
    if (tailChain) break;
  }
  const map = Object.fromEntries(roles.map((r) => [r, null]));
  map.pelvis = root;
  map.spine01 = spine01;
  if (spine02) map.spine02 = spine02;
  if (chest) map.chest = chest;
  map.neck = neck;
  map.head = head;
  if (tailChain) {
    map.tail01 = tailChain[0] || null;
    map.tail02 = tailChain[1] || null;
    map.tail03 = tailChain[2] || null;
  }
  const centerFwd = (min[longAxis] + max[longAxis]) / 2;
  for (const lc of legChains) {
    const startPos = byName.get(lc[0]).position;
    const side = sideOf(startPos);
    const isFront = ((startPos[longAxis] - centerFwd) * fwdSign) > 0;
    if (isFront) {
      map[`shoulderF${side}`] = lc[0] || null;
      map[`elbowF${side}`] = lc[1] || null;
      map[`wristF${side}`] = lc[2] || null;
      map[`pawF${side}`] = lc.length >= 4 ? lc[3] : null;
    } else {
      map[`hipH${side}`] = lc[0] || null;
      map[`kneeH${side}`] = lc[1] || null;
      map[`ankleH${side}`] = lc[2] || null;
      map[`pawH${side}`] = lc.length >= 4 ? lc[3] : null;
    }
  }
  const mapped = roles.filter((r) => map[r]).length;
  const coverage = mapped / roles.length;
  const warnings = roles.filter((r) => !map[r])
    .map((r) => ({ role: r, level: 'Medium', text: `${r} missing — no bone found by topology.` }));
  return {
    map, mapped, total: roles.length, coverage, shared: {}, method: 'topology-quad',
    warnings, ready: coverage >= 0.8,
    summary: `${mapped}/${roles.length} roles mapped (${Math.round(coverage * 100)}%, topology-quad)`,
  };
}

// ---------- phân tích (pure, nhận object thống kê thuần) ----------
// a: {fileName, fileSize, fbxVersion, boneCount, skinnedMeshes, meshCount,
//     vertCount, triCount, clipNames, textureCount, heightRaw, heightM,
//     upAxis, proportions, deformed, maxDeg, joints}
export function summarizeAnalysis(a) {
  const lines = [];
  lines.push(`File: ${a.fileName || '—'} (${formatBytes(a.fileSize)}${a.fbxVersion ? `, FBX ${a.fbxVersion}` : ''})`);
  lines.push(`Rig: ${a.boneCount > 0 ? `${a.boneCount} xương${a.skinnedMeshes > 0 ? `, ${a.skinnedMeshes} skinned mesh` : ', CHƯA bind da (mesh-only)'}` : 'không có xương (mesh-only)'}`);
  lines.push(`Mesh: ${a.meshCount} mesh, ${a.vertCount.toLocaleString('en-US')} verts, ${a.triCount.toLocaleString('en-US')} tris`);
  lines.push(`Clip: ${a.clipNames && a.clipNames.length ? `${a.clipNames.length} clip (${a.clipNames.join(', ')})` : 'không có clip — sẽ gắn 1 clip procedural để kiểm chuyển động'}`);
  lines.push(`Texture nhúng: ${a.textureCount > 0 ? `${a.textureCount} texture` : 'không có texture nhúng'}${a.brokenTextureCount > 0 ? ` + ${a.brokenTextureCount} khe texture hỏng (không có dữ liệu ảnh — FBXLoader không đọc được, sẽ bỏ khi xuất GLB)` : ''}`);
  lines.push(`Chiều cao: ${a.heightRaw != null ? `${a.heightRaw.toFixed(1)} đơn vị` : '—'}${a.heightM != null ? ` (≈ ${a.heightM.toFixed(2)} m)` : ''}`);
  lines.push(`Hướng: ${a.upAxis ? `trục đứng ${String(a.upAxis.axis).toUpperCase()}, đầu ở ${a.upAxis.headEnd === 'max' ? 'cao' : 'thấp'} (độ tin cậy ${a.upAxis.confidence || '?'})` : 'không đo được'}`);
  if (a.deformed) {
    lines.push(`Biến dạng: CÓ — khớp lệch lớn nhất ${a.maxDeg}° (ngưỡng ${DEFORM_DEG}°): ${(a.joints || []).map((j) => `${j.name} ${j.deg}°`).join(', ')}`);
  } else {
    lines.push(`Biến dạng: không (khớp lệch lớn nhất ${a.maxDeg ?? 0}° ≤ ngưỡng ${DEFORM_DEG}°)`);
  }
  return lines;
}

// ---------- danh sách bước pipeline (pure) ----------
export const PIPELINE_STEP_IDS = ['analyze', 'scale-up', 'autofix', 'rig', 'mapping', 'clip', 'export'];

export function buildPipelineSteps(a, opts = {}) {
  const scale = planScaleFix(a.heightRaw);
  const up = planUpAxisFix(a.upAxis);
  const steps = [
    { id: 'analyze', label: 'Phân tích FBX: rig / clip / texture / tỉ lệ / hướng / biến dạng' },
    {
      id: 'scale-up',
      label: (scale.action === 'scale' || up.action === 'rotate')
        ? `Sửa tỉ lệ + hướng (riêng cho FBX): ${[scale.action === 'scale' ? 'co cm→m' : '', up.action === 'rotate' ? `xoay ${up.angleDeg}° quanh ${String(up.axis).toUpperCase()}` : ''].filter(Boolean).join(', ')}`
        : 'Sửa tỉ lệ + hướng: không cần (đã đúng m và Y-up)',
    },
    { id: 'autofix', label: a.deformed ? 'Tự sửa biến dạng theo nguyên nhân đo được (Auto AI engine)' : 'Tự sửa biến dạng: không biến dạng — chỉ đo lại các cổng kiểm' },
    { id: 'rig', label: a.hasRig ? 'Giữ rig sẵn có (không tạo rig mới)' : 'Tự rig mesh-only (luồng rig có sẵn)' },
    { id: 'mapping', label: 'Mapping xương → vai trò (autoMapWithFallbacks)' },
    { id: 'clip', label: a.hasClips ? 'Phát thử clip của file + đo chuyển động thật' : 'Gắn 1 clip procedural (Idle) + phát thử, đo chuyển động thật' },
    { id: 'export', label: 'Xuất GLB (GLTFExporter) + báo cáo cuối' },
  ];
  // Bước 0 chỉ hiện khi đầu vào là .blend (đã phân tích trước, file đang
  // chạy là GLB/FBX chuyển đổi từ file .blend đó).
  if (opts && opts.blend) steps.unshift({ id: 'blend', label: blendStepLabel(opts.blend) });
  return steps;
}

// Đo biến dạng từ 2 tư thế (thin wrapper quanh detectDeformation).
export function analyzePoseDeformation(current, rest, meshMm = null) {
  return detectDeformation({ current, rest, meshMm });
}

// Chẩn đoán cho engine Auto AI từ kết quả đo + cổng kiểm.
export function buildAutoFixDiagnosis(detection, gates) {
  return {
    deformed: detection ? detection.deformed : false,
    joints: detection ? detection.joints : [],
    meshMm: detection ? detection.meshMm : null,
    gates: gates || null,
  };
}

// Vai trò mapping cho track procedural (khóa generic của packs.js ->
// role id của mapping.js). Xem GENERIC_ROLE_KEYS trong rigbiendang.js.
export const TRACK_ROLE = {
  spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
  legL: 'thighL', legR: 'thighR', hips: 'hips', head: 'head',
};

export function formatReportLine(k, v) {
  return `${k}: ${v}`;
}

// ===========================================================================
// PHẦN TRÌNH DUYỆT (chỉ chạy khi có document; three.js dynamic import).
// ===========================================================================
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  let THREE = null, OrbitControls = null, FBXLoader = null, GLTFLoader = null, GLTFExporter = null;

  async function ensureThree() {
    if (THREE) return;
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
    ({ FBXLoader } = await import('three/addons/loaders/FBXLoader.js'));
    ({ GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'));
    ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  }

  const S = {
    file: null, fileSize: 0, fileName: '',
    object: null, root: null, exportRoot: null,
    bones: [], boneNames: [], restPose: null,
    analysis: null, mapping: null, autoFixRes: null,
    mixer: null, clipTravelM: null, clipName: null, proceduralClip: null,
    exportClips: [], glbSize: null, glbUrl: null,
    scaleApplied: null, upFixApplied: null, rigPath: null,
    pendingBlend: null, blendStep: null, blendContinueNote: null, sourceKind: null,
    renderer: null, scene: null, camera: null, controls: null,
    bar: null, barSignal: null, running: false,
  };

  function logLines(el, lines) {
    if (!el) return;
    el.textContent = lines.join('\n');
  }
  function setStatus(t, ok) {
    const el = $('char-status');
    if (el) { el.textContent = t; el.className = 'status ' + (ok === true ? 'ok' : ok === false ? 'bad' : ''); }
  }
  function setStepState(id, state) {
    const el = document.querySelector(`#steps-list [data-step="${id}"]`);
    if (el) el.dataset.state = state;
  }

  // ---------- viewer ----------
  async function initViewer() {
    await ensureThree();
    const vp = $('viewport');
    S.renderer = new THREE.WebGLRenderer({ antialias: true });
    S.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    S.renderer.setSize(vp.clientWidth, vp.clientHeight);
    vp.appendChild(S.renderer.domElement);
    S.scene = new THREE.Scene();
    S.scene.background = new THREE.Color(0x101218);
    S.camera = new THREE.PerspectiveCamera(50, vp.clientWidth / vp.clientHeight, 0.01, 1000);
    S.camera.position.set(2.5, 1.8, 3.5);
    S.controls = new OrbitControls(S.camera, S.renderer.domElement);
    S.controls.target.set(0, 0.9, 0);
    const grid = new THREE.GridHelper(10, 20, 0x4f8cff, 0x333845);
    S.scene.add(grid);
    S.scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 1.5);
    dir.position.set(3, 5, 2);
    S.scene.add(dir);
    S.root = new THREE.Group();
    S.scene.add(S.root);
    S.exportRoot = S.root;
    const clock = new THREE.Clock();
    const loop = () => {
      requestAnimationFrame(loop);
      const dt = clock.getDelta();
      if (S.mixer) S.mixer.update(dt);
      S.controls.update();
      S.renderer.render(S.scene, S.camera);
    };
    loop();
    window.addEventListener('resize', () => {
      S.camera.aspect = vp.clientWidth / vp.clientHeight;
      S.camera.updateProjectionMatrix();
      S.renderer.setSize(vp.clientWidth, vp.clientHeight);
    });
  }

  function fitCamera() {
    if (!S.object) return;
    const box = new THREE.Box3().setFromObject(S.object);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const d = computeFitDistance(maxDim, 50, 1.25);
    S.camera.position.set(center.x + d * 0.7, center.y + d * 0.4, center.z + d * 0.9);
    S.controls.target.copy(center);
    S.controls.update();
  }

  // ---------- thu thập dữ liệu ----------
  function collectBones() {
    S.bones = [];
    if (!S.object) return;
    S.object.traverse((o) => { if (o.isBone) S.bones.push(o); });
    S.boneNames = S.bones.map((b) => b.name);
  }
  function snapshotRestPose() {
    S.restPose = {};
    for (const b of S.bones) S.restPose[b.name] = [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];
  }
  function getPose() {
    const p = {};
    for (const b of S.bones) p[b.name] = [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];
    return p;
  }
  function getRestPose() { return S.restPose ? { ...S.restPose } : {}; }
  function resetPose() {
    stopClip();
    if (!S.restPose) return;
    for (const b of S.bones) {
      const q = S.restPose[b.name];
      if (q) b.quaternion.set(q[0], q[1], q[2], q[3]);
    }
    S.object.updateMatrixWorld(true);
  }
  function setJointPose(name, value) {
    const b = S.bones.find((x) => x.name === name);
    if (!b) return;
    if (Array.isArray(value) && value.length === 4) b.quaternion.set(value[0], value[1], value[2], value[3]);
    else if (Array.isArray(value) && value.length === 3) b.rotation.set(value[0] * Math.PI / 180, value[1] * Math.PI / 180, value[2] * Math.PI / 180);
    else if (value && typeof value === 'object' && 'x' in value) b.rotation.set(value.x, value.y, value.z);
  }
  function stopClip() {
    if (S.mixer) { S.mixer.stopAllAction(); S.mixer = null; }
  }

  // Vị trí world của các mesh, dạng triples [[x,y,z],...], tối đa cap đỉnh.
  function samplePositionsTriples(cap = 4000) {
    const out = [];
    if (!S.object) return out;
    S.object.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const meshes = [];
    S.object.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) meshes.push(o); });
    const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
    const stride = Math.max(1, Math.floor(total / cap));
    let i = 0;
    for (const m of meshes) {
      const pos = m.geometry.attributes.position;
      for (let vi = 0; vi < pos.count; vi++) {
        if ((i++ % stride) !== 0) continue;
        v.fromBufferAttribute(pos, vi).applyMatrix4(m.matrixWorld);
        out.push([v.x, v.y, v.z]);
      }
    }
    return out;
  }

  function collectTestRigInput() {
    // Mesh lớn nhất (positions + indices tương ứng) + xương + skin thật.
    let best = null, bestCount = 0;
    S.object.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) {
        const c = o.geometry.attributes.position.count;
        if (c > bestCount) { bestCount = c; best = o; }
      }
    });
    if (!best) return null;
    best.updateWorldMatrix(true, false);
    const pos = best.geometry.attributes.position;
    const flat = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(best.matrixWorld);
      flat[i * 3] = v.x; flat[i * 3 + 1] = v.y; flat[i * 3 + 2] = v.z;
    }
    // Chuẩn hoá về Y-up (m) nếu file gốc chưa Y-up — đo Test Rig dùng trục Y.
    const triples = [];
    for (let i = 0; i < pos.count; i++) triples.push([flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]]);
    const up = detectUpAxis(triples);
    let canonFlat = flat, canonTriples = triples;
    if (up.axis !== 'y' || up.headEnd !== 'max') {
      const c = canonicalizePositions(triples, up);
      canonTriples = c.positions;
      canonFlat = new Float32Array(pos.count * 3);
      canonTriples.forEach((p, i) => { canonFlat[i * 3] = p[0]; canonFlat[i * 3 + 1] = p[1]; canonFlat[i * 3 + 2] = p[2]; });
    }
    const skel = best.isSkinnedMesh ? best.skeleton : null;
    const jointNames = skel ? skel.bones.map((b) => b.name) : S.boneNames;
    const jointPositions = {};
    const boneList = skel ? skel.bones : S.bones;
    const w = new THREE.Vector3();
    const boneTriples = [];
    for (const b of boneList) {
      b.getWorldPosition(w);
      boneTriples.push([w.x, w.y, w.z]);
    }
    let canonBones = boneTriples;
    if (up.axis !== 'y' || up.headEnd !== 'max') canonBones = canonicalizePositions(boneTriples, up).positions;
    boneList.forEach((b, i) => { jointPositions[b.name] = canonBones[i]; });
    const input = {
      positions: canonFlat,
      indices: best.geometry.index ? Array.from(best.geometry.index.array) : null,
      jointPositions, jointNames,
      // Mapping theo dạng (tên -> topology); null khi chưa có xương.
      // testrig-measure đọc mapping[role] TRỰC TIẾP (plain role->bone),
      // còn computeMappingForBones trả {map, mapped, total, ...} nên phải
      // truyền .map — truyền cả object bọc làm mọi pose báo sai "missing
      // bone for role ..." dù map đã có xương (lỗi này thấy ở soidown
      // sau sửa: mapping 92% PASS nhưng pose vẫn "missing bone").
      mapping: (S.mapping || computeMappingForBones(
        boneList.map((b, i) => ({
          name: b.name,
          parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
          position: canonBones[i],
        })),
        currentForm(),
        null,
      ))?.map || null,
      height: S.analysis?.heightM || 1.8,
    };
    if (best.isSkinnedMesh && best.geometry.attributes.skinIndex && best.geometry.attributes.skinWeight) {
      input.skinJoints = Array.from(best.geometry.attributes.skinIndex.array);
      input.skinWeights = Array.from(best.geometry.attributes.skinWeight.array);
    } else {
      // Không có skin thật: đoạn xương cha->con để đo nearest-bone.
      input.segments = boneList.map((b) => {
        const p = b.parent && b.parent.isBone ? jointPositions[b.parent.name] : null;
        const me = jointPositions[b.name];
        return { a: p || me, b: me, joint: b.name };
      });
    }
    return input;
  }

  // Dạng cơ thể hiện tại: thú 4 chân đo từ hình học (bbox + verts), còn
  // lại để detectForm của engine tự quyết theo tên xương ('unknown' ở đây
  // nghĩa là "không phải thú 4 chân đo được", không phải "không biết gì").
  function currentForm() {
    if (!S.object) return 'unknown';
    const box = new THREE.Box3().setFromObject(S.object);
    if (box.isEmpty()) return 'unknown';
    const triples = samplePositionsTriples(2000);
    return detectBodyFormFromGeometry(
      { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
      triples,
    );
  }

  // Xương dạng plain [{name, parent, position}] (world, Y-up, đơn vị m sau
  // bước tỉ lệ) cho các hàm map topology (pure, không cần THREE).
  function boneData(bones = null) {
    const list = bones || S.bones;
    if (!list || !list.length) return [];
    S.object.updateMatrixWorld(true);
    const w = new THREE.Vector3();
    return list.map((b) => {
      b.getWorldPosition(w);
      return {
        name: b.name,
        parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
        position: [w.x, w.y, w.z],
      };
    });
  }

  // Bbox hiện tại của model (world) dạng plain cho mapQuadrupedByTopology.
  function objectBBox() {
    if (!S.object) return null;
    const box = new THREE.Box3().setFromObject(S.object);
    if (box.isEmpty()) return null;
    return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
  }

  // Mapping xương -> vai trò theo dạng: tên trước, topology khi tên < 80%.
  // Trả null khi chưa có xương (chưa đo được — KHÔNG báo 0%).
  function computeMapping(form = null) {
    const bones = boneData();
    if (!bones.length) return null;
    return computeMappingForBones(bones, form || currentForm(), objectBBox());
  }

  // Bỏ các khe texture hỏng (image null/rỗng/chưa tải) khỏi mọi material
  // trước khi GLTFExporter chạy — LỖI 2: FBX soidown có map + normalMap
  // với image=null (FBXLoader không đọc được ảnh ".fbm") nên exporter
  // throw 'No valid image data found'. Texture còn tốt được giữ nguyên.
  // Trả danh sách đã bỏ (để ghi vào báo cáo); KHÔNG đụng tới S.object
  // ngoài việc gán slot = null (material gốc trên trang vẫn giữ màu).
  function sanitizeTexturesForExport(root) {
    const dropped = [];
    if (!root) return dropped;
    root.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const { slot, reason } of brokenTextureSlots(m)) {
          m[slot] = null;
          dropped.push({ mesh: o.name || '?', material: m.name || '?', slot, reason });
        }
      }
    });
    return dropped;
  }

  // Rebind thật: tính lại skin weights bằng skinWeights (rig.js, 2 xương
  // gần nhất) trên từng skinned mesh rồi gán lại skinIndex/skinWeight.
  // Đoạn xương lấy theo thứ tự skeleton.bones (chỉ số weight khớp đúng
  // xương đó); vị trí xương world -> local của mesh qua inverse matrixWorld.
  // Giữ da cũ khi tính lại cho NHIỀU đỉnh chưa gán hơn (tránh làm hỏng da
  // tốt, vd Bone Heat của runAutoRigPipeline) — trả {ok:false} để engine
  // ghi unfixable với lý do thật.
  // Rebind CHỈ hợp lệ cho rig do trang tự tạo — xem rebindRefusalReason
  // (top-level, pure): rig nhập sẵn bị từ chối để khỏi ghi đè da thật
  // bằng da 2-xương-gần-nhất và khỏi tốn ~10,6 s / 150k verts mỗi vòng.
  function rebindSkinWeights() {
    const skinned = [];
    S.object.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) skinned.push(o); });
    const refusal = rebindRefusalReason({
      rigGenerated: !!S.rigGenerated,
      skinnedMeshes: skinned.length,
      boneCount: S.bones.length,
    });
    if (refusal) return { ok: false, reason: refusal };
    S.object.updateMatrixWorld(true);
    const inv = new THREE.Matrix4();
    const w = new THREE.Vector3();
    let totalVerts = 0, totalUnweighted = 0, totalOldUnweighted = 0;
    for (const mesh of skinned) {
      const skel = mesh.skeleton;
      inv.copy(mesh.matrixWorld).invert();
      const segments = skel.bones.map((b) => {
        b.getWorldPosition(w);
        const me = [w.x, w.y, w.z];
        let pa = me;
        if (b.parent && b.parent.isBone) {
          b.parent.getWorldPosition(w);
          pa = [w.x, w.y, w.z];
        }
        const toLocal = (p) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(inv).toArray();
        return { a: toLocal(pa), b: toLocal(me), joint: b.name };
      });
      const pos = mesh.geometry.attributes.position;
      const verts = [];
      for (let i = 0; i < pos.count; i++) verts.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
      // Da cũ: đếm đỉnh chưa gán (tổng 4 trọng số = 0) để so sánh.
      const oldSw = mesh.geometry.attributes.skinWeight;
      let oldUnweighted = 0;
      if (oldSw) {
        for (let i = 0; i < pos.count; i++) {
          if (oldSw.getX(i) + oldSw.getY(i) + oldSw.getZ(i) + oldSw.getW(i) <= 0) oldUnweighted++;
        }
      } else oldUnweighted = pos.count;
      const sw = skinWeights(verts, segments);
      if (sw.unweighted > oldUnweighted) {
        return { ok: false, reason: `Tính lại cho ${sw.unweighted} đỉnh chưa gán, nhiều hơn da cũ (${oldUnweighted}) — giữ da cũ, không bind lại.` };
      }
      const n = pos.count;
      const skinIndex = new Uint16Array(n * 4);
      const skinWeight = new Float32Array(n * 4);
      sw.weights.forEach((wl, vi) => {
        (wl || []).slice(0, 4).forEach((wt, k) => {
          skinIndex[vi * 4 + k] = wt.bone;
          skinWeight[vi * 4 + k] = wt.w;
        });
      });
      mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
      mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
      mesh.normalizeSkinWeights();
      totalVerts += n;
      totalUnweighted += sw.unweighted;
      totalOldUnweighted += oldUnweighted;
    }
    return { ok: true, detail: `Đã bind lại ${skinned.length} skinned mesh, ${totalVerts} đỉnh — đỉnh chưa gán ${totalOldUnweighted} -> ${totalUnweighted}.` };
  }

  // Neck autofix thật (mirror rigbiendangNeckAutofix của js/app.js):
  // computeNeckAutofix trên positions + chiều cao, rồi gắn hình học sửa
  // (vertices/indices, world -> local của S.object) vào model như 1 mesh
  // 'NeckAutofix' ẩn trong thân. Từ chối (ok:false + reason) khi dạng thú
  // (không áp dụng), đã rig sẵn, hoặc hình học không giấu được — engine
  // ghi đúng lý do đó vào unfixable, không bịa đã sửa.
  function runNeckAutofixOnPage() {
    if (!S.object) return { ok: false, reason: 'Chưa có model — nhập nhân vật trước.' };
    const triples = samplePositionsTriples(4000);
    const h = S.analysis?.heightM || S.analysis?.heightRaw || 0;
    const res = computeNeckAutofix(triples, h, {
      check: null, hasRig: !!S.analysis?.hasRig, bodyForm: currentForm(),
    });
    if (!res.ok) return { ok: false, status: res.status, reason: res.reason };
    S.object.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(S.object.matrixWorld).invert();
    const pos = new Float32Array(res.vertices.length * 3);
    const v = new THREE.Vector3();
    res.vertices.forEach((p, i) => {
      v.set(p[0], p[1], p[2]).applyMatrix4(inv);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(res.indices);
    geo.computeVertexNormals();
    let color = 0x666666;
    let srcMat = null;
    S.object.traverse((o) => { if (!srcMat && (o.isMesh || o.isSkinnedMesh) && o.material) srcMat = o.material; });
    if (srcMat && srcMat.color) color = srcMat.color.clone().multiplyScalar(0.55).getHex();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 }));
    mesh.name = 'NeckAutofix';
    S.object.add(mesh);
    S.object.updateMatrixWorld(true);
    const after = checkNeckHeadGeometry(samplePositionsTriples(4000), h, null);
    return {
      ok: after.usable, status: res.status, reason: res.reason,
      countsBefore: res.countsBefore, countsAfter: { neck: after.neck.counts, head: after.head.counts },
    };
  }

  // Adapter ctx cho engine Auto AI (autogen-ai-fix.js / rigbiendang.js).
  function engineCtx() {
    return {
      getPose, getRestPose, resetPose, setJointPose, stopClip,
      boneNames: S.boneNames, bones: S.bones,
      form: currentForm(),
      runMapping: () => {
        const m = computeMapping();
        if (m) S.mapping = m;
        return m; // null khi chưa có xương -> cổng mapping "unmeasured", không báo 0% FAIL
      },
      // remap: engine gọi khi kế hoạch có bước mapping-fail. Map lại bằng
      // đúng mapper của trang (tên -> topology), ghi vào S.mapping.
      remap: ({ form } = {}) => {
        const m = computeMapping(form || null);
        if (!m) throw new Error('Chưa có xương — chưa map lại được (mesh-only phải rig trước).');
        S.mapping = m;
        return m;
      },
      // rebind: tính lại skin weights thật (xem rebindSkinWeights).
      rebind: () => rebindSkinWeights(),
      // runNeckAutofix: tính + gắn hình học cổ thật (xem runNeckAutofixOnPage).
      runNeckAutofix: () => runNeckAutofixOnPage(),
      // fixPose: sửa 1 pose fail cần refit khớp + skin lại (máy autoGenRig)
      // — trang này chỉ đo được tư thế, chưa có bước refit, nên trả
      // {ok:false} với lý do thật để engine ghi unfixable (không bịa).
      fixPose: (poseId) => ({
        ok: false,
        reason: `Sửa tư thế ${poseId || '?'} cần refit khớp + skin lại (máy autoGenRig) — trang này chỉ đo được tư thế, chưa có bước refit; rig nhập sẵn hay rig vừa tạo đều không refit được ở đây.`,
      }),
      runNeckCheck: () => {
        const triples = samplePositionsTriples(4000);
        const up = detectUpAxis(triples);
        const canon = (up.axis !== 'y' || up.headEnd !== 'max')
          ? canonicalizePositions(triples, up).positions : triples;
        const h = S.analysis?.heightRaw || 180;
        return checkNeckHeadGeometry(canon, h, null);
      },
      runTestRig: async () => {
        try {
          const input = collectTestRigInput();
          if (!input) return null;
          return await measureTestRigAsync(input, {});
        } catch (e) { return null; }
      },
      getMeshDeviationMm: null,
    };
  }

  // ---------- phân tích file ----------
  function analyzeLoaded() {
    const box = new THREE.Box3().setFromObject(S.object);
    const size = box.getSize(new THREE.Vector3());
    const triples = samplePositionsTriples(4000);
    const up = detectUpAxis(triples);
    const axisIdx = { x: 0, y: 1, z: 2 }[up.axis] || 1;
    const heightRaw = size.getComponent(axisIdx);
    const scale = planScaleFix(heightRaw);
    const heightM = scale.action === 'scale' ? heightRaw * scale.factor
      : (scale.action === 'none' ? heightRaw : null);
    let meshCount = 0, vertCount = 0, triCount = 0, skinnedMeshes = 0, textureCount = 0, brokenTextureCount = 0;
    const texSeen = new Set();
    S.object.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshCount++;
        if (o.isSkinnedMesh) skinnedMeshes++;
        const p = o.geometry?.attributes?.position;
        if (p) vertCount += p.count;
        const idx = o.geometry?.index;
        triCount += idx ? idx.count / 3 : (p ? p.count / 3 : 0);
      }
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        // Khe texture hỏng (vd FBX soidown: map/normalMap có image=null vì
        // FBXLoader không đọc được ảnh ".fbm") — đếm riêng để báo cáo và
        // để exportGLB biết mà bỏ trước khi GLTFExporter throw.
        brokenTextureCount += brokenTextureSlots(m).length;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          if (m[k]?.image && !texSeen.has(m[k].image)) { texSeen.add(m[k].image); textureCount++; }
        }
      }
    });
    const clipNames = (S.object.animations || []).map((c) => c.name || 'clip');
    const current = getPose();
    const detection = analyzePoseDeformation(current, S.restPose, null);
    const proportions = measureBodyProportions(triples);
    S.analysis = {
      fileName: S.fileName, fileSize: S.fileSize,
      fbxVersion: S.fbxVersion || null,
      boneCount: S.bones.length, skinnedMeshes, meshCount, vertCount,
      triCount: Math.round(triCount), clipNames, textureCount, brokenTextureCount,
      heightRaw, heightM, upAxis: up, proportions,
      deformed: detection.deformed, maxDeg: detection.maxDeg,
      joints: detection.joints,
      hasRig: S.bones.length >= 15 && skinnedMeshes > 0,
      hasClips: clipNames.length > 0,
    };
    return S.analysis;
  }

  // ---------- phân tích .blend (bước 0, chạy qua runSteps: % + Hủy thật) ----------
  async function handleBlend(file) {
    const barSlot = $('autogen-bar-slot');
    if (!S.bar) {
      const wired = wireAutoGenBar(barSlot, {});
      S.bar = wired.bar;
    }
    setStatus('Đang phân tích .blend…');
    const fl = $('file-list');
    if (fl) fl.innerHTML = `<li>${file.name} — ${formatBytes(file.size)}</li>`;
    let buf = null, raw = null, gzipInfo = null;
    const defs = [
      {
        label: '0. Phân tích .blend — đọc file',
        run: async ({ progress }) => {
          buf = await file.arrayBuffer();
          progress(1);
          return buf.byteLength;
        },
      },
      {
        label: '0. Phân tích .blend — giải nén gzip (nếu có)',
        run: async ({ progress }) => {
          const u8 = new Uint8Array(buf);
          if (isGzipBlend(u8)) {
            raw = await decompressBlendGzipTimed(u8);
            progress(1);
            gzipInfo = { compressed: true, bytes: raw.length };
            return gzipInfo;
          }
          raw = u8;
          progress(1);
          gzipInfo = { compressed: false };
          return gzipInfo;
        },
      },
      {
        label: '0. Phân tích .blend — đọc header + block + tên',
        run: async ({ progress }) => {
          const rep = await analyzeBlend(raw);
          applyBlendGzipInfo(rep, file, gzipInfo);
          progress(1);
          return rep;
        },
      },
    ];
    S.bar.start(defs.length, 'Phân tích .blend');
    const res = await runSteps(defs, { bar: S.bar, signal: S.bar.signal });
    const report = res.results && res.results[2];
    const el = $('blend-report');
    if (res.cancelled) {
      logLines(el, ['Đã hủy phân tích .blend.']);
      setStatus('Đã hủy phân tích .blend', false);
      return false;
    }
    if (res.error || !report || report.ok !== true) {
      logLines(el, res.error ? blendErrorReportLines(file.name, res.error) : formatBlendReportLines(report, file.name));
      setStatus(res.error ? `Phân tích .blend lỗi: ${String(res.error?.message || res.error).slice(0, 160)}` : 'Không phải file .blend hợp lệ', false);
      return false;
    }
    S.pendingBlend = {
      fileName: file.name, fileSize: file.size,
      version: report.header.versionLabel, versionRaw: report.header.version,
      counts: report.counts, names: report.names,
      compressed: report.compressed, totalBlocks: report.totalBlocks,
    };
    logLines(el, formatBlendReportLines(report, file.name));
    const conv = $('blend-convert');
    if (conv) conv.hidden = false;
    const cli = $('blend-cli');
    if (cli) cli.textContent = blendConvertCommand(file.name, 'glb');
    const cliF = $('blend-cli-fbx');
    if (cliF) cliF.textContent = blendConvertCommand(file.name, 'fbx');
    // Bước 0 hiện trong danh sách bước, trạng thái xong.
    const listEl = $('steps-list');
    if (listEl) {
      let li = listEl.querySelector('[data-step="blend"]');
      if (!li) {
        li = document.createElement('li');
        li.dataset.step = 'blend';
        listEl.prepend(li);
      }
      li.hidden = false;
      li.dataset.state = 'done';
      li.textContent = blendStepLabel(S.pendingBlend);
    }
    setStatus(`Đã phân tích .blend ${file.name} (Blender ${report.header.versionLabel}) — cần chuyển đổi trong Blender trước`, true);
    return false; // chưa có model — không chạy pipeline
  }

  // ---------- nạp file ----------
  async function loadFile(file) {
    await ensureThree();
    const kind = inputKind(file.name);
    if (kind === 'blend') return handleBlend(file);
    if (!kind) { setStatus('Chỉ nhận .fbx / .blend / .glb', false); return false; }
    setStatus(kind === 'glb' ? 'Đang đọc GLB…' : 'Đang đọc FBX…');
    const buf = await file.arrayBuffer();
    let version = null;
    let obj;
    try {
      if (kind === 'fbx') {
        try { version = parseFBXHeader(buf).version; } catch (e) { /* header lạ — FBXLoader sẽ báo */ }
        obj = new FBXLoader().parse(buf, '');
      } else {
        // GLB làm đầu vào tiếp tục: GLTFLoader.parseAsync (khác FBXLoader
        // — FBXLoader không có parseAsync), lấy gltf.scene rồi đưa vào
        // đúng điểm pipeline nhận kết quả FBX parse (không viết lại pipeline).
        const res = await new GLTFLoader().parseAsync(buf, '');
        obj = res.scene;
        obj.animations = res.animations || [];
      }
    } catch (e) {
      setStatus((kind === 'glb' ? 'GLTFLoader không đọc được file: ' : 'FBXLoader không đọc được file: ') + (e?.message || e), false);
      return false;
    }
    if (S.object) { S.root.remove(S.object); }
    stopClip();
    S.file = file; S.fileSize = file.size; S.fileName = file.name;
    S.sourceKind = kind;
    S.fbxVersion = version;
    // File GLB/FBX chuyển đổi từ .blend đã phân tích trước đó?
    if (S.pendingBlend) {
      S.blendStep = S.pendingBlend;
      S.blendContinueNote = continuedFromBlendNote(S.pendingBlend, file.name);
      S.pendingBlend = null;
    } else {
      S.blendStep = null;
      S.blendContinueNote = null;
    }
    S.object = obj;
    S.root.add(obj);
    S.root.rotation.set(0, 0, 0);
    S.root.scale.set(1, 1, 1);
    S.object.rotation.set(0, 0, 0);
    S.object.scale.set(1, 1, 1);
    S.object.position.set(0, 0, 0);
    collectBones();
    snapshotRestPose();
    const es = $('empty-state');
    if (es) es.style.display = 'none'; // đã có model — không che viewport nữa
    S.mapping = null; S.autoFixRes = null; S.glbSize = null; S.clipTravelM = null;
    S.scaleApplied = null; S.upFixApplied = null; S.rigPath = null; S.rigGenerated = false;
    S.autofixDeferred = false; S.textureDropped = null;
    const a = analyzeLoaded();
    logLines($('analysis'), S.blendContinueNote ? [S.blendContinueNote, ...summarizeAnalysis(a)] : summarizeAnalysis(a));
    if (S.blendContinueNote) {
      const br = $('blend-report');
      if (br) br.textContent += `\n${S.blendContinueNote}`;
    }
    const fl = $('file-list');
    if (fl) fl.innerHTML = `<li>${a.fileName} — ${formatBytes(a.fileSize)}</li>`;
    fitCamera();
    setStatus(`Đã nhập ${a.fileName} — ${a.boneCount} xương, ${a.clipNames.length} clip`, true);
    $('btn-autogen').disabled = false;
    return true;
  }

  // ---------- bước (A): sửa tỉ lệ + hướng ----------
  function stepScaleUp() {
    const a = S.analysis;
    const scale = planScaleFix(a.heightRaw);
    const up = planUpAxisFix(a.upAxis);
    const notes = [];
    if (scale.action === 'scale') {
      S.object.scale.multiplyScalar(scale.factor);
      S.scaleApplied = scale;
      notes.push(scale.detail);
    } else if (scale.action === 'unknown') {
      notes.push(scale.detail + ' — ghi vào báo cáo, không tự co.');
    } else notes.push(scale.detail);
    if (up.action === 'rotate') {
      S.object.rotation[up.axis] += (up.angleDeg * Math.PI) / 180;
      S.upFixApplied = up;
      notes.push(up.detail);
    } else notes.push(up.detail);
    S.object.updateMatrixWorld(true);
    // Đo lại chiều cao sau khi sửa.
    const box = new THREE.Box3().setFromObject(S.object);
    const size = box.getSize(new THREE.Vector3());
    const h = size.y;
    S.analysis.heightM = (h >= 0.5 && h <= 3) ? h : S.analysis.heightM;
    S.analysis.heightRawAfter = h;
    // Camera đã fit theo bbox THÔ lúc nhập (vd soidown 81 đơn vị -> camera
    // cách ~100 đơn vị); sau khi co về m phải fit lại nếu không model chỉ
    // còn là 1 chấm nhỏ giữa viewport đen (lỗi viewport của user).
    fitCamera();
    logLines($('analysis'), [...summarizeAnalysis(S.analysis), ...notes.map((n) => 'Sửa tỉ lệ/hướng: ' + n)]);
    return { scale, up, notes, heightAfterM: h };
  }

  // ---------- bước (B): rig — thử luồng có sẵn, fallback riêng ----------
  async function tryAutoRigPipeline(progress) {
    const { runAutoRigPipeline } = await import('./auto-rig.js');
    const triples = samplePositionsTriples(4000);
    const up = detectUpAxis(triples);
    const canon = (up.axis !== 'y' || up.headEnd !== 'max')
      ? canonicalizePositions(triples, up).positions : triples;
    const state = {
      character: {
        name: S.fileName, verts: S.analysis.vertCount,
        height: S.analysis.heightM || 1.8,
        positions: canon, positionsFull: canon,
        skinnedMeshes: 0, bones: [],
      },
      generatedRig: null,
    };
    const rigLog = [];
    const api = {
      state, characterObj: S.object,
      viewer: { setSkeletonVisible: () => {} },
      profileId: 'standard64', fingerCount: 0,
      progress: (s) => { rigLog.push(`${s.id}: ${s.label} — ${s.status}${s.detail ? ' (' + s.detail + ')' : ''}`); if (typeof progress === 'function') progress(0.5, s.label); },
      toast: () => {},
      collectTestRigInput,
      applyNeckAutofix: (res) => { S.neckFixAttempt = res; },
    };
    const report = await runAutoRigPipeline(api);
    return { report, rigLog, state };
  }

  function fallbackLocalRig() {
    // Chỉ dùng khi runAutoRigPipeline từ chối/lỗi. Dùng hàm pure của
    // js/rig.js (generateRig + skinWeights), bind THREE.Skeleton thủ công.
    const triples = samplePositionsTriples(4000);
    const up = detectUpAxis(triples);
    const canon = (up.axis !== 'y' || up.headEnd !== 'max')
      ? canonicalizePositions(triples, up).positions : triples;
    const h = S.analysis.heightM || 1.8;
    const rig = generateRig('standard64', h, null);
    const joints = rig.joints;
    const byName = new Map();
    for (const j of joints) {
      const bone = new THREE.Bone();
      bone.name = j.name;
      byName.set(j.name, bone);
    }
    const rootBones = [];
    for (const j of joints) {
      const bone = byName.get(j.name);
      // Vị trí khớp (rig frame: chân y=0) -> world frame của object:
      // cộng offset chân/bbox để khớp nằm đúng trên mesh.
      bone.position.set(j.position[0], j.position[1], j.position[2]);
      const parent = j.parent ? byName.get(j.parent) : null;
      if (parent) parent.add(bone); else rootBones.push(bone);
    }
    // Offset: rig frame đặt chân ở y=0, giữa ở x/z=0 — dời theo bbox thật.
    const box = new THREE.Box3().setFromObject(S.object);
    const center = box.getCenter(new THREE.Vector3());
    const minY = box.min.y;
    const offset = new THREE.Vector3(center.x, minY, center.z);
    // Segments (world) cho skinWeights.
    const worldPos = new Map();
    for (const j of joints) worldPos.set(j.name, [j.position[0] + offset.x, j.position[1] + offset.y, j.position[2] + offset.z]);
    const segments = joints.map((j) => {
      const me = worldPos.get(j.name);
      const par = j.parent ? worldPos.get(j.parent) : null;
      return { a: par || me, b: me, joint: j.name };
    });
    const bonesGroup = new THREE.Group();
    bonesGroup.name = 'AutoGenRigBones';
    for (const b of rootBones) bonesGroup.add(b);
    // Đặt xương đúng world: bonesGroup ở gốc scene, vị trí khớp đã cộng offset.
    for (const j of joints) {
      const bone = byName.get(j.name);
      const wp = worldPos.get(j.name);
      const parent = j.parent ? byName.get(j.parent) : null;
      if (!parent) bone.position.set(wp[0], wp[1], wp[2]);
      else {
        const pp = worldPos.get(j.parent);
        bone.position.set(wp[0] - pp[0], wp[1] - pp[1], wp[2] - pp[2]);
      }
    }
    S.root.add(bonesGroup);
    // Skin từng mesh: bake world transform rồi bind.
    let skinned = 0, totalUnweighted = 0, maxDev = 0;
    const meshes = [];
    S.object.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && o.geometry?.attributes?.position) meshes.push(o); });
    const skeleton = new THREE.Skeleton([...byName.values()]);
    for (const m of meshes) {
      const geo = m.geometry.clone();
      geo.applyMatrix4(m.matrixWorld);
      const pos = geo.attributes.position;
      const verts = [];
      for (let i = 0; i < pos.count; i++) verts.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
      const sw = skinWeights(verts, segments);
      totalUnweighted += sw.unweighted;
      maxDev = Math.max(maxDev, sw.maxDev);
      const n = pos.count;
      const skinIndex = new Uint16Array(n * 4);
      const skinWeight = new Float32Array(n * 4);
      sw.weights.forEach((wl, vi) => {
        (wl || []).slice(0, 4).forEach((w, k) => {
          skinIndex[vi * 4 + k] = w.bone;
          skinWeight[vi * 4 + k] = w.w;
        });
      });
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
      const sk = new THREE.SkinnedMesh(geo, m.material);
      sk.name = m.name || 'skinned';
      sk.bind(skeleton, sk.matrixWorld);
      sk.normalizeSkinWeights();
      if (m.parent) m.parent.remove(m);
      S.root.add(sk);
      skinned++;
    }
    // Cập nhật xương/rest pose cho các bước sau.
    S.bones = [...byName.values()];
    S.boneNames = S.bones.map((b) => b.name);
    snapshotRestPose();
    S.analysis.hasRig = true;
    S.analysis.boneCount = S.bones.length;
    S.analysis.skinnedMeshes = skinned;
    return { ok: skinned > 0, bones: S.bones.length, skinned, totalUnweighted, maxDev, joints: joints.length };
  }

  // Clip procedural Idle sinh NỘI BỘ (buildLocalProceduralIdle — không
  // import js/packs.js, xem chú thích ở đầu hàm đó: import attribute
  // `with` của packs.js làm chết bước này trên trình duyệt cũ).
  function buildProceduralClip() {
    const proc = buildLocalProceduralIdle();
    const tracks = [];
    for (const t of proc.tracks) {
      const role = TRACK_ROLE[t.bone];
      const boneName = role ? (S.mapping?.map?.[role] || null) : null;
      if (!boneName) continue;
      const bone = S.bones.find((b) => b.name === boneName);
      if (!bone) continue;
      if (t.unit === 'm') {
        const base = bone.position.clone();
        const values = [];
        for (const v of t.values) values.push(base.x, base.y + v, base.z);
        tracks.push(new THREE.VectorKeyframeTrack(`${boneName}.position`, t.times, values));
      } else {
        const axis = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[t.axis] || new THREE.Vector3(0, 0, 1);
        const rest = bone.quaternion.clone();
        const values = [];
        for (const v of t.values) {
          const dq = new THREE.Quaternion().setFromAxisAngle(axis, (v * Math.PI) / 180);
          const q = rest.clone().multiply(dq);
          values.push(q.x, q.y, q.z, q.w);
        }
        tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, t.times, values));
      }
    }
    return new THREE.AnimationClip('Idle (procedural)', proc.duration, tracks);
  }

  // ---------- bước (C): phát thử clip + đo chuyển động thật ----------
  async function playClipAndMeasure(clip, label) {
    S.mixer = new THREE.AnimationMixer(S.exportRoot);
    const action = S.mixer.clipAction(clip);
    action.play();
    // Xương để đo: bàn tay phải -> bàn chân trái -> (thú) cổ tay trước /
    // bàn chân sau -> xương đầu tiên (xem pickClipProbeBone).
    const probeName = pickClipProbeBone(S.mapping?.map, S.bones[0]?.name);
    const probe = S.bones.find((b) => b.name === probeName);
    const start = new THREE.Vector3();
    if (probe) probe.getWorldPosition(start);
    let maxTravel = 0;
    const t0 = performance.now();
    const durMs = (clip.duration || 2) * 1000 + 300;
    const tmp = new THREE.Vector3();
    await new Promise((resolve) => {
      const tick = () => {
        if (probe) { probe.getWorldPosition(tmp); maxTravel = Math.max(maxTravel, tmp.distanceTo(start)); }
        if (performance.now() - t0 >= durMs) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    stopClip();
    resetPose();
    S.clipTravelM = maxTravel;
    S.clipName = label;
    return { clip: label, probe: probeName, travelM: maxTravel, moved: maxTravel > 0.005 };
  }

  // ---------- xuất GLB ----------
  async function exportGLB() {
    // LỖI 2: bỏ khe texture hỏng TRƯỚC khi export (vd soidown: map +
    // normalMap image=null) — nếu không GLTFExporter throw ở bước 7/7.
    // Texture còn tốt (vd nhanvat3: 4 ImageBitmap 1024x1024) giữ nguyên.
    const dropped = sanitizeTexturesForExport(S.exportRoot);
    S.textureDropped = dropped;
    const exporter = new GLTFExporter();
    const anims = S.object.animations?.length ? S.object.animations
      : (S.proceduralClip ? [S.proceduralClip] : []);
    const out = await exporter.parseAsync(S.exportRoot, { binary: true, animations: anims });
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    if (S.glbUrl) URL.revokeObjectURL(S.glbUrl);
    S.glbUrl = URL.createObjectURL(blob);
    S.glbSize = blob.size;
    const btn = $('btn-download');
    if (btn) {
      btn.disabled = false;
      btn.onclick = () => {
        const a = document.createElement('a');
        a.href = S.glbUrl;
        a.download = (S.fileName || 'model').replace(/\.(fbx|glb)$/i, '') + '-auto-gen.glb';
        a.click();
      };
    }
    return { bytes: blob.size, dropped };
  }

  // ---------- pipeline chính ----------
  async function runPipeline() {
    if (S.running) return;
    if (!S.object) {
      $('file-input').click();
      return;
    }
    S.running = true;
    $('btn-autogen').disabled = true;
    setStatus('Auto Gen AI đang chạy…');
    const barSlot = $('autogen-bar-slot');
    if (!S.bar) {
      const wired = wireAutoGenBar(barSlot, {});
      S.bar = wired.bar;
    }
    // Bar tái dùng giữa các lần chạy: start() reset + tạo signal mới
    // (không tạo bar thứ hai — quy tắc 1 nút = 1 thanh tiến độ).
    const steps = buildPipelineSteps(S.analysis, { blend: S.blendStep });
    const listEl = $('steps-list');
    if (listEl) {
      listEl.innerHTML = steps.map((s) => `<li data-step="${s.id}" data-state="wait">${s.label}</li>`).join('');
      if (S.blendStep) setStepState('blend', 'done');
    }
    logLines($('plan'), ['Đang lập kế hoạch…']);
    let autoFixReport = '';
    let rigNote = '';
    let clipNote = '';
    let exportNote = '';

    // Chạy engine tự sửa (đo -> lập kế hoạch -> sửa -> đo lại) + ghi plan
    // và báo cáo vào trang. Dùng chung cho bước autofix (file đã có rig)
    // và cho lần chạy hoãn sau bước rig (file mesh-only).
    async function runAutoFixEngine(progress) {
      const detection = analyzePoseDeformation(getPose(), getRestPose(), null);
      let gates = null;
      try { gates = await runGates(engineCtx()); } catch (e) { gates = null; }
      const form = detectForm(engineCtx());
      const plan = diagnoseToPlan(buildAutoFixDiagnosis(detection, gates), form, engineCtx());
      renderPlan($('plan'), plan);
      if (typeof progress === 'function') progress(0.3);
      const res = await autoFix(engineCtx(), { signal: S.bar.signal, maxRounds: 3 });
      S.autoFixRes = res;
      autoFixReport = formatAutoFixReport(res);
      const after = analyzePoseDeformation(getPose(), getRestPose(), null);
      const lines = [autoFixReport, `Đo lại sau sửa: khớp lệch lớn nhất ${after.maxDeg}° (ngưỡng ${DEFORM_DEG}°) — ${after.deformed ? 'CÒN biến dạng' : 'hết biến dạng'}.`, gates ? formatGatesSummary(gates) : 'Cổng kiểm: chưa đo được (runGates trả null).'];
      logLines($('autofix-report'), lines);
      if (typeof progress === 'function') progress(1);
      setStepState('autofix', res.fixed ? 'done' : 'warn');
      return res;
    }

    const defs = [
      {
        label: steps[0].label,
        run: async ({ progress }) => {
          setStepState('analyze', 'run');
          analyzeLoaded();
          logLines($('analysis'), summarizeAnalysis(S.analysis));
          progress(1);
          setStepState('analyze', 'done');
          return S.analysis;
        },
      },
      {
        label: steps[1].label,
        run: async ({ progress }) => {
          setStepState('scale-up', 'run');
          const r = stepScaleUp();
          progress(1);
          setStepState('scale-up', 'done');
          return r;
        },
      },
      {
        label: steps[2].label,
        run: async ({ progress }) => {
          setStepState('autofix', 'run');
          if (!S.bones.length) {
            // Mesh-only: chưa có xương nên engine không đo được gì thật —
            // trước đây autoFix trả "no-model" + kế hoạch mapping 0% toàn
            // [X KHÔNG LÀM ĐƯỢC]. Hoãn sang sau bước rig (đã có xương).
            S.autofixDeferred = true;
            logLines($('autofix-report'), ['Chưa có xương (mesh-only) — bỏ qua tự sửa biến dạng ở đây; sẽ chạy sau bước rig (khi đã có xương để đo thật).']);
            logLines($('plan'), ['Chưa có xương — chưa lập kế hoạch sửa (sẽ lập sau bước rig).']);
            progress(1);
            setStepState('autofix', 'done');
            return { deferred: true };
          }
          return runAutoFixEngine(progress);
        },
      },
      {
        label: steps[3].label,
        run: async ({ progress }) => {
          setStepState('rig', 'run');
          if (S.analysis.hasRig) {
            rigNote = `Giữ rig sẵn có: ${S.bones.length} xương, ${S.analysis.skinnedMeshes} skinned mesh — không tạo rig mới.`;
            S.rigGenerated = false; // rig nhập sẵn -> rebind từ chối (xem rebindRefusalReason)
            progress(1); setStepState('rig', 'done');
            return { kept: true };
          }
          let used = 'pipeline';
          let rep = null;
          try {
            const { report } = await tryAutoRigPipeline(progress);
            rep = report;
            if (report && report.ok) {
              S.rigPath = 'runAutoRigPipeline (js/auto-rig.js)';
              S.rigGenerated = true; // rig do trang tự tạo -> rebind được phép
              collectBones(); snapshotRestPose();
              S.analysis.hasRig = true;
              rigNote = `Tự rig bằng luồng có sẵn runAutoRigPipeline: ${report.bones ?? '?'} xương. Test Rig ${report.testRig ? `${report.testRig.score}/100` : 'không đo được'}.`;
            } else {
              used = 'fallback';
            }
          } catch (e) {
            used = 'fallback';
            rigNote = `runAutoRigPipeline lỗi (${e?.message || e}) — chuyển sang bước rig riêng (xem dưới).`;
          }
          if (used === 'fallback') {
            const fb = fallbackLocalRig();
            S.rigPath = 'fallback riêng (generateRig + skinWeights từ js/rig.js)';
            S.rigGenerated = true; // rig do trang tự tạo -> rebind được phép
            rigNote = `${rigNote ? rigNote + ' ' : ''}Rig riêng: ${fb.bones} xương, ${fb.skinned} mesh đã bind, ${fb.totalUnweighted} đỉnh chưa gán trọng số, maxDev ${fb.maxDev}.`;
            if (!fb.ok) throw new Error('Cả luồng rig có sẵn lẫn bước rig riêng đều không bind được mesh.');
          }
          // Mesh-only hoãn autofix: giờ đã có xương — chạy engine thật.
          if (S.autofixDeferred) {
            S.autofixDeferred = false;
            await runAutoFixEngine(null);
          }
          // Rig có thể thay mesh (skinned mới) — fit lại camera cho chắc.
          fitCamera();
          progress(1); setStepState('rig', 'done');
          return { used, report: rep };
        },
      },
      {
        label: steps[4].label,
        run: async ({ progress }) => {
          setStepState('mapping', 'run');
          // Mapping theo dạng (tên -> topology); null khi chưa có xương thì
          // lỗi thật thay vì báo 0% (0% chỉ đúng khi đã có xương mà không
          // map được cái nào).
          S.mapping = computeMapping();
          if (!S.mapping) throw new Error('Chưa có xương — chưa map được vai trò.');
          progress(1); setStepState('mapping', 'done');
          return S.mapping;
        },
      },
      {
        label: steps[5].label,
        run: async ({ progress }) => {
          setStepState('clip', 'run');
          let clip, label;
          if (S.object.animations?.length) {
            clip = S.object.animations[0];
            label = `clip của file: ${clip.name || 'clip 1'}`;
          } else {
            clip = await buildProceduralClip();
            S.proceduralClip = clip;
            label = 'clip procedural Idle (sinh nội bộ trong trang — không phải mocap)';
          }
          const r = await playClipAndMeasure(clip, label);
          clipNote = `Phát thử ${r.clip}: xương ${r.probe} dịch tối đa ${(r.travelM * 1000).toFixed(1)} mm — ${r.moved ? 'chuyển động thật, da/xương cử động được' : 'KHÔNG thấy chuyển động (dưới 5 mm) — clip có thể không gắn đúng xương'}.`;
          progress(1); setStepState('clip', r.moved ? 'done' : 'warn');
          return r;
        },
      },
      {
        label: steps[6].label,
        run: async ({ progress }) => {
          setStepState('export', 'run');
          const r = await exportGLB();
          exportNote = `Xuất GLB: ${formatBytes(r.bytes)} (file gốc ${formatBytes(S.fileSize)}).${r.dropped && r.dropped.length ? ` Đã bỏ ${r.dropped.length} khe texture hỏng trước khi xuất (${r.dropped.map((d) => `${d.material}:${d.slot}`).join(', ')}) — file gốc không có dữ liệu ảnh ở các khe này.` : ''} ${FBX_EXPORT_NOTE}`;
          progress(1); setStepState('export', 'done');
          return r;
        },
      },
    ];

    S.bar.start(defs.length, 'Auto Gen AI');
    const res = await runSteps(defs, {
      bar: S.bar, signal: S.bar.signal,
      onStep: (i, label, frac) => {
        const el = $('step-now');
        if (el) el.textContent = `${stepLabel(label, i, defs.length)} — ${Math.round(stepPercent(i, frac, defs.length))}%`;
      },
    });

    // runSteps dừng ở bước đầu tiên lỗi (res.error) — PHẢI báo rõ bước lỗi,
    // không được ghi "đã chạy xong" khi clip/export chưa chạy.
    const failedStep = res.error ? defs[res.completedSteps] : null;
    const reportLines = [
      HONESTY_NOTE + '.',
      S.blendContinueNote || '',
      res.cancelled ? 'Đã hủy giữa chừng — các bước đã xong vẫn giữ nguyên, các bước sau chưa chạy.'
        : res.error ? `DỪNG ở bước ${res.completedSteps + 1}/${defs.length} (${failedStep ? failedStep.label : '?'}) — lỗi: ${res.error?.message || res.error}. Các bước sau chưa chạy, chưa xuất GLB.`
          : 'Auto Gen AI đã chạy xong.',
      autoFixReport || '',
      rigNote || '',
      S.mapping ? `Mapping: ${S.mapping.summary || `${S.mapping.mapped}/${S.mapping.total} vai trò`} (ngưỡng ${MAPPING_MIN_PCT}%).` : '',
      clipNote || '',
      exportNote || '',
      S.rigPath ? `Đường rig đã dùng: ${S.rigPath}.` : '',
      'Bước tự làm riêng trong module này (engine Auto AI chưa có cho FBX): sửa tỉ lệ cm→m + xoay về Y-up theo detectUpAxis; fallback rig (generateRig + skinWeights) khi runAutoRigPipeline từ chối; phát thử clip + đo chuyển động; xuất GLB.',
    ].filter(Boolean);
    logLines($('report'), reportLines);
    const sizes = $('sizes');
    if (sizes) sizes.textContent = `Trước: ${formatBytes(S.fileSize)}  →  Sau (GLB): ${S.glbSize != null ? formatBytes(S.glbSize) : '—'}`;
    setStatus(res.cancelled ? 'Đã hủy' : res.error ? `Lỗi ở bước ${res.completedSteps + 1}/${defs.length}` : 'Auto Gen AI xong', !res.cancelled && !res.error);
    $('btn-autogen').disabled = false;
    S.running = false;
  }

  // ---------- gắn UI ----------
  function bindUI() {
    $('btn-what').addEventListener('click', () => {
      const b = $('what-box');
      b.style.display = b.style.display === 'block' ? 'none' : 'block';
    });
    $('btn-import').addEventListener('click', () => $('file-input').click());
    $('btn-import2').addEventListener('click', () => $('file-input').click());
    $('file-input').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const ok = await loadFile(f);
      e.target.value = '';
      if (ok) await runPipeline();
    });
    $('btn-autogen').addEventListener('click', runPipeline);
    const vp = $('viewport');
    const dz = $('dropzone');
    for (const el of [vp, dz]) {
      if (!el) continue;
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
      el.addEventListener('dragleave', () => el.classList.remove('drag'));
      el.addEventListener('drop', async (e) => {
        e.preventDefault(); el.classList.remove('drag');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) return;
        const ok = await loadFile(f);
        if (ok) await runPipeline();
      });
    }
    $('btn-reset-view').addEventListener('click', fitCamera);
    $('btn-fit').addEventListener('click', fitCamera);
    const copyBtn = $('btn-copy-blend-cli');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      const cmd = $('blend-cli')?.textContent || '';
      try {
        await navigator.clipboard.writeText(cmd);
        copyBtn.textContent = 'Đã sao chép';
      } catch (e) {
        copyBtn.textContent = 'Sao chép tay: bôi đen lệnh trên';
      }
      setTimeout(() => { copyBtn.textContent = 'Sao chép lệnh GLB'; }, 3000);
    });
  }

  initViewer().then(bindUI).catch((e) => {
    setStatus('Không khởi tạo được viewer: ' + (e?.message || e), false);
  });
}
