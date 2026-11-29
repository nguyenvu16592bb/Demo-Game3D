// test-i18n-retopo-viewer.js — kiểm chứng sửa lỗi lẫn lộn ngôn ngữ trên 2 trang:
// Retopology (tools/retopology.html + js/retopology-app.js) và Trình xem 3D
// (tools/3d-viewer.html + js/viewer-exact.js). User báo ở chế độ tiếng Việt
// 2 trang hiển thị lẫn lộn tiếng Anh (nút "Import Model", "Front/Back/...",
// tiêu đề "Camera", "Wireframe", "RETOPOLOGY", ...).
// Assert:
//  (a) mọi key mà 2 trang dùng (data-i18n / -ph / -title / -aria trong HTML,
//      t(lang, '...') trong 2 file app) đều có đủ cả VI lẫn EN, không rỗng;
//  (b) giá trị VI của các key đã sửa đúng tiếng Việt (assert từng chuỗi),
//      và mọi key dùng ở 2 trang mà VI == EN đều nằm trong danh sách cho
//      phép: tên tool (LOD/Retopology/Texture) + retopoReadyStatus
//      ("Ready to optimize." — trang thật cũng hiển thị đúng chuỗi tiếng Anh
//      này ngay cả trên /vi/, xem docs/TOOLS-ROUND4-M5.md, giữ nguyên);
//  (c) giá trị EN của các key 2 trang dùng không còn dấu tiếng Việt;
//  (d) HTML của 2 trang không còn text cứng tiếng Anh ngoài danh sách cho
//      phép (tên riêng/định dạng file: GLB, glTF, FBX, QuadriFlow, OpenVDB,
//      Demo-Game3D, 3DLabTools, UV, FOV; tag "Viewer"/"Alpha" theo quy ước
//      của trang thật; thuật ngữ đo lường point-to-triangle/Hausdorff-ish,
//      edge-collapse trong câu giải thích);
//  (e) applyI18n dịch được [data-i18n-aria] (mới thêm cho aria-label);
//  (f) không còn hằng số LOGIN_MSG / chuỗi 'Import Model' cứng trong
//      js/viewer-exact.js (đã đổi sang t(lang, 'vxLoginAgain')).
// Run: node test/test-i18n-retopo-viewer.js   (writes
// test/test-i18n-retopo-viewer.json; run twice)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { I18N, applyI18n } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-i18n-retopo-viewer.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const VI_RE = /[à-ỹđĐ]/;

const HTML_FILES = ['tools/retopology.html', 'tools/3d-viewer.html'];
const APP_FILES = ['js/retopology-app.js', 'js/viewer-exact.js'];

// ---------- collect keys used by the 2 pages ----------
function keysFromHtml(src) {
  const out = new Set();
  for (const attr of ['data-i18n', 'data-i18n-ph', 'data-i18n-title', 'data-i18n-aria']) {
    for (const m of src.matchAll(new RegExp(`${attr}="([^"]+)"`, 'g'))) out.add(m[1]);
  }
  return out;
}
function keysFromJs(src) {
  const out = new Set();
  for (const m of src.matchAll(/\bt\(\s*lang\s*,\s*'([^']+)'/g)) out.add(m[1]);
  return out;
}
const used = new Set();
for (const f of HTML_FILES) for (const k of keysFromHtml(readSrc(f))) used.add(k);
for (const f of APP_FILES) for (const k of keysFromJs(readSrc(f))) used.add(k);

// ---------- (a) dict parity for the used keys ----------
let missing = 0, empty = 0;
for (const k of used) {
  if (!(k in I18N.vi) || !(k in I18N.en)) missing++;
  else if (typeof I18N.vi[k] !== 'string' || I18N.vi[k].length === 0) empty++;
  else if (typeof I18N.en[k] !== 'string' || I18N.en[k].length === 0) empty++;
}
check('dict: every key used by the 2 pages exists in VI+EN', missing === 0, `${missing} missing of ${used.size}`);
check('dict: no empty values among used keys', empty === 0, `${empty} empty`);

// ---------- (b) exact VI values for the fixed keys ----------
const VI_EXPECTED = {
  retopoImport: 'Nhập mô hình',
  retopoStep1: '1. Nhập GLB/FBX',
  retopoPreviewWireframe: 'Lưới dây',
  retopoPanelTitle: 'DỰNG LẠI LƯỚI',
  retopoResultsTris: 'Tam giác: {a} → {b} (≈ {q} quad, mục tiêu {t})',
  retopoResultsVerts: 'Đỉnh: {a} → {b} · lượt gộp cạnh: {c} · {s}s',
  retopoSourceLine1: '{size} KB · {meshes} lưới · {tris} tam giác · {verts} đỉnh',
  retopoSourceLine2: 'Cao {h} m · {bones} xương (rig không được giữ lại khi remesh)',
  retopoWhat4: 'Xem trước kết quả — so sánh Gốc / Kết quả / Lưới dây, kiểm tra lệch hình dạng rồi mới xuất GLB.',
  vxImport: 'Nhập mô hình',
  vxCameraHeading: 'Máy ảnh',
  vxCamPresetNote: 'Máy ảnh cài sẵn',
  vxCamFront: 'Trước',
  vxCamBack: 'Sau',
  vxCamLeft: 'Trái',
  vxCamRight: 'Phải',
  vxCamTop: 'Trên',
  vxCamBottom: 'Dưới',
  vxCamIso: 'Phối cảnh',
  vxLoginAgain: 'Vui lòng đăng nhập lại',
  vxAriaTools: 'Công cụ',
  vxAriaScene: 'Cảnh',
  vxAriaNavMode: 'Chế độ điều hướng',
  vxAriaAnim: 'Hoạt ảnh',
  vxAriaModel: 'Mô hình',
};
for (const [k, v] of Object.entries(VI_EXPECTED)) {
  check(`VI: ${k} = ${JSON.stringify(v)}`, I18N.vi[k] === v, `got ${JSON.stringify(I18N.vi[k])}`);
}
check('VI: vxModelStats uses "Đã rig:"', I18N.vi.vxModelStats.includes('Đã rig:') && !I18N.vi.vxModelStats.includes('Rigged:'), I18N.vi.vxModelStats);
const EN_EXPECTED = {
  retopoPreviewWireframe: 'Wireframe',
  retopoPanelTitle: 'RETOPOLOGY',
  vxCamFront: 'Front',
  vxCamBack: 'Back',
  vxCamLeft: 'Left',
  vxCamRight: 'Right',
  vxCamTop: 'Top',
  vxCamBottom: 'Bottom',
  vxCamIso: 'Iso',
  vxLoginAgain: 'Please log in again',
  vxAriaTools: 'Tools',
  vxAriaScene: 'Scene',
  vxAriaNavMode: 'Navigation mode',
  vxAriaAnim: 'Animation',
  vxAriaModel: 'Model',
};
for (const [k, v] of Object.entries(EN_EXPECTED)) {
  check(`EN: ${k} = ${JSON.stringify(v)}`, I18N.en[k] === v, `got ${JSON.stringify(I18N.en[k])}`);
}
// VI == EN only where allowed (proper tool names + the real site's English
// "Ready to optimize." status, kept intentionally — see docs/TOOLS-ROUND4-M5.md).
const ALLOW_SAME = new Set(['navLod', 'navRetopo', 'navTexture', 'retopoReadyStatus']);
const sameNotAllowed = [...used].filter((k) => I18N.vi[k] === I18N.en[k] && !ALLOW_SAME.has(k));
check('VI==EN only for allowed keys (tool names + retopoReadyStatus)', sameNotAllowed.length === 0, sameNotAllowed.join(', '));

// ---------- (c) no Vietnamese diacritics in EN values ----------
const enDiacritic = [...used].filter((k) => VI_RE.test(I18N.en[k] || ''));
check('EN values have no Vietnamese diacritics', enDiacritic.length === 0, enDiacritic.join(', '));

// ---------- (d) no hardcoded English visible text in the 2 HTML files ----------
// Strip tags (attributes gone with them) so only visible text nodes remain;
// then look for whole-word English UI phrases. Allowed leftovers: proper
// nouns / file formats / the real site's tag convention ("Viewer", "Alpha")
// and measurement jargon inside explanatory sentences.
const DENY_TEXT = [
  'Import Model', 'Wireframe', 'Camera', 'Front', 'Back', 'Left', 'Right',
  'Top', 'Bottom', 'Iso', 'RETOPOLOGY', 'Ready to optimize.',
  'Please log in again', 'Original', 'Result', 'Preview:', 'Upload',
  'Sign in', 'My models', 'Account', 'Save',
];
for (const f of HTML_FILES) {
  const text = readSrc(f).replace(/<[^>]*>/g, ' ');
  const hits = DENY_TEXT.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
  check(`HTML: no hardcoded English UI text in ${f}`, hits.length === 0, hits.join(', '));
  // The fixed buttons must carry data-i18n (so EN mode still works).
  if (f === 'tools/retopology.html') {
    check('HTML retopo: preview-wireframe has data-i18n', /id="preview-wireframe"[^>]*data-i18n="retopoPreviewWireframe"/.test(readSrc(f)));
    check('HTML retopo: panel title has data-i18n', /data-i18n="retopoPanelTitle">DỰNG LẠI LƯỚI</.test(readSrc(f)));
  }
  if (f === 'tools/3d-viewer.html') {
    for (const [cam, key] of [['front', 'vxCamFront'], ['back', 'vxCamBack'], ['left', 'vxCamLeft'], ['right', 'vxCamRight'], ['top', 'vxCamTop'], ['bottom', 'vxCamBottom'], ['iso', 'vxCamIso']]) {
      check(`HTML viewer: cam ${cam} has data-i18n ${key}`, new RegExp(`data-vx-cam="${cam}"[^>]*data-i18n="${key}"`).test(readSrc(f)));
    }
    for (const key of ['vxAriaTools', 'vxAriaScene', 'vxAriaNavMode', 'vxAriaAnim', 'vxAriaModel']) {
      check(`HTML viewer: data-i18n-aria ${key} present`, readSrc(f).includes(`data-i18n-aria="${key}"`));
    }
  }
}

// ---------- (e) applyI18n translates [data-i18n-aria] ----------
{
  const ariaEl = { dataset: { i18nAria: 'vxAriaTools' }, ariaLabel: '', setAttribute(n, v) { if (n === 'aria-label') this.ariaLabel = v; } };
  const root = {
    querySelectorAll: (sel) => (sel === '[data-i18n-aria]' ? [ariaEl] : []),
    documentElement: {},
  };
  applyI18n('en', root);
  check('applyI18n EN sets aria-label', ariaEl.ariaLabel === 'Tools', ariaEl.ariaLabel);
  applyI18n('vi', root);
  check('applyI18n VI restores aria-label', ariaEl.ariaLabel === 'Công cụ', ariaEl.ariaLabel);
}

// ---------- (f) no hardcoded login/Import strings left in viewer-exact.js ----------
{
  const js = readSrc('js/viewer-exact.js');
  check('viewer-exact.js: no LOGIN_MSG const left', !js.includes('LOGIN_MSG'));
  check('viewer-exact.js: no hardcoded "Please log in again"', !js.includes('Please log in again'));
  check('viewer-exact.js: login toast uses vxLoginAgain', js.includes("t(lang, 'vxLoginAgain')"));
  check('viewer-exact.js: no hardcoded "Import Model"', !js.includes('Import Model'));
  const rjs = readSrc('js/retopology-app.js');
  check('retopology-app.js: no hardcoded "Import Model"', !rjs.includes('Import Model'));
}

// ---------- summary ----------
const result = { pass, fail, failures, usedKeys: used.size };
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====  (${used.size} keys used by the 2 pages)`);
if (fail) { console.log('Failures:', failures.join(' | ')); process.exitCode = 1; }
