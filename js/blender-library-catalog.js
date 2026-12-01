// js/blender-library-catalog.js — Danh mục script Blender 5.1 (THƯ VIỆN THAM KHẢO).
//
// PHẠM VI (quyết định của user 2026-12-01 ~10:30 — "không dùng blender trên
// máy"): thư viện này chỉ là TÀI LIỆU THAM KHẢO. User không mở Blender trên
// máy của mình, nên không cần chạy bất kỳ script nào dưới đây; mọi thứ làm
// xong phải dùng được ngay trong trình duyệt (file GLB xuất ra). Các script
// chỉ được đội dùng trên VM để kiểm chứng nội bộ (lệnh "verifyCmd" trong
// mỗi entry). Giao diện render (renderBlenderLibraryCatalog) luôn vẽ banner
// tham khảo ở đầu danh mục — không được bỏ banner này.
//
// Dữ liệu khớp 1-1 với file thật trong scripts/ (kiểm kê 2026-12-01):
// 13 script ĐÃ XONG, 0 script bị loại (không có stub/rỗng — xem
// docs/BLENDER-LIBRARY.md, phụ lục A). 2 script mới của builder 2 chưa có
// trong scripts/ lúc kiểm kê — khi builder 2 giao, thêm entry vào đây +
// cập nhật docs + chạy lại test/test-blender-library-catalog.js.
//
// Pure ES module: không chạm DOM lúc import (chỉ render* mới chạm DOM),
// không dùng THREE / Node API, nên test Node import trực tiếp được.
// Download link: render dùng basePath (mặc định '../scripts/' — đúng khi
// trang gọi là tools/blender-library.html); đổi basePath nếu nhúng ở chỗ khác.

export const BLENDER_LIBRARY_NOTICE = {
  vi: 'Chỉ tham khảo — user không dùng Blender trên máy nên không cần chạy các script này; đội dùng Blender trên VM để kiểm chứng nội bộ.',
  en: 'Reference only — the user does not use Blender on their own machine, so none of these scripts need to be run; the team uses Blender on the VM for internal verification only.',
};

export const BLENDER_LIBRARY_GROUPS = [
  { id: 'all', label: 'Tất cả', labelEn: 'All' },
  { id: 'rig', label: 'Rig', labelEn: 'Rig' },
  { id: 'arm-fix', label: 'Sửa tay', labelEn: 'Arm fix' },
  { id: 'check', label: 'Kiểm tra', labelEn: 'Check' },
  { id: 'mocap', label: 'Mocap', labelEn: 'Mocap' },
  { id: 'export', label: 'Export', labelEn: 'Export' },
  { id: 'optimize', label: 'Tối ưu', labelEn: 'Optimize' },
];

// Mỗi entry: dữ liệu đo thật từ đĩa ngày 2026-12-01 (lines/bytes bằng wc).
// - command: lệnh mẫu headless trên Blender 5.1.2 (chỉ để đội kiểm chứng
//   nội bộ trên VM — KHÔNG hướng dẫn user chạy trên PC của mình).
// - verifyCmd: lệnh kiểm chứng nội bộ trên VM (py_compile; với script cần
//   bpy thì chạy headless trên VM có Blender, không phải trên máy user).
// - referenceOnly: luôn true — mọi script trong thư viện này đều tham khảo.
export const BLENDER_LIBRARY_CATALOG = [
  {
    id: 'rebuild-rig',
    name: 'Dựng lại Rig từ Joints JSON',
    file: 'rebuild_rig_blender51.py',
    group: 'rig',
    lines: 218, bytes: 8164,
    description: 'Dựng armature trong Blender 5.1 từ joints JSON do trang web đo được (vị trí THREE Y-up → Blender Z-up), đặt roll khuỷu theo trục bản lề, lưu bản sao .blend mới.',
    input: 'joints JSON (định dạng trang autorig-genai xuất) + file .blend tùy chọn',
    output: 'Bản sao .blend mới (không ghi đè file gốc) + báo cáo JSON (số xương, roll, hinge dot)',
    command: 'blender --background [IN.blend] --python scripts/rebuild_rig_blender51.py -- --joints joints.json [--out OUT.blend] [--armature NAME]',
    verifyCmd: 'python3 -m py_compile scripts/rebuild_rig_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ) + joints JSON từ trang web',
    limits: 'Không tự skin (trang web đã tính bind weights cho GLB; trong Blender cần Parent > Armature Deform > With Automatic Weights nếu cần).',
    referenceOnly: true,
  },
  {
    id: 'autorig-generate-rig',
    name: 'Auto Gen Rig AI Pro — Sinh Rig',
    file: 'autorig_generate_rig_blender51.py',
    group: 'rig',
    lines: 2326, bytes: 104329,
    description: 'Sinh rig từ hình học mesh đo thật (đo landmark → đặt khớp → kiểm tra → sửa, tối đa 3 vòng): cổ/vai/khuỷu/cổ tay/hông/gối/cổ chân đo từ mặt cắt mesh, tỉ lệ chiều cao chỉ là fallback có gắn cờ.',
    input: 'Mesh chưa rig (.glb / .fbx / .obj / .blend)',
    output: 'GLB + FBX + joints JSON (THREE Y-up) + báo cáo JSON (GENERATE_JSON_BEGIN/END); file gốc không bị ghi đè',
    command: 'blender --background --python scripts/autorig_generate_rig_blender51.py -- --mesh IN.glb --form auto --profile basic35 --outdir OUTDIR [--ground-truth GT.json] [--max-rounds 3] [--skin nearest|boneheat] [--armature NAME] [--save-blend]',
    verifyCmd: 'python3 -m py_compile scripts/autorig_generate_rig_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ); dùng chung hàm hinge-roll với rebuild_rig_blender51.py (phải để 2 file cùng thư mục scripts/)',
    limits: 'Rig cũ trên file đầu vào đã rig sẽ bị XÓA và sinh lại; clip animation gắn với rig cũ KHÔNG được mang theo (chuyển clip là việc retarget riêng).',
    referenceOnly: true,
  },
  {
    id: 'autorig-genai',
    name: 'Auto Rig Pro Gen AI (phương pháp Gen AI)',
    file: 'autorig_genai_blender51.py',
    group: 'rig',
    lines: 1609, bytes: 78998,
    description: 'Auto-rig mesh theo phương pháp Auto Rig Pro Gen AI, tái hiện pipeline web (measure → place → verify) trong Blender, tái dùng 3 script rebuild/fix/check thay vì viết lại.',
    input: 'Mesh chưa rig (.glb / .fbx / .blend)',
    output: 'PREFIX.blend + PREFIX.fbx + PREFIX-joints.json + PREFIX-verify.json; file gốc không bị ghi đè',
    command: 'blender --background --python scripts/autorig_genai_blender51.py -- --mesh CHAR.glb [--profile basic35|standard64] [--out PREFIX] [--rounds N] [--armature NAME] [--no-bind]',
    verifyCmd: 'python3 -m py_compile scripts/autorig_genai_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ); cần rebuild_rig_blender51.py, fix_arm_rig_blender51.py, check_arm_rig_blender51.py cùng thư mục',
    limits: 'Với --no-bind sẽ bỏ qua skin weights — kiểm tra pose lúc đó chỉ đo armature trần.',
    referenceOnly: true,
  },
  {
    id: 'autorig-batch',
    name: 'Auto Gen Rig AI Pro — Batch cả thư mục',
    file: 'autorig_batch_blender51.py',
    group: 'rig',
    lines: 257, bytes: 10809,
    description: 'Sinh rig hàng loạt cho cả thư mục mesh: chạy pipeline generate cho từng file (mặc định mỗi file một tiến trình Blender mới để file nặng không làm bẩn bộ nhớ file sau), ghi log tổng hợp.',
    input: 'Thư mục mesh (--indir) + mẫu tên file (--pattern, mặc định *.glb)',
    output: 'batch-summary.json + batch-summary.log + thư mục riêng từng file (GLB/FBX + log)',
    command: 'python3 scripts/autorig_batch_blender51.py --indir meshes/ --outdir batch-out/ [--pattern *.glb] [--form auto] [--profile basic35] [--max-rounds 3]',
    verifyCmd: 'python3 -m py_compile scripts/autorig_batch_blender51.py',
    requires: 'Python 3 + Blender 5.1.2 trong PATH (VM kiểm chứng nội bộ); import pipeline từ autorig_generate_rig_blender51.py, không copy code',
    limits: 'Chế độ --in-process chỉ chạy được trong Blender (không dùng được với python3 thường).',
    referenceOnly: true,
  },
  {
    id: 'fix-arm-rig',
    name: 'Sửa Rig Tay (hinge khuỷu + skin)',
    file: 'fix_arm_rig_blender51.py',
    group: 'arm-fix',
    lines: 321, bytes: 12398,
    description: 'Sửa phần tay của rig: dời xương tay về vị trí khớp đo được, đặt lại roll khuỷu (trục bản lề, đích hinge dot ≥ 0.9995), làm mượt skin weights tay, kiểm tra hướng gập khuỷu.',
    input: 'File .blend có rig (+ joints JSON tùy chọn)',
    output: 'Bản sao .blend mới *-armfix.blend (không ghi đè file gốc) + báo cáo JSON từng bước',
    command: 'blender --background IN.blend --python scripts/fix_arm_rig_blender51.py -- [--joints joints.json] [--out OUT.blend]',
    verifyCmd: 'python3 -m py_compile scripts/fix_arm_rig_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'Không có --joints thì chỉ chạy roll + weights + kiểm tra gập, không dời xương tay.',
    referenceOnly: true,
  },
  {
    id: 'check-arm-rig',
    name: 'Kiểm tra Rig Tay (chỉ đọc)',
    file: 'check_arm_rig_blender51.py',
    group: 'check',
    lines: 270, bytes: 10976,
    description: 'Chẩn đoán chỉ-đọc (không ghi file): đo roll từng xương tay, độ thẳng trục bản lề khuỷu, độ lệch khuỷu khỏi đường vai→cổ tay, góc trong khuỷu, thống kê skin weights, test gập khuỷu 90°.',
    input: 'File .blend có rig (+ joints JSON tùy chọn để so sai số từng xương theo mm)',
    output: 'Báo cáo PASS/FAIL từng kiểm tra (hinge dot ≥ 0.9995, lệch khuỷu ≤ 2 mm, trôi ngang khi gập ≤ 5 mm); exit 0, không bao giờ fail lặng',
    command: 'blender --background FILE.blend --python scripts/check_arm_rig_blender51.py -- [--joints joints.json]',
    verifyCmd: 'python3 -m py_compile scripts/check_arm_rig_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'Chỉ chẩn đoán, không sửa gì — muốn sửa thì dùng fix_arm_rig_blender51.py rồi kiểm lại bằng script này.',
    referenceOnly: true,
  },
  {
    id: 'autorig-calibrate',
    name: 'Hiệu chuẩn tỉ lệ chiều cao',
    file: 'autorig_calibrate_blender51.py',
    group: 'check',
    lines: 295, bytes: 12787,
    description: 'Hiệu chuẩn bảng tỉ lệ chiều cao với rig thật: đọc vị trí đầu xương của file đã rig, so với vị trí dự đoán theo tỉ lệ, xuất JSON sai số từng khớp (mm).',
    input: 'File đã rig (.glb / .fbx / .obj / .blend)',
    output: 'calibration.json (schema autorig-calibration/1: measured vs predicted từng khớp, mean/max error mm)',
    command: 'blender --background --python scripts/autorig_calibrate_blender51.py -- --rig RIGGED.glb [--form auto|standard|quadruped] [--armature NAME] --out calibration.json',
    verifyCmd: 'python3 -m py_compile scripts/autorig_calibrate_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ); import bảng tỉ lệ + hàm đo từ autorig_generate_rig_blender51.py',
    limits: 'Chỉ đọc — file đầu vào không bao giờ bị ghi; tọa độ xuất ra là THREE Y-up (mét) để khớp phía trình duyệt.',
    referenceOnly: true,
  },
  {
    id: 'bvh-to-fbx',
    name: 'BVH → FBX Retarget',
    file: 'bvh_to_fbx_blender51.py',
    group: 'mocap',
    lines: 874, bytes: 40359,
    description: 'Retarget clip BVH (từ video mocap trên web hoặc CMU BVH) lên nhân vật đã rig rồi xuất FBX đã bake clip.',
    input: 'Clip BVH + nhân vật đã rig (.glb / .fbx / .blend)',
    output: 'File .fbx (clip đã bake) + bản sao .blend cạnh đó',
    command: 'blender --background --python scripts/bvh_to_fbx_blender51.py -- --bvh CLIP.bvh --char CHAR.glb --out OUT.fbx [--clip NAME] [--scale auto|FLOAT] [--no-root-motion] [--frames N] [--fps FPS]',
    verifyCmd: 'python3 -m py_compile scripts/bvh_to_fbx_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'Hỗ trợ layout 31 khớp CMU và MonkForm (cùng tên khớp); khớp lạ sẽ bị bỏ qua và báo cáo. BVH CMU dùng đơn vị ~0,057 m — để --scale auto tự khớp chiều cao.',
    referenceOnly: true,
  },
  {
    id: 'export-blend-fbx',
    name: 'Xuất .blend → FBX',
    file: 'export_blend_to_fbx.py',
    group: 'export',
    lines: 69, bytes: 2167,
    description: 'Xuất scene hiện tại trong Blender ra FBX (forward -Z / up Y theo chuẩn three.js, unit scale, texture copy kèm file).',
    input: 'File .blend đang mở trong Blender',
    output: 'File .fbx (mặc định <tên-blend>-from-blend.fbx cạnh file .blend)',
    command: 'blender --background file.blend --python scripts/export_blend_to_fbx.py -- out.fbx',
    verifyCmd: 'python3 -m py_compile scripts/export_blend_to_fbx.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'Chỉ xuất armature + mesh; trình duyệt không đọc được .blend nên đây là cầu nối duy nhất từ .blend sang FBX dùng được trên web.',
    referenceOnly: true,
  },
  {
    id: 'export-blend-glb',
    name: 'Xuất .blend → GLB',
    file: 'export_blend_to_glb.py',
    group: 'export',
    lines: 63, bytes: 1913,
    description: 'Xuất scene hiện tại trong Blender ra GLB (transform đã apply, mở trong three.js / trang web giữ nguyên vị trí thế giới).',
    input: 'File .blend đang mở trong Blender',
    output: 'File .glb (mặc định <tên-blend>-from-blend.glb cạnh file .blend)',
    command: 'blender --background file.blend --python scripts/export_blend_to_glb.py -- out.glb',
    verifyCmd: 'python3 -m py_compile scripts/export_blend_to_glb.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'GLB xuất ra dùng được ngay trong trình duyệt — đây là định dạng user nhận về, không cần mở Blender.',
    referenceOnly: true,
  },
  {
    id: 'export-optimized-fbx',
    name: 'Xuất GLB đã tối ưu → FBX (có verify)',
    file: 'export_optimized_fbx_blender51.py',
    group: 'export',
    lines: 359, bytes: 14120,
    description: 'Lấy GLB (gốc hoặc GLB -optimized từ trang Export Optimizer), đo trước, xuất FBX giữ đủ xương + clip + skin weights, rồi import lại FBX vừa ghi để verify round-trip trước khi báo cáo.',
    input: 'File .glb (bắt buộc)',
    output: 'File .fbx (mặc định <input>-blender51.fbx) + báo cáo JSON (EXPORTFBX_JSON_BEGIN/END)',
    command: 'blender --background --python scripts/export_optimized_fbx_blender51.py -- --input IN.glb [--output OUT.fbx] [--no-verify]',
    verifyCmd: 'python3 -m py_compile scripts/export_optimized_fbx_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ)',
    limits: 'File đầu vào không bao giờ bị ghi đè (đường ra trùng đường vào sẽ bị từ chối). Bỏ --no-verify thì báo cáo ghi verified: false.',
    referenceOnly: true,
  },
  {
    id: 'export-optimized-glb',
    name: 'Tối ưu GLB/FBX (giảm keyframe, có verify)',
    file: 'export_optimized_glb_blender51.py',
    group: 'optimize',
    lines: 883, bytes: 36236,
    description: 'Đối tác Blender của trình tối ưu trên web: xóa track hằng số + giảm keyframe trong giới hạn sai số góc/vị trí đo được, xuất GLB tối ưu (tùy chọn kèm FBX), import lại để đo độ lệch khớp thật và quãng đường cổ tay trước/sau.',
    input: 'File .glb hoặc .fbx (bắt buộc)',
    output: 'File .glb tối ưu (mặc định <input>-optimized-blender51.glb) + FBX tùy chọn + báo cáo JSON',
    command: 'blender --background --python scripts/export_optimized_glb_blender51.py -- --input IN.glb [--output OUT.glb] [--fbx-out OUT.fbx] [--max-angle-error-deg 0.5] [--max-loc-error-m 0.001]',
    verifyCmd: 'python3 -m py_compile scripts/export_optimized_glb_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ); lưu ý Blender 5.1 dùng action phân lớp (slotted, từ 4.4) — FCurve nằm trong layer → strip → channelbag',
    limits: 'Track hằng số nhưng khác pose mặc định (ví dụ xương giữ cố định 30°) sẽ được GIỮ, không xóa. Bước nào vượt ngưỡng sẽ rollback về snapshot và báo cáo rõ — rollback không tính là lỗi.',
    referenceOnly: true,
  },
  {
    id: 'model-optimizer',
    name: 'Tối ưu Model → FBX (decimate + dọn xương/weights)',
    file: 'model_optimizer_blender51.py',
    group: 'optimize',
    lines: 630, bytes: 26652,
    description: 'Tối ưu model trong Blender 5.1 rồi xuất FBX: decimate mesh (tỉ lệ --keep), dọn weights 0, xóa xương thừa (chỉ khi không có track animation ở bất kỳ action/NLA nào VÀ tổng skin weight ~0), verify bằng cách import lại FBX.',
    input: 'File .glb hoặc .fbx (bắt buộc; gốc hoặc GLB đã tối ưu trên web)',
    output: 'File .fbx tối ưu (mặc định <input>-optimized-blender51.fbx, giữ xương + clip + skin) + báo cáo JSON (MODEL_OPTIMIZER_JSON_BEGIN/END)',
    command: 'blender --background --python scripts/model_optimizer_blender51.py -- --input IN.glb|IN.fbx [--output OUT.fbx] [--keep 0.5] [--no-decimate] [--no-cleanup-bones] [--no-cleanup-weights] [--no-verify] [--report REPORT.json]',
    verifyCmd: 'python3 -m py_compile scripts/model_optimizer_blender51.py',
    requires: 'Blender 5.1.2 (VM kiểm chứng nội bộ); không cần add-on ngoài, không mạng, không API key',
    limits: 'Decimate là collapse decimator của Blender (theo độ dài cạnh), không phải quadric-error — chi tiết mỏng có thể mềm đi. Texture KHÔNG được downscale ở đây (bước đó thuộc về trình duyệt). Xóa xương làm đổi armature — giữ lại file gốc nếu tool khác cần danh sách xương cũ.',
    referenceOnly: true,
  },
];

export function getBlenderLibraryGroup(id) {
  return BLENDER_LIBRARY_GROUPS.find((g) => g.id === id) || null;
}

export function getBlenderLibraryScript(id) {
  return BLENDER_LIBRARY_CATALOG.find((s) => s.id === id) || null;
}

export function countBlenderLibraryByGroup() {
  const counts = { all: BLENDER_LIBRARY_CATALOG.length };
  for (const s of BLENDER_LIBRARY_CATALOG) {
    counts[s.group] = (counts[s.group] || 0) + 1;
  }
  return counts;
}

// Lọc thuần (không DOM): group 'all'/null = mọi nhóm; query khớp tên/file/mô tả.
export function filterBlenderLibraryScripts(group, query) {
  const q = (query || '').trim().toLowerCase();
  return BLENDER_LIBRARY_CATALOG.filter((s) => {
    if (group && group !== 'all' && s.group !== group) return false;
    if (!q) return true;
    return (s.name + ' ' + s.file + ' ' + s.description + ' ' + s.input + ' ' + s.output)
      .toLowerCase().includes(q);
  });
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// HTML thuần (không DOM) — test Node dùng được. Banner tham khảo luôn ở đầu.
export function renderBlenderLibraryCatalogHTML(group, query, opts = {}) {
  const lang = opts.lang === 'en' ? 'en' : 'vi';
  const basePath = opts.basePath || '../scripts/';
  const notice = BLENDER_LIBRARY_NOTICE[lang];
  const list = filterBlenderLibraryScripts(group, query);
  const groups = BLENDER_LIBRARY_GROUPS.filter((g) => g.id !== 'all');
  const groupLabel = (g) => (lang === 'en' ? g.labelEn : g.label);
  const rows = list.map((s) => {
    const g = getBlenderLibraryGroup(s.group);
    return '<article class="bl-lib-item" data-script-id="' + escapeHtml(s.id) + '" data-group="' + escapeHtml(s.group) + '">'
      + '<h4 class="bl-lib-name">' + escapeHtml(s.name) + '</h4>'
      + '<p class="bl-lib-meta"><span class="bl-lib-group">' + escapeHtml(groupLabel(g)) + '</span>'
      + ' · <code>' + escapeHtml(s.file) + '</code>'
      + ' · ' + s.lines + ' dòng · ' + s.bytes + ' byte</p>'
      + '<p class="bl-lib-desc">' + escapeHtml(s.description) + '</p>'
      + '<p class="bl-lib-io"><b>Đầu vào:</b> ' + escapeHtml(s.input)
      + '<br><b>Đầu ra:</b> ' + escapeHtml(s.output) + '</p>'
      + '<p class="bl-lib-cmd"><b>Lệnh kiểm chứng nội bộ (VM):</b><br><code>' + escapeHtml(s.command) + '</code></p>'
      + '<p class="bl-lib-limits"><b>Giới hạn:</b> ' + escapeHtml(s.limits) + '</p>'
      + '<p class="bl-lib-ref">Tham khảo, không cần chạy — chỉ đội dùng trên VM để kiểm chứng.</p>'
      + '<a class="bl-lib-download" href="' + escapeHtml(basePath + s.file) + '" download="' + escapeHtml(s.file) + '">Tải script (.py)</a>'
      + '</article>';
  }).join('\n');
  return '<div class="bl-lib-notice" role="note"><strong>Thư viện tham khảo.</strong> '
    + escapeHtml(notice) + '</div>'
    + '<div class="bl-lib-filters" role="group" aria-label="Lọc theo nhóm">'
    + BLENDER_LIBRARY_GROUPS.map((g) => '<button type="button" class="bl-lib-filter" data-group="' + g.id + '"'
      + ((group || 'all') === g.id ? ' aria-pressed="true"' : '')
      + '>' + escapeHtml(groupLabel(g)) + '</button>').join('')
    + '</div>'
    + '<p class="bl-lib-count">' + list.length + ' / ' + BLENDER_LIBRARY_CATALOG.length + ' script</p>'
    + '<div class="bl-lib-list">' + (rows || '<p class="bl-lib-empty">Không có script nào khớp bộ lọc.</p>') + '</div>';
}

// Vẽ vào phần tử thật trên trang tools/blender-library.html (#bl-script-library).
// Chỉ chạy trong trình duyệt; Node test dùng renderBlenderLibraryCatalogHTML.
export function renderBlenderLibraryCatalog(el, opts = {}) {
  if (!el || typeof document === 'undefined') {
    throw new Error('renderBlenderLibraryCatalog cần một phần tử DOM trong trình duyệt.');
  }
  const state = { group: opts.group || 'all', query: opts.query || '' };
  const draw = () => {
    el.innerHTML = renderBlenderLibraryCatalogHTML(state.group, state.query, opts);
    el.querySelectorAll('.bl-lib-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.group = btn.getAttribute('data-group') || 'all';
        draw();
      });
    });
    const search = el.parentElement
      ? el.parentElement.querySelector('[data-bl-lib-search]')
      : null;
    if (search && !search.dataset.blLibBound) {
      search.dataset.blLibBound = '1';
      search.addEventListener('input', () => {
        state.query = search.value || '';
        draw();
      });
    }
  };
  draw();
  return state;
}
