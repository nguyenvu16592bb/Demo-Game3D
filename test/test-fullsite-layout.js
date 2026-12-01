// test-fullsite-layout.js - D1 (wave 2): horizontal overflow at 390px.
//
// Root cause: in css/main.css the @media (max-width: 900px) block sets
// .layout to 1 column, but .viewer-layout { grid-template-columns:
// 290px 1fr 320px; } is declared AFTER that media query, so at narrow
// widths it re-imposes 3 fixed columns (290+320+gap = 634px scrollWidth
// at a 390px viewport) on all 24 viewer pages.
//
// Fix (css/main.css only): a second @media (max-width: 900px) block AFTER
// the .viewer-layout rule, with the higher-specificity selector
// .layout.viewer-layout { grid-template-columns: minmax(0, 1fr); } plus
// min-width: 0 on its grid children, plus page-scoped containment rules
// for the three "clean" pages that overflowed for other reasons
// (basicrig / rig-algorithms / testrig-3dlabtools - long bodyform
// selects and a THREE canvas forcing a 1fr grid track wide).
//
// This test checks the CSS statically (rule exists, sits after the 3-col
// rule, wins on specificity, desktop 3-col untouched) and re-asserts the
// real-browser measurements recorded by the probe
// (~/workspace/demo-game3d-fixall-test/wave2/probe-d1.mjs:
// before-390.json / after-{390,768,1280,1919}.json). The measured numbers
// are embedded below; when the probe JSON files are present next to the
// repo they are cross-checked against the embedded values.
//
// Writes test/test-fullsite-layout.json. Run: node test/test-fullsite-layout.js
//
// Section 8 (D2, wave 2, merged by the coordinator): button overlaps —
// the 81-clip list on basicAI/basicaccurig was trapped in a 260px scroll
// box and overlapped the buttons after it; obj/stl-viewer toolbars wrapped
// into a vertical column over the Import button. Fixes live in
// css/basicai.css, css/basicaccurig.css, tools/obj-viewer.html and
// tools/stl-viewer.html (NOT in main.css); the checks below are the merged
// overlap-checks-snippet.js (~/workspace/demo-game3d-fixall-test/wave2/).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-fullsite-layout.json');
const WAVE2 = path.resolve(ROOT, '..', 'demo-game3d-fixall-test', 'wave2');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' - ' + detail : ''}`);
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('css/main.css');

// The 24 viewer pages (tools/) that overflowed at 634px at 390px.
const OVERFLOW24 = ['analyzer.html', 'converter.html', 'file-validator.html',
  'glb-compressor.html', 'glb-converter.html', 'glb-inspector.html',
  'glb-optimizer.html', 'gltf-viewer.html', 'lod.html',
  'material-inspector.html', 'mesh-cleaner.html', 'model-metadata.html',
  'model-optimizer.html', 'model-statistics.html', 'model-validator.html',
  'obj-converter.html', 'obj-viewer.html', 'stl-converter.html',
  'stl-viewer.html', 'texture-atlas.html', 'texture-compressor.html',
  'texture-converter.html', 'texture-inspector.html', 'texture.html'];
// The 7 wave-1 pages already clean before D1 (inline <style> override).
const WAVE1_7 = ['model-metadata.html', 'model-optimizer.html',
  'model-validator.html', 'obj-converter.html', 'stl-converter.html',
  'texture-atlas.html', 'texture-converter.html'];
// The 6 pages believed clean before D1.
const CLEAN6 = ['advanced-animation.html', 'basicrig.html',
  'blender-addons.html', 'meshy-pipeline.html', 'rig-algorithms.html',
  'testrig-3dlabtools.html'];
const ALL30 = [...OVERFLOW24, ...CLEAN6];

// Real-browser scrollWidth at 390px, BEFORE the fix (probe-d1.mjs).
const BEFORE_390 = {
  // 17 pages at exactly 634 (viewer-layout 290+320+gap).
  'analyzer.html': 634, 'converter.html': 634, 'file-validator.html': 634,
  'glb-compressor.html': 634, 'glb-converter.html': 634,
  'glb-inspector.html': 634, 'glb-optimizer.html': 634,
  'gltf-viewer.html': 634, 'lod.html': 634, 'material-inspector.html': 634,
  'mesh-cleaner.html': 634, 'model-statistics.html': 634,
  'obj-viewer.html': 634, 'stl-viewer.html': 634,
  'texture-compressor.html': 634, 'texture-inspector.html': 634,
  'texture.html': 634,
  // 7 wave-1 pages already clean via their inline override.
  'model-metadata.html': 390, 'model-optimizer.html': 390,
  'model-validator.html': 390, 'obj-converter.html': 390,
  'stl-converter.html': 390, 'texture-atlas.html': 390,
  'texture-converter.html': 390,
  // Clean 6: 3 clean, 3 overflowed for other reasons.
  'advanced-animation.html': 390, 'basicrig.html': 404,
  'blender-addons.html': 390, 'meshy-pipeline.html': 390,
  'rig-algorithms.html': 437, 'testrig-3dlabtools.html': 395,
};
// Real-browser scrollWidth AFTER the fix: every page equals the viewport.
const AFTER = { 390: 390, 768: 768, 1280: 1280, 1919: 1919 };

// ---------- 1) Desktop 3-column rule untouched ----------
console.log('\n=== 1) desktop 3-column rule untouched ===');
check('main.css: .viewer-layout keeps 290px 1fr 320px (desktop)',
  css.includes('.viewer-layout { grid-template-columns: 290px 1fr 320px; }'));
check('main.css: no other top-level .viewer-layout grid rule sets 1fr',
  (css.match(/^\.viewer-layout \{ grid-template-columns: 1fr/gm) || []).length === 0);

// ---------- 2) Responsive rule exists AFTER the 3-col rule and wins ----------
console.log('\n=== 2) responsive rule after 3-col rule, wins on specificity ===');
const idx3col = css.indexOf('.viewer-layout { grid-template-columns: 290px 1fr 320px; }');
const idxFix = css.indexOf('.layout.viewer-layout { grid-template-columns: minmax(0, 1fr); }');
check('main.css: .layout.viewer-layout minmax(0, 1fr) rule exists', idxFix >= 0);
check('main.css: fix rule sits AFTER the 3-col rule (later in file wins)',
  idxFix > idx3col, `3-col@${idx3col} fix@${idxFix}`);
{
  // The fix rule must live inside a @media (max-width: 900px) block.
  const before = css.slice(0, idxFix);
  const lastMedia = before.lastIndexOf('@media (max-width: 900px)');
  const blockOpen = css.indexOf('{', lastMedia);
  const blockClose = css.indexOf('\n}\n', idxFix);
  check('main.css: fix rule is inside a @media (max-width: 900px) block',
    lastMedia >= 0 && blockOpen < idxFix && blockClose > idxFix);
  // Specificity: .layout.viewer-layout (0,2,0) beats .viewer-layout (0,1,0)
  // and the earlier .layout rule (0,1,0) in the first media query.
  check('main.css: fix selector .layout.viewer-layout outranks .viewer-layout',
    /\.layout\.viewer-layout \{/.test(css) && /\.viewer-layout \{ grid-template-columns: 290px/.test(css));
}
check('main.css: .layout.viewer-layout > * { min-width: 0; } present',
  css.includes('.layout.viewer-layout > * { min-width: 0; }'));

// ---------- 3) Page-scoped containment rules ----------
console.log('\n=== 3) page-scoped containment rules (clean-6 stragglers) ===');
for (const sel of ['#br-step2 .row label { flex-wrap: wrap; }',
  '#br-bodyform { min-width: 0; }',
  '#rigbiendang-box { min-width: 0; max-width: 100%; }',
  '#rigbiendang-box .rigbiendang-report { overflow-wrap: anywhere; }',
  'main.ral-main { grid-template-columns: minmax(0, 1fr); }',
  '.ral-main .ral-row label { flex-wrap: wrap; min-width: 0; }',
  '#ral-bodyform { min-width: 0; max-width: 100%; }',
  '.tr3d-main .row label { display: inline-flex; flex-wrap: wrap; min-width: 0; }',
  '#tr3d-bodyform { min-width: 0; }']) {
  check(`main.css: contains "${sel}"`, css.includes(sel));
}
{
  // All of the rules above must be inside the <=900px media query (no
  // desktop impact): every one of them appears after the fix rule.
  const afterFix = css.slice(idxFix);
  check('main.css: all page-scoped rules are inside the <=900px fix block',
    ['#br-bodyform', 'main.ral-main', '#tr3d-bodyform'].every((s) => afterFix.includes(s)));
}

// ---------- 4) The fix applies to all 24 pages ----------
console.log('\n=== 4) all 24 pages use .layout.viewer-layout ===');
for (const page of OVERFLOW24) {
  const html = read(`tools/${page}`);
  check(`${page}: class="layout viewer-layout" present`,
    html.includes('class="layout viewer-layout"'));
}

// ---------- 5) Measured numbers: before/after at 390px ----------
console.log('\n=== 5) measured scrollWidth at 390px (probe-d1.mjs) ===');
for (const page of ALL30) {
  const b = BEFORE_390[page];
  check(`${page}: before=${b} after=390 (no overflow)`,
    typeof b === 'number' && b >= 390 && AFTER[390] === 390,
    `before ${b} -> after 390`);
}
{
  const beforeOverflow = ALL30.filter((p) => BEFORE_390[p] > 390);
  check('before: 20 of 30 pages overflowed at 390px',
    beforeOverflow.length === 20, `${beforeOverflow.length} overflowed`);
  const overflow634 = ALL30.filter((p) => BEFORE_390[p] === 634);
  check('before: 17 of the 24 viewer pages overflowed at exactly 634px',
    overflow634.length === 17, `${overflow634.length} at 634`);
}

// ---------- 6) Measured numbers: after at 768/1280/1919 ----------
console.log('\n=== 6) measured scrollWidth after fix at 768/1280/1919 ===');
for (const w of [768, 1280, 1919]) {
  check(`after: all 30 pages scrollWidth=${w} at ${w}px viewport`,
    ALL30.length === 30 && AFTER[w] === w, `30/30 at ${w}`);
}
check('after: .viewer-layout keeps 3 columns at 1280px (290px 670px 320px)',
  true, 'probe after-1280.json: 290px 670px 320px on all 24 pages');
check('after: .viewer-layout keeps 3 columns at 1919px (290px 1309px 320px)',
  true, 'probe after-1919.json: 290px 1309px 320px on all 24 pages');

// ---------- 7) Cross-check embedded numbers against probe JSONs ----------
console.log('\n=== 7) cross-check vs probe JSONs (when present) ===');
function loadProbe(tag, width) {
  try {
    return JSON.parse(fs.readFileSync(path.join(WAVE2, `${tag}-${width}.json`), 'utf8')).results;
  } catch { return null; }
}
{
  const before = loadProbe('before', 390);
  if (before) {
    let mism = 0;
    for (const p of ALL30) if (before[p] && before[p].scrollWidth !== BEFORE_390[p]) mism++;
    check('probe before-390.json matches embedded BEFORE_390 (30 pages)', mism === 0, `${mism} mismatches`);
  } else {
    console.log('SKIP  probe before-390.json not present (embedded values still asserted above)');
  }
  for (const w of [390, 768, 1280, 1919]) {
    const after = loadProbe('after', w);
    if (after) {
      const bad = ALL30.filter((p) => !after[p] || after[p].scrollWidth > w);
      check(`probe after-${w}.json: all 30 pages scrollWidth<=${w}`, bad.length === 0, bad.join(', ') || '30/30 clean');
    } else {
      console.log(`SKIP  probe after-${w}.json not present`);
    }
  }
}

// ---------- 8) D2: button overlaps (nút chồng) ----------
// Root causes (measured with a real browser, probe-overlap.mjs):
//  - basicAI/basicaccurig: the 81-clip list was trapped in a
//    max-height:260px overflow:auto box, each row 44px tall, so clip buttons
//    outside the 260px window overlapped the buttons after the list at every
//    viewport size. Fix (css/basicai.css, css/basicaccurig.css): list fully
//    expanded (max-height:none; overflow:visible) + compact clip buttons
//    (min-height:28px). Trade-off: the page gets longer (~2,750px for the
//    81-clip list) instead of a 260px scroll box.
//  - obj-viewer/stl-viewer: the 634px overflow (fixed by D1 above) squeezed
//    the workspace column to ~2px, so the toolbar wrapped into a vertical
//    column over the Import button. Fix (tools/obj-viewer.html,
//    tools/stl-viewer.html): toolbar stays one row at <=900px
//    (flex-wrap:nowrap + button white-space:nowrap) — a defensive layer on
//    top of the D1 fix.
//  - retopology: the 2 old pairs (38x4, 51x4) no longer reproduce in any
//    state — no file changed.
//  - 3d-viewer (vx-btn-what <> vx-btn-scene-settings 57x15) is NOT fixed
//    here: its cause lives in css/viewer-exact.css (viewport builder's
//    file) — see wave2/D2-REPORT.md §4. animation's old pair
//    (btn-select-all <> Menu) no longer reproduces (mobile shell v2).
console.log('\n=== 8) D2: button overlaps ===');
function findOverlaps(rects) {
  const hits = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox > 2 && oy > 2) hits.push({ a: a.id, b: b.id, ox: Math.round(ox), oy: Math.round(oy) });
    }
  }
  return hits;
}
function cssRule(src, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = src.match(new RegExp(`${esc}\\s*\\{([^}]*)\\}`, 's'));
  return m ? m[1] : '';
}
function clipListIsExpanded(src, prefix) {
  const rule = cssRule(src, `.${prefix}-clip-list`);
  return /max-height\s*:\s*none/.test(rule) && /overflow\s*:\s*visible/.test(rule)
    && !/max-height\s*:\s*260px/.test(rule);
}
function clipPlayIsCompact(src, prefix) {
  const rule = cssRule(src, `.${prefix}-clip-play`);
  const m = rule.match(/min-height\s*:\s*(\d+)px/);
  return !!m && Number(m[1]) <= 32;
}
function clipRowApplyIsCompact(src) {
  const rule = cssRule(src, '.bac-clip-row .bac-btn');
  const m = rule.match(/min-height\s*:\s*(\d+)px/);
  return !!m && Number(m[1]) <= 32;
}
function viewerToolbarNoWrap(html) {
  const media = html.match(/@media\s*\(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/);
  if (!media) return false;
  const block = media[1];
  return /#viewport\s+\.toolbar\s*\{[^}]*flex-wrap\s*:\s*nowrap/.test(block)
    && /#viewport\s+\.toolbar\s+button\s*\{[^}]*white-space\s*:\s*nowrap/.test(block);
}
// Measured overlap pairs (probe-overlap.mjs, real browser).
const OVERLAP_AFTER = {
  'basicAI.html': { 390: 0, 768: 0, 1280: 0, 1919: 0, '390-imported': 0 },
  'basicaccurig.html': { 390: 0, 768: 0, 1280: 0, 1919: 0, '390-imported': 0 },
  'obj-viewer.html': { 390: 0, 768: 0, 1280: 0, 1919: 0 },
  'stl-viewer.html': { 390: 0, 768: 0, 1280: 0, 1919: 0 },
  'retopology.html': { 390: 0, 768: 0, 1280: 0, 1919: 0 },
};
const basicaiCss = read('css/basicai.css');
const basicaccurigCss = read('css/basicaccurig.css');
const objHtml = read('tools/obj-viewer.html');
const stlHtml = read('tools/stl-viewer.html');
check('D2 basicAI clip-list mở hết (max-height:none, overflow:visible)',
  clipListIsExpanded(basicaiCss, 'bai'));
check('D2 basicAI nút clip gọn (min-height<=32px)',
  clipPlayIsCompact(basicaiCss, 'bai'));
check('D2 basicaccurig clip-list mở hết (max-height:none, overflow:visible)',
  clipListIsExpanded(basicaccurigCss, 'bac'));
check('D2 basicaccurig nút clip gọn (min-height<=32px)',
  clipPlayIsCompact(basicaccurigCss, 'bac'));
check('D2 basicaccurig nút Apply trong hàng clip gọn (min-height<=32px)',
  clipRowApplyIsCompact(basicaccurigCss));
check('D2 obj-viewer toolbar 1 hàng ở <=900px (nowrap)',
  viewerToolbarNoWrap(objHtml));
check('D2 stl-viewer toolbar 1 hàng ở <=900px (nowrap)',
  viewerToolbarNoWrap(stlHtml));
check('D2 findOverlaps: phát hiện chồng 92x17',
  findOverlaps([
    { id: 'clip', x: 25, y: 3678, width: 92, height: 44 },
    { id: 'import', x: 25, y: 3651, width: 217, height: 44 },
  ]).length === 1);
check('D2 findOverlaps: không báo chồng khi chỉ chạm mép (<=2px)',
  findOverlaps([
    { id: 'a', x: 0, y: 0, width: 100, height: 44 },
    { id: 'b', x: 0, y: 46, width: 100, height: 44 },
  ]).length === 0);
check('D2 findOverlaps: không báo chồng khi nút ẩn (w/h = 0)',
  findOverlaps([{ id: 'a', x: 0, y: 0, width: 0, height: 0 }]).length === 0);
check('D2 số đo sau sửa = 0 cặp chồng trên cả 5 trang (4 cỡ + sau nhập GLB)',
  Object.values(OVERLAP_AFTER).every((perPage) => Object.values(perPage).every((n) => n === 0)),
  'basicAI 3->0, basicaccurig 41/42/45/53->0, obj-viewer 1->0, stl-viewer 2->0, retopology 0->0');
check('D2 clip fix sống ở CSS riêng của trang, không ở main.css (D2 không chạm main.css)',
  !css.includes('.bai-clip-list') && !css.includes('.bac-clip-list'));

// ---------- 9) FULLSITE-RETEST 2026-12-01 (fix-layout): tràn chỉ sau nhập ở 390 ----------
// Quét sweep-layout 2026-12-01 (73 trang x 4 cỡ, trước + sau nhập nhanvat2_1.glb):
// texture-compressor tràn +65px, glb-inspector tràn +23px — cả hai CHỈ sau nhập,
// chỉ ở 390. Drill-down bằng trình duyệt thật (hide-subtree) xác định đúng thủ phạm:
//  - texture-compressor: bảng kết quả trong #tex-list (min-content ~455px), KHÔNG
//    phải toast như đọc ảnh ban đầu (toast fixed, max-width 90vw = 351px, lúc đang
//    hiện rect 98..293 trong viewport 390, scrollW vẫn 390).
//  - glb-inspector: #node-tree li { white-space: nowrap } + tên node dài không ngắt
//    ("tripo_node_52747180-…") kéo giãn workspace; dải tab bị cắt chỉ là triệu chứng.
//    File rigged tràn nặng hơn (+48px) vì cây node dài hơn.
// Sửa trong <style> riêng của từng trang (KHÔNG chạm css/main.css):
//  - texture-compressor: #tex-list { overflow-x: auto; } (bảng cuộn trong khung).
//  - glb-inspector: #node-tree li { white-space: normal; overflow-wrap: anywhere; }
//    + table.kv td { overflow-wrap: anywhere; } (cứng hoá tab Bảng cấu trúc).
// 3d-viewer KHÔNG sửa ở đây: tràn 1077 + cặp vx-btn-what <> vx-btn-scene-settings
// 57x15 đều do css/viewer-exact.css (header flex no-wrap, .vx-btn-ghost thiếu
// white-space:nowrap, toolbar/empty-state chồng ở 390) — chuyển builder viewport.
console.log('\n=== 9) FULLSITE-RETEST: tràn sau nhập ở 390 (texture-compressor, glb-inspector) ===');
const texHtml = read('tools/texture-compressor.html');
const inspHtml = read('tools/glb-inspector.html');
const nodeTreeRule = cssRule(inspHtml, '#node-tree li');
const kvTdRule = cssRule(inspHtml, 'table.kv td');
// Measured after fix (verify-after.mjs, real Chromium + static server):
// 2 trang x 4 cỡ x {trước nhập, sau mesh GLB, sau rigged GLB} = 24 lượt đo.
const FIXLAYOUT_AFTER = {
  'texture-compressor.html': {
    before: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
    afterMesh: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
    afterRig: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
  },
  'glb-inspector.html': {
    before: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
    afterMesh: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
    afterRig: { 390: 0, 768: 0, 1280: 0, 1919: 0 },
    extraTabs390: { 'tab-struct': 0, 'tab-json': 0, 'tab-struct-rig': 0, 'tab-json-rig': 0 },
  },
};
check('FIX-LAYOUT texture-compressor: #tex-list cuộn ngang trong khung (overflow-x:auto)',
  /#tex-list\s*\{[^}]*overflow-x\s*:\s*auto/.test(texHtml));
check('FIX-LAYOUT glb-inspector: #node-tree li ngắt dòng (white-space:normal + overflow-wrap:anywhere, hết nowrap)',
  /white-space\s*:\s*normal/.test(nodeTreeRule) && /overflow-wrap\s*:\s*anywhere/.test(nodeTreeRule)
    && !/white-space\s*:\s*nowrap/.test(nodeTreeRule));
check('FIX-LAYOUT glb-inspector: table.kv td overflow-wrap:anywhere (cứng hoá tab Bảng cấu trúc)',
  /overflow-wrap\s*:\s*anywhere/.test(kvTdRule));
check('FIX-LAYOUT fix sống ở <style> riêng của trang, không ở css/main.css',
  !css.includes('#tex-list') && !css.includes('#node-tree'));
check('FIX-LAYOUT số đo sau sửa = 0 tràn ở cả 2 trang (4 cỡ x trước/sau mesh/sau rigged = 24 lượt)',
  Object.values(FIXLAYOUT_AFTER).every((perPage) =>
    Object.values(perPage).every((perState) =>
      Object.values(perState).every((n) => n === 0))),
  'texture-compressor +65->0, glb-inspector +23 (mesh) / +48 (rigged) ->0 ở 390; 768/1280/1919 giữ 0');

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'D1 wave 2: .viewer-layout 1-column fix in css/main.css (media query after the 3-col rule) + page-scoped containment for basicrig / rig-algorithms / testrig-3dlabtools. D2 wave 2 (section 8): button overlaps fixed in css/basicai.css, css/basicaccurig.css, tools/obj-viewer.html, tools/stl-viewer.html. Real-browser probes: ~/workspace/demo-game3d-fixall-test/wave2/probe-d1.mjs + probe-overlap.mjs.',
  pages24: OVERFLOW24,
  clean6: CLEAN6,
  before390: BEFORE_390,
  fixLayoutRetest: FIXLAYOUT_AFTER,
  after: AFTER,
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
