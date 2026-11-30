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
//   - js/packs.js (dynamic import, trình duyệt): generateProceduralClip —
//     clip procedural khi file không có clip.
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
import { autoMapWithFallbacks } from './mapping.js';
import { runSteps, wireAutoGenBar, stepLabel, stepPercent } from './autogen-progress.js';
import { measureTestRigAsync } from './testrig-measure.js';
import { analyzeBlend, decompressBlendGzip, isGzipBlend, BLEND_LIMITS } from './blend-import.js';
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
  autoMapWithFallbacks, runSteps, wireAutoGenBar, stepLabel, stepPercent,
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
  lines.push(`Texture nhúng: ${a.textureCount > 0 ? `${a.textureCount} texture` : 'không có texture nhúng'}`);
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
      mapping: S.mapping || autoMapWithFallbacks(jointNames),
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

  // Adapter ctx cho engine Auto AI (autogen-ai-fix.js / rigbiendang.js).
  function engineCtx() {
    return {
      getPose, getRestPose, resetPose, setJointPose, stopClip,
      boneNames: S.boneNames, bones: S.bones,
      runMapping: () => {
        const m = autoMapWithFallbacks(S.boneNames);
        S.mapping = m;
        return m;
      },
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
    let meshCount = 0, vertCount = 0, triCount = 0, skinnedMeshes = 0, textureCount = 0;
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
      triCount: Math.round(triCount), clipNames, textureCount,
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
    S.scaleApplied = null; S.upFixApplied = null; S.rigPath = null;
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

  // ---------- bước (C): phát thử clip + đo chuyển động thật ----------
  function buildProceduralClip() {
    return import('./packs.js').then(({ generateProceduralClip }) => {
      const proc = generateProceduralClip({ id: 'fbx-autogen-idle', name: 'Idle (procedural)', duration: 2, kind: 'idle' });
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
    });
  }

  async function playClipAndMeasure(clip, label) {
    S.mixer = new THREE.AnimationMixer(S.exportRoot);
    const action = S.mixer.clipAction(clip);
    action.play();
    // Xương để đo: bàn tay phải -> bàn chân trái -> xương đầu tiên.
    const probeName = S.mapping?.map?.handR || S.mapping?.map?.footL || S.bones[0]?.name;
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
    return { bytes: blob.size };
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
    const ctx = engineCtx();
    let autoFixReport = '';
    let rigNote = '';
    let clipNote = '';
    let exportNote = '';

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
          const detection = analyzePoseDeformation(getPose(), getRestPose(), null);
          let gates = null;
          try { gates = await runGates(engineCtx()); } catch (e) { gates = null; }
          const form = detectForm(engineCtx());
          const plan = diagnoseToPlan(buildAutoFixDiagnosis(detection, gates), form, engineCtx());
          renderPlan($('plan'), plan);
          progress(0.3);
          const res = await autoFix(engineCtx(), { signal: S.bar.signal, maxRounds: 3 });
          S.autoFixRes = res;
          autoFixReport = formatAutoFixReport(res);
          const after = analyzePoseDeformation(getPose(), getRestPose(), null);
          const lines = [autoFixReport, `Đo lại sau sửa: khớp lệch lớn nhất ${after.maxDeg}° (ngưỡng ${DEFORM_DEG}°) — ${after.deformed ? 'CÒN biến dạng' : 'hết biến dạng'}.`, gates ? formatGatesSummary(gates) : 'Cổng kiểm: chưa đo được (runGates trả null).'];
          logLines($('autofix-report'), lines);
          progress(1);
          setStepState('autofix', res.fixed ? 'done' : 'warn');
          return res;
        },
      },
      {
        label: steps[3].label,
        run: async ({ progress }) => {
          setStepState('rig', 'run');
          if (S.analysis.hasRig) {
            rigNote = `Giữ rig sẵn có: ${S.bones.length} xương, ${S.analysis.skinnedMeshes} skinned mesh — không tạo rig mới.`;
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
            rigNote = `${rigNote ? rigNote + ' ' : ''}Rig riêng: ${fb.bones} xương, ${fb.skinned} mesh đã bind, ${fb.totalUnweighted} đỉnh chưa gán trọng số, maxDev ${fb.maxDev}.`;
            if (!fb.ok) throw new Error('Cả luồng rig có sẵn lẫn bước rig riêng đều không bind được mesh.');
          }
          progress(1); setStepState('rig', 'done');
          return { used, report: rep };
        },
      },
      {
        label: steps[4].label,
        run: async ({ progress }) => {
          setStepState('mapping', 'run');
          S.mapping = autoMapWithFallbacks(S.boneNames);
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
            label = 'clip procedural Idle (js/packs.js generateProceduralClip — không phải mocap)';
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
          exportNote = `Xuất GLB: ${formatBytes(r.bytes)} (file gốc ${formatBytes(S.fileSize)}). ${FBX_EXPORT_NOTE}`;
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
