// test-fullsite-deadpages.js — Nhóm "trang chết lúc tải + lỗi console lúc tải"
// (báo cáo ~/workspace/demo-game3d-full-test/REPORT.md mục 1).
// Kiểm bằng phân tích tĩnh file HTML/JS (không cần trình duyệt; phần
// chạy trình duyệt thật nằm ở probe ~/workspace/demo-game3d-fixall-test/deadpages/).
//
// Các lỗi đã sửa:
//  1) model-metadata + model-validator chết lúc tải + nhập lỗi:
//     js/file-validator-app.js (module dùng chung, import để lấy hàm thuần)
//     tự chạy init() khi được import -> gắn nhầm nút/file-input của trang
//     khác rồi crash ở drop-zone/fv-results (không tồn tại trên 2 trang
//     này). Sửa: chỉ auto-init khi trang nạp file này làm script chính
//     (isOwnPage: có thẻ <script src$=file-validator-app.js>), + guard dz.
//     Ngoài ra js/model-metadata-app.js dùng biến vp chưa khai báo.
//  2) model-optimizer: js/glb-converter-app.js (dùng chung) gắn
//     $('btn-convert').onclick trong khi trang không có nút đó -> throw
//     ở init. Sửa: cùng cơ chế isOwnPage + guard mọi nút (on/onClick).
//  3) obj/stl-converter: 'Viewer is not defined' — init gán
//     ({ Viewer } = await import('./viewer.js')) mà không khai báo Viewer
//     (module strict -> ReferenceError). Sửa: khai báo let Viewer.
//  4) texture-atlas/texture-converter: cùng init dùng chung import trần
//     'three' trong khi 2 trang không có importmap -> 'Failed to resolve
//     module specifier three'. Sửa: isOwnPage (2 trang này không dùng
//     three — trích texture GLB bằng parse tay, không cần importmap).
//  5) Tràn ngang 634px ở 390px: .viewer-layout (290px 1fr 320px) trong
//     main.css khai báo SAU media query max-width:900px nên đè lại layout
//     1 cột. Sửa: override theo trang trong <style> của 7 file HTML.
//
// Writes test/test-fullsite-deadpages.json. Run: node test/test-fullsite-deadpages.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatBytes } from '../js/glb-converter-app.js';
import { detectFormat } from '../js/file-validator-app.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-fullsite-deadpages.json');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Trích thân hàm function/async function theo tên (đếm dấu ngoặc).
function fnBody(src, name) {
  const i = src.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
  if (i < 0) return '';
  const open = src.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(open, j + 1); }
  }
  return '';
}
// Mọi id mà JS trỏ tới qua $('...').
function dollarIds(src) {
  return [...new Set([...src.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]))];
}
// Mọi id có trong HTML.
function htmlIds(html) {
  return new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
}

// ---------- 1) HTML: mọi id mà app JS của trang trỏ tới đều tồn tại ----------
// Id được tạo động bằng innerHTML (không có sẵn trong HTML tĩnh) -> allowlist.
const DYNAMIC_IDS = new Set(['conv-out', 'meta-tree', 'btn-dl-atlas', 'btn-dl-map', 'btn-export-glb', 'btn-dl-blender-script', 'glb-plan-report', 'atlas-progress-slot', 'btn-download-zip', 'conv-progress-slot']);
const PAGE_APPS = {
  'tools/model-metadata.html': 'js/model-metadata-app.js',
  'tools/model-validator.html': 'js/model-validator-app.js',
  'tools/model-optimizer.html': 'js/model-optimizer-app.js',
  'tools/obj-converter.html': 'js/obj-converter-app.js',
  'tools/stl-converter.html': 'js/stl-converter-app.js',
  'tools/texture-atlas.html': 'js/texture-atlas-app.js',
  'tools/texture-converter.html': 'js/texture-converter-app.js',
  'tools/file-validator.html': 'js/file-validator-app.js',
  'tools/glb-converter.html': 'js/glb-converter-app.js',
};
console.log('=== 1) id mà app JS trỏ tới phải tồn tại trong HTML của trang ===');
for (const [page, js] of Object.entries(PAGE_APPS)) {
  const html = read(page), src = read(js);
  const ids = htmlIds(html);
  const missing = dollarIds(src).filter((id) => !ids.has(id) && !DYNAMIC_IDS.has(id));
  check(`${page}: mọi $('id') trong ${js} đều có trong HTML`, missing.length === 0, missing.length ? 'thiếu: ' + missing.join(', ') : `${dollarIds(src).length} id`);
}

// ---------- 2) Module dùng chung: chỉ auto-init khi là script chính ----------
// Trang khác chỉ import module để lấy hàm thuần; init của nó không được chạy.
console.log('\n=== 2) shared module: gate auto-init bằng isOwnPage() ===');
for (const [js, marker] of [
  ['js/glb-converter-app.js', 'glb-converter-app.js'],
  ['js/file-validator-app.js', 'file-validator-app.js'],
]) {
  const src = read(js);
  check(`${js}: có isOwnPage() kiểm thẻ script[src$="${marker}"]`,
    src.includes(`script[src$="${marker}"]`));
  check(`${js}: init chỉ chạy khi typeof document !== 'undefined' && isOwnPage()`,
    /if\s*\(typeof document !== 'undefined' && isOwnPage\(\)\)/.test(src));
  check(`${js}: không còn gọi init() vô điều kiện ở cuối module`,
    !/(^|\n)if \(typeof document !== 'undefined'\) \{\n\s*init\(\)/.test(src));
  const body = fnBody(src, 'init');
  const allThree = (src.match(/import\('three'\)/g) || []).length;
  const inInit = (body.match(/import\('three'\)/g) || []).length;
  check(`${js}: mọi import('three') đều nằm trong thân init (không import trần ở top-level)`, allThree === inInit, `${allThree} lần, ${inInit} trong init`);
}
// isOwnPage đúng theo từng trang: chỉ trang chính mới có thẻ script đó.
const ownPageHtml = {
  'js/glb-converter-app.js': ['tools/glb-converter.html'],
  'js/file-validator-app.js': ['tools/file-validator.html'],
};
for (const [js, pages] of Object.entries(ownPageHtml)) {
  for (const page of Object.keys(PAGE_APPS)) {
    const hasTag = read(page).includes(`src="../${js}"`);
    check(`${page}: ${hasTag ? 'CÓ' : 'KHÔNG'} thẻ script ${js} (isOwnPage ${hasTag ? 'true' : 'false'})`,
      hasTag === pages.includes(page));
  }
}

// ---------- 3) glb-converter init: không gắn nút trực tiếp (guard null) ----------
console.log('\n=== 3) glb-converter init: guard null mọi nút ===');
{
  const src = read('js/glb-converter-app.js');
  const body = fnBody(src, 'init');
  check('glb-converter init: không còn $(\'...\').onclick = trực tiếp',
    !/\$\('[^']+'\)\.onclick\s*=/.test(body));
  check('glb-converter init: không còn $(\'...\').addEventListener trực tiếp',
    !/\$\('[^']+'\)\.addEventListener/.test(body));
  check('glb-converter init: dùng helper on()/onClick() có guard null',
    body.includes('onClick(') && body.includes("on('file-input'"));
  check('glb-converter: có helper setDisabled() và dùng cho btn-convert/btn-download',
    src.includes('function setDisabled(') && !/\$\('btn-(convert|download)'\)\.disabled\s*=/.test(src));
  check('glb-converter: new Viewer chỉ khi viewport tồn tại',
    /const vpEl = \$\('viewport'\);\s*\n\s*if \(vpEl\) window\.__glbConvViewer = new Viewer\(vpEl\);/.test(src));
}

// ---------- 4) file-validator init: guard drop-zone ----------
console.log('\n=== 4) file-validator init: guard drop-zone ===');
{
  const src = read('js/file-validator-app.js');
  const body = fnBody(src, 'init');
  check('file-validator init: drop-zone chỉ gắn listener khi tồn tại (if (dz))',
    body.includes('if (dz) {') && !/(^|\n)\s*\['dragenter'/.test(body.replace(/if \(dz\) \{[\s\S]*?\n  \}/, '')));
}

// ---------- 5) obj/stl-converter: khai báo Viewer ----------
console.log('\n=== 5) obj/stl-converter: Viewer được khai báo ===');
for (const js of ['js/obj-converter-app.js', 'js/stl-converter-app.js']) {
  const src = read(js);
  check(`${js}: khai báo biến Viewer`, /\blet\b[^;]*\bViewer\b/.test(src));
  check(`${js}: init gán Viewer từ ./viewer.js`, src.includes("({ Viewer } = await import('./viewer.js'))"));
}

// ---------- 6) model-metadata: vp được khai báo ----------
console.log('\n=== 6) model-metadata: vp được khai báo + guard ===');
{
  const src = read('js/model-metadata-app.js');
  check('model-metadata-app.js: const vp = $(\'viewport\') trong init',
    src.includes("const vp = $('viewport');"));
  check('model-metadata-app.js: drag/drop chỉ gắn khi vp tồn tại',
    src.includes('if (vp) {'));
  const vSrc = read('js/model-validator-app.js');
  check('model-validator-app.js: drag/drop chỉ gắn khi vp tồn tại',
    vSrc.includes('if (vp) {'));
}

// ---------- 7) Layout 390px: override 1 cột <=900px trên 7 trang ----------
console.log('\n=== 7) layout: override viewer-layout 1 cột ở <=900px ===');
for (const page of Object.keys(PAGE_APPS).filter((p) => p !== 'tools/file-validator.html' && p !== 'tools/glb-converter.html')) {
  const html = read(page);
  check(`${page}: có override .layout.viewer-layout 1 cột trong @media (max-width: 900px)`,
    /@media \(max-width: 900px\) \{\s*\n\s*\.layout\.viewer-layout \{ grid-template-columns: 1fr; \}/.test(html));
}

// ---------- 8) Node import vẫn chạy (không document -> không init) ----------
console.log('\n=== 8) import Node vẫn chạy (hàm thuần không bị gate phá) ===');
check('glb-converter-app.js: formatBytes(1500) = "1.5 KB"', formatBytes(1500) === '1.5 KB');
{
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const det = detectFormat(png, 'a.png');
  check('file-validator-app.js: detectFormat nhận PNG từ magic bytes', det.format === 'png');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Nhóm deadpages: gate auto-init cho module dùng chung, guard null, khai báo Viewer, override layout 1 cột <=900px. Kiểm trình duyệt thật: probe ~/workspace/demo-game3d-fixall-test/deadpages/probe.mjs.',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
