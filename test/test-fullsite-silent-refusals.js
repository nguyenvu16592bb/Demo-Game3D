// test-fullsite-silent-refusals.js — harness nhóm "nhập file bị từ chối
// im lặng + rig-algorithms" (fixall wave, 2026-11-30).
// Kiểm (Node, không cần trình duyệt):
//  1) glb-optimizer-app.js KHÔNG tự khởi động trên trang lạ: app trình
//     duyệt chỉ chạy khi #opt-results VÀ #opt-dedupe tồn tại (trang
//     glb-optimizer). #opt-dedupe chỉ có ở trang GLB Optimizer — guard cũ
//     chỉ kiểm #opt-results vẫn boot nhầm trên trang FBX Optimizer
//     (cũng có #opt-results) gây crash `$('btn-upload').onclick` null
//     (sửa 2026-12-01, builder2 retest).
//     Trước fix, glb-compressor-app.js import file này để dùng
//     quantizePositions nên app optimizer chạy ké trên trang Compressor,
//     chiếm cùng các id (btn-orig/btn-apply/file-input/...) gây crash
//     `onclick` null lúc tải, onImport `classList` null, nút btn-orig
//     crash, nút btn-apply chết lặng.
//  2) Mọi trang nhập file đều phản hồi NGAY ("Đang nhập ...") TRƯỚC khi
//     parse (parse chặn main thread nhiều giây với file lớn — đo thật:
//     GLB rigged ~13 s, FBX rigged 7,3 MB ~7 s trên VM kiểm; không có
//     dòng này trang trông như từ chối im lặng) và ghi rõ lỗi vào
//     #char-status khi parse thất bại (không chỉ toast).
//  3) File rigged được xử lý như file thường (liệt kê/không giữ skin,
//     ghi rõ cho user) thay vì im lặng: compressor/optimizer render cảnh
//     báo rigged; material-inspector đếm skinned/bones; model-statistics
//     đã có hàng skinned/bones; texture-inspector trả bones/skinnedMeshes.
//  4) rig-algorithms: mọi id mà js/rig-algorithms.js trỏ tới ở top-level
//     và trong các handler đều có mặt trong tools/rig-algorithms.html
//     (lỗi `null (reading '0')` gốc không phải do thiếu phần tử HTML —
//     xem patch trong báo cáo fixall).
// Writes test/test-fullsite-silent-refusals.json.
// Run: node test/test-fullsite-silent-refusals.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fullsite-silent-refusals.json');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const htmlIds = (html) => new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

// ---------- 1) optimizer app chỉ chạy trên trang của nó ----------
console.log('=== optimizer app page guard ===');
{
  const optJs = read('js/glb-optimizer-app.js');
  const compHtml = read('tools/glb-compressor.html');
  const optHtml = read('tools/glb-optimizer.html');
  check('optimizer: browser app guarded by #opt-results presence',
    /getElementById\('opt-results'\)/.test(optJs) && /if \(typeof document !== 'undefined' && document\.getElementById\('opt-results'\) && document\.getElementById\('opt-dedupe'\)\)/.test(optJs));
  check('optimizer: no unconditional startOptimizerApp() at top level',
    !/^startOptimizerApp\(\);/m.test(optJs));
  check('compressor HTML has no #opt-results (foreign app has nothing to grab)',
    !htmlIds(compHtml).has('opt-results'));
  check('compressor HTML has no #btn-opt (the id whose classList threw)',
    !htmlIds(compHtml).has('btn-opt'));
  check('optimizer HTML still has #opt-results + #btn-opt (its own page works)',
    htmlIds(optHtml).has('opt-results') && htmlIds(optHtml).has('btn-opt'));
  check('compressor still imports quantizePositions from optimizer (shared helper kept)',
    read('js/glb-compressor-app.js').includes("import { quantizePositions } from './glb-optimizer-app.js'"));
  check('optimizer toast() is null-safe (no crash if #toast missing)',
    /const toast = \(msg\) => \{ const t = \$\('toast'\); if \(!t\) return;/.test(optJs));
}

// ---------- 2) phản hồi ngay khi nhập + lỗi ghi vào #char-status ----------
console.log('\n=== immediate import feedback ===');
{
  // Mỗi app: chuỗi "Đang nhập" phải xuất hiện TRƯỚC lần await parse/load
  // đầu tiên trong handler nhập (kiểm bằng vị trí trong source).
  const cases = [
    { file: 'js/glb-optimizer-app.js', load: 'loadCharacterFile(file)', label: 'glb-optimizer onImport' },
    { file: 'js/glb-compressor-app.js', load: 'loadCharacterFile(file)', label: 'glb-compressor onImport' },
    { file: 'js/material-inspector-app.js', load: 'loadModel(file)', label: 'material-inspector change' },
    { file: 'js/model-statistics-app.js', load: 'loadModel(file)', label: 'model-statistics change' },
    { file: 'js/texture-inspector-app.js', load: 'addModelFile(file)', label: 'texture-inspector change' },
  ];
  for (const c of cases) {
    const src = read(c.file);
    // Tìm trong handler nhập (sau addEventListener('change') / onImport /
    // onFileInputChange): tên hàm load cũng xuất hiện ở định nghĩa hàm
    // phía trên nên phải tìm từ vị trí handler trở đi. Với các file
    // inspector, handler là hàm tên onFileInputChange (listener gắn sớm
    // ở đầu app chỉ xếp hàng, không parse).
    const hNamed = src.indexOf('async function onFileInputChange');
    const hOnImport = src.indexOf('async function onImport');
    const hStart = hNamed !== -1 ? hNamed : (hOnImport !== -1 ? hOnImport : src.indexOf("addEventListener('change'"));
    const body = hStart !== -1 ? src.slice(hStart) : src;
    const iFeed = body.indexOf('Đang nhập');
    const iLoad = body.indexOf(c.load);
    check(`${c.label}: "Đang nhập" feedback before parse`, iFeed !== -1 && iLoad !== -1 && iFeed < iLoad);
    check(`${c.label}: yields 30ms so the browser paints the status first`,
      src.includes('setTimeout(r, 30)'));
  }
  // Lỗi parse phải ghi vào #char-status (trạng thái bền, harness đo được),
  // không chỉ toast (toast tự biến mất sau 4 s).
  for (const f of ['js/glb-optimizer-app.js', 'js/glb-compressor-app.js',
    'js/material-inspector-app.js', 'js/model-statistics-app.js', 'js/texture-inspector-app.js']) {
    const src = read(f);
    check(`${f}: catch writes the error into #char-status`,
      /textContent = '(Không đọc được|Không tải được)/.test(src));
  }
}

// ---------- 3) file rigged: xử lý như file thường, ghi rõ ----------
console.log('\n=== rigged files handled, not silently refused ===');
{
  const optJs = read('js/glb-optimizer-app.js');
  const compJs = read('js/glb-compressor-app.js');
  check('optimizer: rigged warning rendered in results',
    optJs.includes('OPTIMIZER_RIGGED_WARNING') && optJs.includes('isSkinnedFile ? `<p class="warn"><b>${OPTIMIZER_RIGGED_WARNING}</b></p>`'));
  check('optimizer: rigged detection via stats or GLB json',
    optJs.includes('isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned'));
  check('compressor: rigged warning rendered in results',
    compJs.includes('COMPRESSOR_RIGGED_WARNING') && compJs.includes('isSkinnedFile ? `<p class="warn"><b>${COMPRESSOR_RIGGED_WARNING}</b></p>`'));
  check('compressor: rigged detection via stats or GLB json',
    compJs.includes('isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned'));
  check('compressor: export strips skin for rigged files (static GLB out)',
    compJs.includes('stripSkinToStatic('));
  check('optimizer: export strips skin for rigged files (static GLB out)',
    optJs.includes('stripSkinToStatic('));
  const matJs = read('js/material-inspector-app.js');
  check('material-inspector: counts skinned meshes + bones, notes rigged in toast',
    matJs.includes('isSkinnedMesh') && matJs.includes('isBone') && matJs.includes('file đã rig'));
  const statsJs = read('js/model-statistics-app.js');
  check('model-statistics: summary already reports skinned meshes + bones',
    statsJs.includes('skinnedMeshes') && statsJs.includes('Xương (bone)') && statsJs.includes('file đã rig'));
  const texJs = read('js/texture-inspector-app.js');
  check('texture-inspector: addModelFile returns bones + skinnedMeshes',
    texJs.includes('return { textures: out, bones, skinnedMeshes }'));
  check('texture-inspector: rigged note in toast',
    texJs.includes('file đã rig') && texJs.includes('chỉ liệt kê texture, skin không đổi'));
}

// ---------- 4) rig-algorithms: HTML có đủ mọi id JS trỏ tới ----------
console.log('\n=== rig-algorithms ids ===');
{
  const html = read('tools/rig-algorithms.html');
  const js = read('js/rig-algorithms.js');
  const ids = htmlIds(html);
  const used = new Set([...js.matchAll(/\$\('([A-Za-z0-9-]+)'\)/g)].map((m) => m[1]));
  const missing = [...used].filter((id) => !ids.has(id));
  check('rig-algorithms: every $(\'id\') in JS exists in HTML', missing.length === 0,
    missing.length ? `missing: ${missing.join(', ')}` : `${used.size} ids, all present`);
  check('rig-algorithms: HTML has the import input + rig button + all 10 algo buttons',
    ['ral-import-file', 'ral-import-btn', 'ral-rig-btn', 'ral-skin-apply-btn', 'ral-skin-reset-btn',
      'ral-skin-compare-btn', 'ral-ik-compare-btn', 'ral-unirig-btn', 'ral-humanrig-btn',
      'ral-modular-btn', 'ral-pinocchio-btn', 'ral-export-btn'].every((id) => ids.has(id)));
  // Lỗi `null (reading '0')` gốc — ĐÃ SỬA (builder lần 3, 2026-11-30):
  // nguyên nhân đo được: nút UniRig/HumanRig chỉ guard `!S.positions`.
  // Bấm sau khi nhập nhưng CHƯA rig thì sampledData() chạy
  // `S.weights[vi]` với S.weights === null → ném
  // `Cannot read properties of null (reading '0')` (vi = 0).
  // Fix 2 lớp: (a) 2 handler guard `!S.rig || !S.weights` như các nút
  // skin/pinocchio/export, báo "Chưa có rig — làm Bước 0 trước";
  // (b) sampledData() null-safe trên S.weights.
  const uniH = js.slice(js.indexOf("$('ral-unirig-btn')"));
  const humH = js.slice(js.indexOf("$('ral-humanrig-btn')"));
  // Guard phải đứng trước LẦN GỌI sampledData(4000) thật (comment trong
  // handler cũng nhắc tên sampledData nên so vị trí với call có đối số).
  check('rig-algorithms: UniRig handler guards !S.rig || !S.weights before sampledData',
    /if \(!S\.rig \|\| !S\.weights\)/.test(uniH.slice(0, 900)) && uniH.indexOf('sampledData(4000)') > uniH.indexOf('if (!S.rig || !S.weights)'));
  check('rig-algorithms: HumanRig handler guards !S.rig || !S.weights before sampledData',
    /if \(!S\.rig \|\| !S\.weights\)/.test(humH.slice(0, 900)) && humH.indexOf('sampledData(4000)') > humH.indexOf('if (!S.rig || !S.weights)'));
  check('rig-algorithms: sampledData is null-safe on S.weights (no bare S.weights[vi])',
    js.includes('S.weights ? (S.weights[vi] || []) : []') && !/wts\.push\(S\.weights\[vi\]/.test(js));
  check('rig-algorithms: pre-rig guard message tells the user to do Step 0',
    js.includes('Chưa có rig — làm Bước 0 trước'));
}

// ---------- 5) listener nhập file gắn TRƯỚC khi nạp three.js ----------
// Nguyên nhân gốc của "từ chối im lặng" còn lại sau fix của C: các app
// await dynamic import three.js/Viewer (mất nhiều giây trên máy chậm —
// đo thật bằng trình duyệt: listener #file-input chỉ gắn sau ~12 s từ
// lúc mở trang glb-compressor) rồi mới gắn listener change. File chọn
// trước lúc đó mất im lặng vì change không fire lại. Fix: gắn listener
// ngay ở đầu hàm app, xếp hàng file chọn sớm (queuedFile /
// queuedChangeEvent), xử lý khi appReady = true.
console.log('\n=== early file-input listener (queued while three.js loads) ===');
{
  const earlyCases = [
    { file: 'js/glb-optimizer-app.js', queue: 'queuedFile' },
    { file: 'js/glb-compressor-app.js', queue: 'queuedFile' },
    { file: 'js/material-inspector-app.js', queue: 'queuedChangeEvent' },
    { file: 'js/model-statistics-app.js', queue: 'queuedChangeEvent' },
    { file: 'js/texture-inspector-app.js', queue: 'queuedChangeEvent' },
  ];
  for (const c of earlyCases) {
    const src = read(c.file);
    const iListener = src.indexOf("$('file-input').addEventListener('change'");
    const iImport = src.indexOf('await import(');
    check(`${c.file}: file-input listener bound before the first dynamic import`,
      iListener !== -1 && iImport !== -1 && iListener < iImport,
      iListener === -1 ? 'no listener found' : `listener@${iListener} import@${iImport}`);
    check(`${c.file}: early pick is queued and drained when the app is ready`,
      src.includes(c.queue) && src.includes('appReady = true'));
    check(`${c.file}: exactly one file-input change listener (no double import)`,
      (src.match(/\$?\('file-input'\)\.addEventListener\('change'/g) || []).length === 1);
    check(`${c.file}: queued pick shows "Đang nhập" feedback immediately`,
      src.includes('Đang nhập'));
  }
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Nhom loi nhap file bi tu choi im lang + rig-algorithms (fixall wave 2026-11-30). Nguyen nhan do that: (1) glb-compressor: app optimizer chay ke tren trang Compressor do import quantizePositions (khong guard) — chiem cung id DOM; (2-4) 3 trang inspector + 2 trang GLB: parse file lon chan main thread 4-14 s ma khong co phan hoi ngay nen trong nhu tu choi im lang; (5) rig-algorithms null 0: xem bao cao fixall (patch wave 2).',
  pass, fail,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
