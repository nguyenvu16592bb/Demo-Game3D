// test-i18n.js — kiểm chứng dịch EN thật (vòng 4 — M5).
// (a) mọi key trong data-i18n / data-i18n-ph / data-i18n-title của mọi file
//     HTML đều có đủ cả VI lẫn EN trong dictionary;
// (b) mọi key trong dictionary đều có đủ cả 2 ngôn ngữ, không key rỗng;
// (c) không còn chuỗi "đang làm dở" / "Bản clone demo — giao diện tiếng Việt"
//     trong js/ + tools/ + index.html;
// (d) mỗi trang tool ở chế độ EN không còn nhãn tiếng Việt cứng ở các thành
//     phần chính — quét các file app: chuỗi literal tiếng Việt trong code
//     render phải đi qua t() (xem WHITELIST bên dưới).
// Ngoài ra: applyI18n trên DOM giả, các hàm dịch số liệu đo (analyzer /
// clean-plan), t() nội suy + fallback VI, và giá trị VI của cảnh báo
// file-rigged trong dictionary phải khớp hằng số js/skinned.js.
// Run: node test/test-i18n.js   (writes test/test-i18n.json; run twice)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  I18N, t, applyI18n, getLang, setLang,
  translateAnalyzerVerdict, translateAnalyzerProfileNote,
  translateAnalyzerCheckLabel, translateAnalyzerDetail, translateAnalyzerIssue,
  translateCleanPlanRow,
} from '../js/i18n.js';
import {
  LOD_RIGGED_WARNING, TEXTURE_RIGGED_WARNING,
  RETOPOLOGY_RIGGED_WARNING, RETOPOLOGY_READY_STATUS,
} from '../js/skinned.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-i18n.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const VI_RE = /[à-ỹđĐ]/;

// ---------- (b) dictionary parity ----------
const viKeys = Object.keys(I18N.vi);
const enKeys = Object.keys(I18N.en);
const keyCount = viKeys.length;
check('dict: VI and EN have the same key count', viKeys.length === enKeys.length, `${viKeys.length} vs ${enKeys.length}`);
let missingEn = 0, missingVi = 0, empty = 0;
for (const k of viKeys) {
  if (!(k in I18N.en)) missingEn++;
  else if (typeof I18N.en[k] !== 'string' || I18N.en[k].length === 0) empty++;
  if (typeof I18N.vi[k] !== 'string' || I18N.vi[k].length === 0) empty++;
}
for (const k of enKeys) if (!(k in I18N.vi)) missingVi++;
check('dict: every VI key has an EN value', missingEn === 0, `${missingEn} missing`);
check('dict: every EN key has a VI value', missingVi === 0, `${missingVi} missing`);
check('dict: no empty values', empty === 0, `${empty} empty`);

// ---------- (a) HTML data-i18n keys exist in the dictionary ----------
const HTML_FILES = [
  'index.html',
  'tools/animation.html', 'tools/3d-viewer.html', 'tools/analyzer.html',
  'tools/mesh-cleaner.html', 'tools/retopology.html', 'tools/lod.html',
  'tools/texture.html',
];
let htmlKeyCount = 0;
const htmlKeyByFile = {};
for (const f of HTML_FILES) {
  const html = readSrc(f);
  const keys = new Set();
  for (const m of html.matchAll(/data-i18n="(.*?)"/g)) keys.add(m[1]);
  for (const m of html.matchAll(/data-i18n-ph="(.*?)"/g)) keys.add(m[1]);
  for (const m of html.matchAll(/data-i18n-title="(.*?)"/g)) keys.add(m[1]);
  htmlKeyByFile[f] = [...keys];
  htmlKeyCount += keys.size;
  let missing = [];
  for (const k of keys) {
    if (!(k in I18N.vi) || !(k in I18N.en)) missing.push(k);
  }
  check(`html keys exist: ${f}`, missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${keys.size} keys`);
}
check('html: at least one data-i18n key per page', HTML_FILES.every((f) => htmlKeyByFile[f].length > 0));

// ---------- (c) no "đang làm dở" / "giao diện tiếng Việt" left ----------
const scanDirs = ['js', 'tools'];
let badFiles = [];
const checkText = (rel, text) => {
  if (text.includes('đang làm dở') || text.includes('Bản clone demo — giao diện tiếng Việt')) badFiles.push(rel);
};
for (const d of scanDirs) {
  for (const f of fs.readdirSync(path.join(ROOT, d))) {
    if (!/\.(js|html)$/.test(f)) continue;
    checkText(`${d}/${f}`, readSrc(`${d}/${f}`));
  }
}
checkText('index.html', readSrc('index.html'));
check('no "đang làm dở" / "giao diện tiếng Việt" in js/ + tools/ + index.html', badFiles.length === 0, badFiles.join(', '));

// ---------- (d) no hard Vietnamese literals in app render code ----------
// Whitelist — every entry is a literal that MUST stay Vietnamese, with the
// reason. Anything else containing [à-ỹđĐ] in a string literal fails.
//  * viewer-exact.js — annotationLabel() return value: pinned by
//    test-viewer-exact.js (annotationLabel(1) === 'Chú thích 1'). The UI
//    itself does NOT call it; labels go through t(lang, 'vxNoteLabel').
//  * analyzer-app.js — `sel.verdict === 'Sẵn sàng'`: a DATA match against
//    the VI verdict value returned by js/analyzer.js (its tests pin the VI
//    value), not a displayed string. Display goes through
//    translateAnalyzerVerdict().
const WHITELIST = [
  // Bodies are compared AFTER the tokenizer strips ${...} spans and quotes.
  { file: 'js/viewer-exact.js', contains: 'Chú thích', reason: 'annotationLabel() pinned by test-viewer-exact.js' },
  { file: 'js/analyzer-app.js', contains: 'Sẵn sàng', reason: 'data match vs js/analyzer.js VI verdict, not display' },
];
// Tokenizer: extract string-literal bodies (', ", `), skipping ${...} spans
// inside template literals (with brace nesting), so interpolation code is
// not mistaken for display text.
function stringLiterals(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch !== "'" && ch !== '"' && ch !== '`') { i++; continue; }
    const q = ch;
    i++;
    let body = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (q === '`' && c === '$' && src[i + 1] === '{') {
        // skip one ${...} span, counting nested braces
        let depth = 1;
        i += 2;
        while (i < src.length && depth > 0) {
          if (src[i] === '{') depth++;
          else if (src[i] === '}') depth--;
          i++;
        }
        continue;
      }
      if (c === q) { i++; break; }
      if ((q === "'" || q === '"') && c === '\n') break; // unterminated, bail
      body += c;
      i++;
    }
    out.push(body);
  }
  return out;
}
function stripComments(src) {
  return src.replace(/\/\/[^\n]*/g, '').replace(/\/\*.*?\*\//gs, '');
}
const APP_FILES = [
  'js/app.js', 'js/viewer-exact.js', 'js/analyzer-app.js', 'js/cleaner-app.js',
  'js/lod-app.js', 'js/retopology-app.js', 'js/texture-app.js', 'js/home.js',
];
for (const f of APP_FILES) {
  const src = stripComments(readSrc(f));
  const lits = stringLiterals(src);
  const flagged = lits.filter((l) => VI_RE.test(l));
  const unlisted = flagged.filter((l) => !WHITELIST.some((w) => w.file === f && l.includes(w.contains)));
  const listed = flagged.length - unlisted.length;
  check(`no hard VI literals: ${f}`, unlisted.length === 0,
    unlisted.length ? `flagged: ${unlisted.map((l) => l.slice(0, 60)).join(' | ')}` : `${lits.length} literals, ${listed} whitelisted`);
}

// ---------- rigged-file warnings: dict VI must equal skinned.js constants ----------
check('lodRiggedWarning VI == LOD_RIGGED_WARNING', I18N.vi.lodRiggedWarning === LOD_RIGGED_WARNING);
check('texRiggedWarning VI == TEXTURE_RIGGED_WARNING', I18N.vi.texRiggedWarning === TEXTURE_RIGGED_WARNING);
check('retopoRiggedWarning VI == RETOPOLOGY_RIGGED_WARNING', I18N.vi.retopoRiggedWarning === RETOPOLOGY_RIGGED_WARNING);
check('retopoReadyStatus == RETOPOLOGY_READY_STATUS', I18N.vi.retopoReadyStatus === RETOPOLOGY_READY_STATUS && I18N.en.retopoReadyStatus === RETOPOLOGY_READY_STATUS);

// ---------- t() interpolation + fallback ----------
check('t() interpolates {name}', t('en', 'lodLoaded', { name: 'a.glb' }) === 'Loaded: a.glb');
check('t() falls back to VI for unknown lang', t('xx', 'lodLoaded', { name: 'a.glb' }) === 'Đã tải: a.glb');
I18N.vi.__m5_tmp__ = 'Tạm';
check('t() falls back to VI for a key missing in EN', t('en', '__m5_tmp__') === 'Tạm');
delete I18N.vi.__m5_tmp__;
check('t() returns the key for unknown keys', t('en', '__no_such_key__') === '__no_such_key__');
check('getLang() is vi under Node (no localStorage)', getLang() === 'vi');
check('setLang("en") returns en', setLang('en') === 'en');
check('setLang("xx") normalizes to vi', setLang('xx') === 'vi');

// ---------- applyI18n on a fake DOM ----------
function fakeEl(attrs) {
  return { dataset: attrs, textContent: '', placeholder: '', title: '' };
}
{
  const textEl = fakeEl({ i18n: 'homeHeroTitle' });
  const phEl = fakeEl({ i18nPh: 'searchAnims' });
  const titleEl = fakeEl({ i18nTitle: 'vxWhatBtn' });
  const root = {
    querySelectorAll: (sel) => (sel === '[data-i18n]' ? [textEl] : sel === '[data-i18n-ph]' ? [phEl] : sel === '[data-i18n-title]' ? [titleEl] : []),
    documentElement: {},
  };
  applyI18n('en', root);
  check('applyI18n EN sets textContent', textEl.textContent === I18N.en.homeHeroTitle);
  check('applyI18n EN sets placeholder', phEl.placeholder === I18N.en.searchAnims);
  check('applyI18n EN sets title', titleEl.title === I18N.en.vxWhatBtn);
  check('applyI18n sets <html lang>', root.documentElement.lang === 'en');
  applyI18n('vi', root);
  check('applyI18n VI restores textContent', textEl.textContent === I18N.vi.homeHeroTitle);
  check('applyI18n with no DOM does not throw', (() => { applyI18n('en', null); return true; })());
}

// ---------- measurement-data translators (EN output has no Vietnamese) ----------
check('translateAnalyzerVerdict EN', translateAnalyzerVerdict('Sẵn sàng', 'en') === 'Ready');
check('translateAnalyzerVerdict VI passthrough', translateAnalyzerVerdict('Sẵn sàng', 'vi') === 'Sẵn sàng');
check('translateAnalyzerProfileNote EN', translateAnalyzerProfileNote('Ngân sách cho web: tris / kích thước texture / dung lượng file.', 'en') === 'Web budget: tris / texture size / file size.');
check('translateAnalyzerCheckLabel EN', translateAnalyzerCheckLabel('Chân chạm đất', 'en') === 'Feet on ground');
{
  const sample = '1,249 / ngân sách 100,000 · 12 xương, 1 skinned mesh — CHƯA đo topology (thiếu index buffer), điểm thô từ số đếm';
  const en = translateAnalyzerDetail(sample, 'en');
  check('translateAnalyzerDetail EN has no VI chars', !VI_RE.test(en), en);
}
{
  const issue = { code: 'FEW_BONES', text: 'Chỉ có 7 xương — rig có thể thiếu tay/chân (chuẩn tối thiểu ~15 xương).' };
  const en = translateAnalyzerIssue(issue, 'en');
  check('translateAnalyzerIssue FEW_BONES EN', en === 'Only 7 bones — the rig may be missing arms/legs (minimum standard ~15 bones).', en);
  check('translateAnalyzerIssue VI passthrough', translateAnalyzerIssue(issue, 'vi') === issue.text);
}
{
  const row = translateCleanPlanRow({ id: 'duplicates', count: 5 }, 'en');
  check('translateCleanPlanRow duplicates EN', row.label === 'Duplicate positions (INFO)' && !VI_RE.test(row.label + row.action), row.label);
  const row2 = translateCleanPlanRow({ id: 'smallComponents', count: 3 }, 'en');
  check('translateCleanPlanRow smallComponents EN has no VI chars', !VI_RE.test(row2.label + row2.action), row2.label);
}

// ---------- summary ----------
const result = {
  pass, fail, failures,
  keys: keyCount, htmlKeys: htmlKeyCount,
  files: [...HTML_FILES, ...APP_FILES, 'js/i18n.js', 'js/skinned.js'],
};
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====  (${keyCount} dict keys, ${htmlKeyCount} HTML data-i18n keys)`);
if (fail) { console.log('Failures:', failures.join(' | ')); process.exitCode = 1; }
