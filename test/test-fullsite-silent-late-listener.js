// test-fullsite-silent-late-listener.js — harness hạng mục "nhập file im
// lặng + listener gắn muộn" (kiểm thử lại toàn trang 2026-12-01,
// FULLSITE-RETEST).
//
// Bối cảnh (đo bằng trình duyệt thật, harness route đầy đủ three.module.js
// + toàn bộ three/examples/jsm):
//  - converter.html: chọn OBJ/STL ngay sau mở trang -> SILENT (0 phản hồi,
//    file mất), OK sau settle 15 s. glb-converter.html: chọn GLB ngay sau
//    mở trang -> file vẫn nằm trong input (inputFiles: 1) nhưng status
//    kẹt "Chưa tải mô hình", không bao giờ được xử lý. Nguyên nhân chung:
//    các app await dynamic import three.js/Viewer (nhiều giây) rồi mới gắn
//    listener #file-input — change fire trước lúc đó thì mất vĩnh viễn.
//  - animation-spline.html + glb-converter.html "im lặng" với GLB mesh-only
//    / FBX Mixamo trong probe-settle của đợt quét KHÔNG tái hiện với
//    harness đầy đủ: cả 2 file nhập OK ở cả settle 0 s và 15 s
//    (mesh-only: "0 xương · 0 xương map được", FBX: "41 xương · 24 xương
//    map được"). Probe-settle thiếu three.module.js trong route -> module
//    không nạp được -> init không chạy -> "im lặng" giả. Lỗi thật còn lại
//    trên 2 trang này vẫn là cửa sổ đua (file chọn trước khi app sẵn
//    sàng thì mất) — sửa bằng drain input.files lúc app sẵn sàng.
//  - obj/stl-converter, glb-inspector: cùng họ, lúc thắng lúc thua theo tải
//    máy (đợt quét chỉ OK sau retry 12 s) — sửa cùng mẫu cho chắc chắn.
//
// Kiểm (Node, không cần trình duyệt — theo mẫu §5 của
// test-fullsite-silent-refusals.js):
//  1) 5 app dynamic-import gắn listener #file-input TRƯỚC import đầu tiên,
//     xếp hàng file chọn sớm + "Đang nhập…" ngay, drain khi appReady, và
//     drain cả file đã chọn trước khi module nạp xong (input.files còn giữ).
//  2) Mỗi app đúng 1 listener change trên #file-input (không nhập 2 lần).
//  3) animspline-app.js drain file chọn sẵn cuối init() (module static
//     import — listener gắn ở module eval, chỉ còn cửa sổ đua này).
//  4) Gate isOwnPage() của glb-converter-app.js còn nguyên vẹn (module
//     dùng chung cho model-optimizer / obj-stl-converter / texture-*):
//     init chỉ chạy trên trang glb-converter, các trang dùng chung vẫn
//     import được helper thuần.
// Writes test/test-fullsite-silent-late-listener.json.
// Run: node test/test-fullsite-silent-late-listener.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fullsite-silent-late-listener.json');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- 1) 5 app dynamic-import: listener sớm + xếp hàng + drain ----------
console.log('=== early file-input listener + queue + drain (5 dynamic-import apps) ===');
{
  const earlyCases = [
    // glb-converter dùng helper on() có guard null của chính file này
    // (test-fullsite-deadpages §3 bắt buộc) thay vì addEventListener trực tiếp.
    { file: 'js/glb-converter-app.js', fn: 'init', listener: "on('file-input', 'change'", queue: 'queuedFiles', drain: 'handleFiles(files)' },
    { file: 'js/converter-app.js', fn: 'startConverterApp', listener: "fi.addEventListener('change'", queue: 'queuedFile', drain: 'onImport(f)' },
    { file: 'js/obj-converter-app.js', fn: 'init', listener: "fi.addEventListener('change'", queue: 'queuedPair', drain: 'onImport(p.obj, p.mtl)' },
    { file: 'js/stl-converter-app.js', fn: 'init', listener: "fi.addEventListener('change'", queue: 'queuedFile', drain: 'onImport(f)' },
    { file: 'js/glb-inspector-app.js', fn: 'initApp', listener: "fi.addEventListener('change'", queue: 'queuedFile', drain: 'onImportFile(f)' },
  ];
  for (const c of earlyCases) {
    const src = read(c.file);
    // Đo trong thân hàm app (onImport đứng TRƯỚC init() trong file và tự
    // nó cũng có await import — phải đo từ đầu hàm app trở đi).
    const bodyStart = src.indexOf(`async function ${c.fn}`);
    const iListener = src.indexOf(c.listener, bodyStart);
    const iImport = src.indexOf('await import(', bodyStart);
    const iFeed = src.indexOf('Đang nhập', bodyStart);
    check(`${c.file}: file-input listener bound before the first dynamic import`,
      bodyStart !== -1 && iListener !== -1 && iImport !== -1 && iListener < iImport,
      iListener === -1 ? 'no early listener found' : `listener@${iListener} import@${iImport}`);
    check(`${c.file}: early pick is queued (appReady=false) and drained when ready`,
      src.includes(c.queue) && src.includes('appReady = true') && src.includes(c.drain),
      `queue=${c.queue} drain=${c.drain}`);
    check(`${c.file}: queued pick shows "Đang nhập" feedback immediately`,
      iFeed !== -1 && iFeed < iImport,
      'feedback must be set in the pre-import branch');
    check(`${c.file}: drains a file picked before the module even loaded (input.files)`,
      /fi\.files && fi\.files\.length/.test(src) && src.includes('fi.value = '),
      'input keeps the file after a lost change event — must be drained, not dropped');
    check(`${c.file}: exactly one file-input change listener (no double import)`,
      (src.match(/fi\.addEventListener\('change'/g) || []).length
      + (src.match(/on\('file-input', 'change'/g) || []).length === 1
      && (src.match(/\$\('file-input'\)\.addEventListener\('change'/g) || []).length === 0);
  }
}

// ---------- 2) animspline: drain file chọn sẵn cuối init() ----------
console.log('\n=== animation-spline: drain pending file at end of init() ===');
{
  const src = read('js/animspline-app.js');
  const iListener = src.indexOf("$('file-input').addEventListener('change'");
  const iDrain = src.indexOf('pendingInput.files');
  check('animspline-app.js: exactly one file-input change listener',
    (src.match(/\$\('file-input'\)\.addEventListener\('change'/g) || []).length === 1);
  check('animspline-app.js: init() drains a file already selected in #file-input',
    iDrain !== -1 && src.includes('onFile(f)') && src.includes("pendingInput.value = ''"),
    'change fired before module eval is lost, but input.files keeps the file');
  check('animspline-app.js: drain runs after the listener is attached',
    iListener !== -1 && iDrain !== -1 && iDrain > iListener);
  check('animspline-app.js: onFile still reports success AND failure to the user (no silent path)',
    src.includes("setCharStatus(true, t(lang(), 'splineCharLoaded'") && src.includes('setCharStatus(false'));
}

// ---------- 3) gate isOwnPage() của glb-converter-app.js còn nguyên ----------
console.log('\n=== glb-converter-app.js shared-module gate (isOwnPage) intact ===');
{
  const src = read('js/glb-converter-app.js');
  check('glb-converter-app.js: isOwnPage() still checks the page script tag',
    src.includes('function isOwnPage()')
    && src.includes("document.querySelector('script[src$=\"glb-converter-app.js\"]')"));
  check('glb-converter-app.js: init() only runs on its own page',
    src.includes("if (typeof document !== 'undefined' && isOwnPage())")
    && (src.match(/^  init\(\)\.catch/mg) || []).length === 1);
  check('glb-converter-app.js: still exports the pure helpers the shared pages use',
    src.includes('export function formatBytes')
    && src.includes('export function parseGLB')
    && src.includes('export function buildSTLBinary'));
  const importers = [
    ['js/model-optimizer-app.js', "from './glb-converter-app.js'"],
    ['js/obj-converter-app.js', "from './glb-converter-app.js'"],
    ['js/stl-converter-app.js', "from './glb-converter-app.js'"],
    ['js/texture-atlas-app.js', "from './glb-converter-app.js'"],
    ['js/texture-converter-app.js', "from './glb-converter-app.js'"],
  ];
  for (const [f, frag] of importers) {
    check(`${f}: still imports shared helpers from glb-converter-app.js`, read(f).includes(frag));
  }
}

// ---------- 4) không sửa nhầm file cấm / không đổi chữ ký export ----------
console.log('\n=== scope guard: no forbidden-file edits, exports unchanged ===');
{
  const conv = read('js/converter-app.js');
  check('converter-app.js: startConverterApp still the single entry (no new top-level init)',
    (conv.match(/startConverterApp\(\);/g) || []).length === 1
    && (conv.match(/^async function startConverterApp/m) || []).length === 1);
  const insp = read('js/glb-inspector-app.js');
  check('glb-inspector-app.js: onImportFile is the single import path (no leftover inline handler)',
    (insp.match(/onImportFile\(/g) || []).length >= 3
    && !/\$\('file-input'\)\.addEventListener\('change', async/.test(insp));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Hang muc nhap file im lang + listener gan muon (FULLSITE-RETEST 2026-12-01). Nguyen nhan do that: (1) 5 app dynamic-import gan listener #file-input SAU await import three.js -> file chon som mat im lang; (2) animspline module static import -> cua so dua module-load, dong bang drain input.files cuoi init(); (3) 3 ca "im lang that" voi GLB mesh-only/FBX trong probe-settle la artifact harness (route thieu three.module.js) — voi harness day du ca 2 file nhap OK o ca settle 0s va 15s, khong co loi phu thuoc file trong loadCharacterFile.',
  pass, fail,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
