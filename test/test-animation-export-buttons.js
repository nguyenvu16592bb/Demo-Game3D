// test-animation-export-buttons.js — 3 nút xuất mới (FBX / GLB tối ưu /
// FBX tối ưu) trên trang Animation (2026-12-01). Kiểm tĩnh (đọc file text,
// không cần DOM): HTML có đủ 3 nút + vùng báo cáo; app.js import đủ 2 module
// mới + có 3 handler + gating 3 nút trong renderSteps + ensureProgressBar
// với 3 key khác nhau + AbortController/cancel; i18n có đủ 3 key mới ở cả
// VI lẫn EN và 2 key cũ đã đổi giá trị (không còn chữ "không xuất được").
// Run: node test/test-animation-export-buttons.js   (exit 0 khi pass)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import { I18N } from '../js/i18n.js';
// js/export-fbx.js / js/export-optimized.js import bare 'three' (trực tiếp
// hoặc qua js/export.js) — resolve qua repo hooks; import PHẢI dynamic
// (cùng mẫu test-export-metre.js / test-auto-rig-smoke.js).
register('./three-resolve-hook.mjs', import.meta.url);
register('./three-addons-hook.mjs', import.meta.url);
const { exportCharacterFBX } = await import('../js/export-fbx.js');
const { exportOptimized } = await import('../js/export-optimized.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'tools', 'animation.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const i18nJs = fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8');
let pass = 0, fail = 0; const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const count = (s, sub) => s.split(sub).length - 1;

// ---- 1. HTML: 3 nút, id duy nhất, đúng data-i18n, đúng thứ tự ----
for (const [id, key] of [
  ['btn-export-fbx', 'animExportFbx'],
  ['btn-export-glb-opt', 'animExportGlbOpt'],
  ['btn-export-fbx-opt', 'animExportFbxOpt'],
]) {
  check(`html: #${id} đúng 1 lần`, count(html, `id="${id}"`) === 1);
  check(`html: #${id} có data-i18n="${key}"`, html.includes(`id="${id}"`) && new RegExp(`id="${id}"[^>]*data-i18n="${key}"`).test(html));
}
{
  const iManifest = html.indexOf('id="btn-export-manifest"');
  const iFbx = html.indexOf('id="btn-export-fbx"');
  const iGlbOpt = html.indexOf('id="btn-export-glb-opt"');
  const iFbxOpt = html.indexOf('id="btn-export-fbx-opt"');
  check('html: 3 nút mới nằm sau #btn-export-manifest', iManifest > -1 && iManifest < iFbx && iFbx < iGlbOpt && iGlbOpt < iFbxOpt);
  // Cùng div.actions với nút manifest: chưa đóng </div> giữa manifest và nút FBX tối ưu.
  const actionsClose = html.indexOf('</div>', iManifest);
  check('html: 3 nút mới cùng div.actions với nút manifest', actionsClose > iFbxOpt);
  check('html: nhãn phụ (data-sub/title) có trên 3 nút', ['btn-export-fbx', 'btn-export-glb-opt', 'btn-export-fbx-opt']
    .every((id) => new RegExp(`id="${id}"[^>]*data-sub="[^"]+"`).test(html)));
}
check('html: vùng #export-opt-report ngay dưới .actions (trước ghi chú fbx.exportNote)',
  html.includes('id="export-opt-report"') &&
  html.indexOf('id="export-opt-report"') > html.indexOf('id="btn-export-fbx-opt"') &&
  html.indexOf('id="export-opt-report"') < html.indexOf('data-i18n="fbx.exportNote"'));
check('html: fallback fbx.exportNote đã đổi (không còn "không xuất được")',
  !/không xuất được FBX trực tiếp/.test(html.slice(html.indexOf('data-i18n="fbx.exportNote"') - 200, html.indexOf('data-i18n="fbx.exportNote"') + 200)));
check('html: fallback exportPresetHint đã đổi (không còn "không xuất được")',
  !/không xuất được trong trình duyệt/.test(html.slice(html.indexOf('data-i18n="exportPresetHint"') - 200, html.indexOf('data-i18n="exportPresetHint"') + 200)));
check('html: không trùng id nút xuất', (() => {
  const ids = [...html.matchAll(/id="(btn-export-[a-z-]+)"/g)].map((m) => m[1]);
  return new Set(ids).size === ids.length && ids.length >= 5;
})());

// ---- 2. app.js: import 2 module mới + runSteps ----
check('app.js: import exportCharacterFBX từ ./export-fbx.js',
  /import\s*\{\s*exportCharacterFBX\s*\}\s*from\s*['"]\.\/export-fbx\.js['"]/.test(appJs));
check('app.js: import exportOptimized từ ./export-optimized.js',
  /import\s*\{\s*exportOptimized\s*\}\s*from\s*['"]\.\/export-optimized\.js['"]/.test(appJs));
check('app.js: import runSteps từ ./autogen-progress.js',
  /import\s*\{\s*runSteps\s*\}\s*from\s*['"]\.\/autogen-progress\.js['"]/.test(appJs));
  check('module: exportCharacterFBX là function', typeof exportCharacterFBX === 'function');
check('module: exportOptimized là function', typeof exportOptimized === 'function');

// ---- 3. app.js: 3 handler, không đụng handler cũ ----
for (const fn of ['onExportFBX', 'onExportGLBOptimized', 'onExportFBXOptimized']) {
  check(`app.js: có handler ${fn}`, new RegExp(`(async )?function ${fn}\\b`).test(appJs));
}
check('app.js: onExportGLB cũ không đổi (vẫn gọi exportCharacterGLB)',
  appJs.includes('exportCharacterGLB(characterObj, pcs, roleMap)'));
check('app.js: 3 nút mới được gán onclick',
  appJs.includes("$('btn-export-fbx').onclick = onExportFBX") &&
  appJs.includes("$('btn-export-glb-opt').onclick = onExportGLBOptimized") &&
  appJs.includes("$('btn-export-fbx-opt').onclick = onExportFBXOptimized"));
{
  // Vùng handler mới: từ đầu mục FBX / optimized tới onExportManifest
  // (bao gồm helper exportableSelection/exportManifestFor + 3 handler).
  const region = appJs.slice(appJs.indexOf('// ---------- FBX / optimized exports ----------'), appJs.indexOf('function onExportManifest'));
  check('handler mới: lấy ids/pcs/roleMap như onExportGLB (qua exportableSelection)',
    region.includes('function exportableSelection()') &&
    region.includes('exportableClips(state.retargetResults, state.acceptedClipIds)') &&
    region.includes("resolveClip(null, id)?.procClip") &&
    region.includes('state.mapping ? state.mapping.map : {}') &&
    region.includes('const sel = exportableSelection();'));
  check('handler mới: gọi exportCharacterFBX + exportOptimized',
    region.includes('exportCharacterFBX(characterObj, sel.pcs, sel.roleMap') &&
    region.includes('exportOptimized({'));
  check('handler mới: tên file tải -animated.fbx / -optimized.glb / -optimized.fbx',
    region.includes('`${exportBaseName()}-animated.fbx`') &&
    region.includes('`${exportBaseName()}-optimized.${format}`'));
  check('handler mới: cập nhật state.exportManifest như onExportGLB (kèm nhãn format, mục 7)',
    region.includes("exportManifestFor(sel.ids, 'FBX (mesh + skin + skeleton + animations)')") &&
    region.includes('function exportManifestFor(ids, formatLabel)') &&
    region.includes('buildManifest({ character: state.character, pack: getPack(state.selectedPackId), clipIds: ids, excluded: exportExcludedList(ids), format: formatLabel })'));
  check('handler mới: render báo cáo tối ưu vào #export-opt-report',
    region.includes("renderOptReport(result.report)") && region.includes("$('export-opt-report')") &&
    region.includes('report.bytesBefore') && region.includes('report.bytesAfter') &&
    region.includes('report.savedPct') && region.includes('report.maxDeviationDeg') &&
    region.includes('report.fallback'));
}

// ---- 4. app.js: gating 3 nút trong renderSteps ----
{
  const rs = appJs.slice(appJs.indexOf('function renderSteps()'), appJs.indexOf('function renderStatus()'));
  for (const id of ['btn-export-fbx', 'btn-export-glb-opt', 'btn-export-fbx-opt']) {
    check(`gating: renderSteps khóa #${id} khi chưa có clip chấp nhận`,
      rs.includes(`$('${id}').disabled = state.acceptedClipIds.size === 0;`));
  }
  check('gating: nút cũ #btn-export-glb vẫn giữ điều kiện cũ', rs.includes("$('btn-export-glb').disabled = state.acceptedClipIds.size === 0;"));
  check('gating: title khi khóa ghi rõ lý do "Chưa có clip đã chấp nhận"',
    rs.includes('Chưa có clip đã chấp nhận — Apply + Accept clip trước'));
}

// ---- 5. app.js: ensureProgressBar 3 key + AbortController + cancel ----
check('progress: ensureProgressBar(\'export-fbx\')', appJs.includes(`ensureProgressBar('export-fbx'`));
check('progress: 2 key tối ưu qua biến key (export-glb-opt / export-fbx-opt)',
  appJs.includes(`const key = isFbx ? 'export-fbx-opt' : 'export-glb-opt';`) &&
  appJs.includes('ensureProgressBar(key, $(btnId)'));
{
  const region = appJs.slice(appJs.indexOf('// ---------- FBX / optimized exports ----------'), appJs.indexOf('function onExportManifest'));
  check('progress: AbortController riêng cho onExportFBX và onExportOptimized (2 handler chạy)',
    (region.match(/new AbortController\(\)/g) || []).length === 2);
  check('progress: bar.onCancel nối vào controller.abort()', region.includes('bar.onCancel = () => controller.abort();'));
  check('progress: runSteps nhận bar + signal', region.includes("], { bar, signal: controller.signal })"));
  check('progress: cancellable:true trên cả 3 bar (1 literal + 1 qua biến key)',
    region.includes("ensureProgressBar('export-fbx', $('btn-export-fbx'), { cancellable: true })") &&
    region.includes('ensureProgressBar(key, $(btnId), { cancellable: true })'));
  check('progress: hủy thì toast Đã hủy + KHÔNG tải file (return trước downloadBlob)',
    region.includes("if (out.cancelled) { toast(t(lang(), 'agsCancelled')); return; }"));
}

// ---- 6. i18n: 3 key mới VI+EN, 2 key cũ đã đổi giá trị ----
check('i18n VI: animExportFbx = Xuất FBX', I18N.vi.animExportFbx === 'Xuất FBX');
check('i18n VI: animExportGlbOpt = Xuất GLB tối ưu', I18N.vi.animExportGlbOpt === 'Xuất GLB tối ưu');
check('i18n VI: animExportFbxOpt = Xuất FBX tối ưu', I18N.vi.animExportFbxOpt === 'Xuất FBX tối ưu');
check('i18n EN: animExportFbx = Export FBX', I18N.en.animExportFbx === 'Export FBX');
check('i18n EN: animExportGlbOpt = Export optimized GLB', I18N.en.animExportGlbOpt === 'Export optimized GLB');
check('i18n EN: animExportFbxOpt = Export optimized FBX', I18N.en.animExportFbxOpt === 'Export optimized FBX');
check('i18n VI: fbx.exportNote mới (FBX xuất trực tiếp, không còn "không xuất")',
  I18N.vi['fbx.exportNote'].includes('FBX xuất trực tiếp') && !I18N.vi['fbx.exportNote'].includes('không xuất'));
check('i18n EN: fbx.exportNote mới (không còn "cannot export")',
  I18N.en['fbx.exportNote'].includes('exports directly') && !I18N.en['fbx.exportNote'].includes('cannot export'));
check('i18n VI: exportPresetHint mới (GLB/FBX giữ tên, không còn "không xuất được")',
  I18N.vi.exportPresetHint.includes('GLB/FBX giữ tên xương gốc') && !I18N.vi.exportPresetHint.includes('không xuất được'));
check('i18n EN: exportPresetHint mới (không còn "cannot be exported")',
  I18N.en.exportPresetHint.includes('GLB/FBX keep') && !I18N.en.exportPresetHint.includes('cannot be exported'));

// ---- 7. Manifest: format đúng loại file đã xuất (không ghi GLB sau khi xuất FBX) ----
{
  const { buildManifest } = await import('../js/export.js');
  const mDefault = buildManifest({ character: null, pack: null, clipIds: [], excluded: [] });
  check('manifest: mặc định vẫn là GLB (caller cũ không đổi)',
    mDefault.format === 'GLB (mesh + materials + skin + skeleton + animations)', mDefault.format);
  const mFbx = buildManifest({ character: null, pack: null, clipIds: [], excluded: [], format: 'FBX (mesh + skin + skeleton + animations)' });
  check('manifest: format FBX truyền vào được giữ nguyên',
    mFbx.format === 'FBX (mesh + skin + skeleton + animations)', mFbx.format);
  check('manifest: onExportFBX truyền nhãn FBX cho exportManifestFor',
    appJs.includes("exportManifestFor(sel.ids, 'FBX (mesh + skin + skeleton + animations)')"));
  check('manifest: onExportOptimized truyền nhãn theo format (FBX tối ưu / GLB tối ưu)',
    appJs.includes("'FBX (optimized; mesh + skin + skeleton + animations)'") &&
    appJs.includes("'GLB (optimized; mesh + materials + skin + skeleton + animations)'"));
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
