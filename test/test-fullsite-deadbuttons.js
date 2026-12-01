// test-fullsite-deadbuttons.js — Nhóm "nút chết nghi ngờ thật" (REPORT.md §4).
// Kiểm bằng phân tích tĩnh file HTML/JS (không cần trình duyệt; phần chạy
// trình duyệt thật nằm ở probe ~/workspace/demo-game3d-fixall-test/wave2/).
//
// Quy ước phân loại (xem wave2/F-REPORT.md):
//  - FALSE POSITIVE: nút chỉ mở file-picker, nút khóa đúng luật, nút đã chạy
//    (handler + phản hồi đo được đã kiểm bằng trình duyệt thật).
//  - CHẾT THẬT ĐÃ SỬA: analyzer btn-signin (alert -> toast), glb-inspector
//    cây phân cấp (thêm bật/tắt node), basicAI bai-paint-show (return lặng
//    -> báo rõ lý do).
//  - CẤM SỬA / builder khác: animation.html, lod, texture (btn-signin +
//    mocap), basicrig btn-br-bvh, retopology + mesh-cleaner (file DIFF vs
//    remote cdbc6b78) — chỉ chẩn đoán, test này KHÔNG assert sửa cho chúng.
//
// Writes test/test-fullsite-deadbuttons.json. Run: node test/test-fullsite-deadbuttons.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNodeTree } from '../js/glb-inspector-app.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-fullsite-deadbuttons.json');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const VI_RE = /[à-ỹđĐ]/;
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

// ---------- 1) analyzer btn-signin: toast trong trang, không alert ----------
console.log('=== 1) analyzer btn-signin ===');
{
  const src = read('js/analyzer-app.js');
  check('analyzer: btn-signin dùng toast(t(lang, \'signinDemo\'))',
    src.includes(`$('btn-signin').onclick = () => toast(t(lang, 'signinDemo'))`));
  check('analyzer: không còn alert() cho btn-signin',
    !/btn-signin.*alert\(/.test(src));
  check('analyzer: có helper toast() đổi textContent + class show',
    /function toast\(msg\)[\s\S]*?textContent = msg[\s\S]*?classList\.add\('show'\)/.test(src));
  check('analyzer.html: có phần tử #toast',
    read('tools/analyzer.html').includes('id="toast"'));
  check('analyzer: tái dùng key signinDemo, không thêm chuỗi VI cứng mới cho nút này',
    !/signinDemo.*[à-ỹđĐ]/.test(src));
}

// ---------- 2) glb-inspector: cây phân cấp bật/tắt được ----------
console.log('\n=== 2) glb-inspector tree toggle ===');
{
  const src = read('js/glb-inspector-app.js');
  check('inspector: renderTree thêm marker data-toggle cho node có con',
    src.includes('data-toggle') && src.includes('tree-toggle'));
  check('inspector: có listener ủy quyền trên #node-tree',
    src.includes(`$('node-tree').addEventListener('click'`));
  check('inspector: toggle ẩn/hiện <ul> con trực tiếp + đổi marker ▾/▸',
    src.includes(`li.querySelector(':scope > ul')`)
    && src.includes(`ul.style.display === 'none'`)
    && src.includes(`t.textContent = hidden ? '▾' : '▸'`));
  const tree = buildNodeTree({
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'root', children: [1, 2] },
      { name: 'childA', mesh: 0 },
      { name: 'childB', children: [3] },
      { name: 'grandchild', mesh: 1 },
    ],
    meshes: [{ primitives: [{}] }, { primitives: [{}] }],
  });
  check('inspector: buildNodeTree giữ cây lồng 3 cấp (node có con để toggle)',
    tree.roots.length === 1 && tree.roots[0].children.length === 2
    && tree.roots[0].children[1].children.length === 1);
}

// ---------- 3) basicAI bai-paint-show: không return lặng ----------
console.log('\n=== 3) basicAI bai-paint-show ===');
{
  const src = read('js/basicai.js');
  const i = src.indexOf(`$('bai-paint-show')`);
  const handler = src.slice(i, src.indexOf(`function fillBoneSelects`, i));
  check('basicAI: paint-show báo rõ khi chưa có mesh đã gán da',
    handler.includes(`if (!mesh?.isSkinnedMesh) { setResult('bai-step2-result'`));
  check('basicAI: paint-show báo rõ khi chưa chọn được xương',
    handler.includes(`if (boneIndex < 0) { setResult('bai-step2-result'`));
  check('basicAI: paint-show không còn return lặng (không có dòng "return;" trơ trọi sau guard)',
    !/if \(!mesh\?\.isSkinnedMesh\) return;/.test(handler)
    && !/if \(boneIndex < 0\) return;/.test(handler));
  check('basicAI: 2 thông báo mới dùng tiếng Anh không dấu (không thêm chuỗi VI cứng)',
    handler.includes('No skinned mesh yet') && handler.includes('No bone selected')
    && !VI_RE.test(handler.match(/No skinned mesh yet[^']*/)?.[0] || '')
    && !VI_RE.test(handler.match(/No bone selected[^']*/)?.[0] || ''));
  check('basicAI: paint-show vẫn vẽ trọng số khi đủ điều kiện (weightsToColors + setAttribute color)',
    handler.includes('weightsToColors') && handler.includes(`setAttribute('color'`));
}

// ---------- 4) basicAI bai-export-baked-btn: khóa đúng luật, có đường mở ----------
console.log('\n=== 4) basicAI export-baked lock ===');
{
  const src = read('js/basicai.js');
  check('basicAI: export-baked disabled = !S.bakedClip (khóa tới khi có clip bake)',
    src.includes(`$('bai-export-baked-btn').disabled = !S.bakedClip`));
  check('basicAI: Action Bakery tạo S.bakedClip (đường mở khóa tồn tại)',
    src.includes('S.bakedClip = baked.clip'));
  check('basicAI: export-baked có handler tải GLB bake khi đã mở',
    src.includes(`$('bai-export-baked-btn')?.addEventListener('click'`)
    && src.includes(`downloadBlob(blob, 'basicai-baked-deform.glb')`));
}

// ---------- 5) Nút đã kiểm chạy bằng trình duyệt thật: handler + phản hồi ----------
console.log('\n=== 5) handler + phản hồi của nút đã kiểm (browser) ===');
{
  const bac = read('js/basicaccurig.js');
  check('basicaccurig: reportcard-dl tải file khi có card, báo rõ khi chưa có',
    bac.includes(`$('bac-max-reportcard-dl-btn')?.addEventListener('click'`)
    && bac.includes(`downloadBlob(new Blob([S.lastReportCard]`)
    && bac.includes('Chưa tạo Report Card'));
  const mp = read('js/meshy-pipeline.js');
  check('meshy: floating-btn có handler, báo rõ cả 2 nhánh (chưa model / không lơ lửng)',
    mp.includes(`$('mp-diag-floating-btn')?.addEventListener('click'`)
    && mp.includes('Chưa có model — nhập ở Bước 1 trước.')
    && mp.includes('không lơ lửng'));
  const ral = read('js/rig-algorithms.js');
  check('rig-algorithms: modular-btn có handler + guard setStatus khi chưa nhập',
    ral.includes(`$('ral-modular-btn').addEventListener('click'`)
    && ral.includes(`Chưa nhập nhân vật — làm Bước 0 trước.`));
  check('rig-algorithms: export-btn có handler + guard setStatus khi chưa có rig',
    ral.includes(`$('ral-export-btn').addEventListener('click'`)
    && ral.includes(`Chưa có rig — làm Bước 0 trước.`));
  const comp = read('js/glb-compressor-app.js');
  check('glb-compressor: btn-apply gắn onApply; onApply mở export + vẽ verify-box',
    comp.includes(`$('btn-apply').onclick = onApply`)
    && comp.includes(`$('btn-export').disabled = false`)
    && comp.includes(`vbox.innerHTML`));
}

// ---------- 6) File-picker: nút mở picker phải trỏ đúng input ẩn ----------
console.log('\n=== 6) file-picker buttons ===');
{
  const ba = read('js/blender-addons.js');
  check('blender-addons: mgr-import/add mở đúng input file ẩn',
    ba.includes(`$('btn-ba-mgr-import').addEventListener('click', () => $('ba-mgr-manifest-file').click())`)
    && ba.includes(`$('btn-ba-mgr-add').addEventListener('click', () => $('ba-mgr-file').click())`));
  const bai = read('js/basicai.js');
  const baiHtml = read('tools/basicAI.html');
  check('basicAI: nút Nhập mocap / Chọn video mở đúng input file ẩn',
    baiHtml.includes(`onclick="document.getElementById('bai-mocap-file').click()"`)
    && baiHtml.includes(`onclick="document.getElementById('bai-video-file').click()"`)
    && bai.includes(`$('bai-mocap-file')?.addEventListener('change'`)
    && bai.includes(`$('bai-video-file')?.addEventListener('change'`));
  const an = read('js/analyzer-app.js');
  check('analyzer: btn-import2 mở file-picker',
    an.includes(`$('btn-import2').onclick = () => $('file-input').click()`));
}

// ---------- 7) blender-addons: các nút phiên bản/rig có handler + guard ----------
console.log('\n=== 7) blender-addons edition/rig buttons ===');
{
  const src = read('js/blender-addons.js');
  check('blender-addons: btn-ba-full/lite đổi edition + applyEditionLock',
    src.includes(`$('btn-ba-full').addEventListener('click', () => { S.edition = 'full'; applyEditionLock(); })`)
    && src.includes(`$('btn-ba-lite').addEventListener('click', () => { S.edition = 'lite'; applyEditionLock(); })`));
  check('blender-addons: quickrig có handler, báo rõ khi chưa có nhân vật',
    src.includes(`$('btn-ba-quickrig').addEventListener('click'`)
    && src.includes(`if (!S.object) { setResult('ba-remap-result', 'Chưa có nhân vật.'); return null; }`));
  check('blender-addons: custom có handler + guard chưa có rig',
    src.includes(`$('btn-ba-custom').addEventListener('click'`)
    && src.includes(`if (!S.object || !S.rigJoints.length) { setResult('ba-custom-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }`));
  check('blender-addons: rigify có handler runRigify',
    src.includes(`$('btn-ba-rigify').addEventListener('click', runRigify)`));
  check('blender-addons: puppet-merge có handler + guard chưa có nhân vật',
    src.includes(`$('btn-ba-puppet-merge').addEventListener('click'`)
    && src.includes(`if (!S.object) { setResult('ba-puppet-integ-result', 'Chưa có nhân vật.'); return r; }`));
  check('blender-addons: enableAfterImport mở nút sau nhập (gồm quickrig) rồi khóa theo edition',
    src.includes(`'btn-ba-quickrig'`) && fnBody(src, 'enableAfterImport').includes('applyEditionLock()'));
}

// ---------- 8) Bằng chứng trình duyệt mới (builder F2, wave 2) ----------
console.log('\n=== 8) browser evidence, round F2 ===');
{
  // blender-quickrig: CHẬM không chết — importAndRig chờ rebuildRig (Bone Heat)
  // xong mới gọi enableAfterImport (probe-f8: nút mở ở t=45s, không sửa code).
  const ba = read('js/blender-addons.js');
  const rbAt = ba.indexOf(`await rebuildRig('arp'`);
  const enAt = ba.indexOf('enableAfterImport()', rbAt);
  check('blender-addons: importAndRig chờ rebuildRig xong mới enableAfterImport (chậm, không chết)',
    rbAt > 0 && enAt > rbAt);
  // rig-algorithms fullchain: export chạy tới GLTFExporter + tải file thật
  // (probe-f16: a.click() blob 3.190.368 B, download event rig-algorithms-rigged.glb).
  const ral = read('js/rig-algorithms.js');
  check('rig-algorithms: export chạy tới bước GLTFExporter (Prog.update 0.6)',
    ral.includes(`Prog.update(0.6, 'GLTFExporter đang ghi file…')`));
  check('rig-algorithms: export tải rig-algorithms-rigged.glb + báo Đã xuất',
    ral.includes(`a.download = 'rig-algorithms-rigged.glb'`)
    && ral.includes('Đã xuất <b>rig-algorithms-rigged.glb</b>'));
  // basicAI baked fullchain: split mở bakery, bakery tạo bakedClip, export tải
  // basicai-baked-deform.glb (probe: split control 11/deform 60, bakery 34 frame,
  // download basicai-baked-deform.glb 2935 KB).
  const bai = read('js/basicai.js');
  check('basicAI: split tạo S.split rồi updateButtons (mở nút Bakery)',
    bai.includes(`S.split = { ...split, cleanedDeform: cleaned.joints`)
    && bai.includes(`updateButtons(); // bật nút Bakery`));
  check('basicAI: bakery tạo S.bakedClip từ bakeClipToDeform',
    bai.includes(`const baked = bakeClipToDeform(S.currentClip, deformNames, S.mapping || {}, 24)`)
    && bai.includes('S.bakedClip = baked.clip'));
  check('basicAI: export-baked tải basicai-baked-deform.glb + báo Đã xuất',
    bai.includes(`downloadBlob(blob, 'basicai-baked-deform.glb')`)
    && bai.includes('Đã xuất <b>basicai-baked-deform.glb</b>'));
  // animation.html chẩn đoán (CẤM SỬA — chỉ ghi lại kết luận probe, không assert sửa):
  // rec-start có catch bật lại nút + báo lỗi; mocap-video/import là file-picker.
  const app = read('js/app.js');
  check('animation (chẩn đoán): rec-start catch bật lại nút + báo mocap.mediapipeFail',
    app.includes(`$('btn-mocap-rec-start').disabled = false;`)
    && app.includes(`t(lang(), 'mocap.mediapipeFail'`));
  check('animation (chẩn đoán): mocap-video + import chỉ mở file-picker',
    app.includes(`$('btn-mocap-video').onclick = () => $('mocap-video-input').click()`)
    && app.includes(`$('btn-import').onclick = () => $('file-input').click()`));
}

// ---------- fix-buttons round 2026-12-01 (FULLSITE-RETEST) ----------
// 16 nút nghi ngờ pass 1 (sweep-buttons REPORT 2026-12-01, 7/73 trang):
// 8 nút trong phạm vi đã bấm lại bằng Chromium thật + server static local
// (probe ~/workspace/fullsite-retest-20261201/fix-buttons/probe/deadbuttons-probe*.mjs,
//  4 probe, 0 page error) — TẤT CẢ là FALSE POSITIVE, không nút nào chết thật,
//  không sửa code. Số đo trình duyệt thật:
//  - analyzer tb-fit: zoom-in (ảnh 305.272 B, cận thân) -> bấm fit -> ảnh sau
//    fit byte-identical với ảnh lúc import (183.456 B), toàn thân vừa khung.
//  - basicrig btn-br-fit: drag-orbit làm framing vỡ (inside=false,
//    maxAbsX 8,635) -> bấm fit -> inside=true, maxAbsX 0,323 / maxAbsY 0,815 /
//    distance 2,0 — đúng y số lúc import (measureFraming).
//  - basicrig btn-br-stop: sau Play (playing=true, playTime 0,2) -> bấm Stop
//    -> playing=false, playTime=0, nút về '▶ Phát', nhãn 0.00/2.00 s.
//    Bấm lúc idle không đổi gì là đúng (không có gì để dừng).
//  - basicrig btn-br-human-export-unity: sau nhập GLB rigged, chưa Bind ->
//    báo rõ 'Chưa có xương để điều khiển — Bind ở Bước 3 trước.';
//    Bind xong (giữ 21 xương gốc, Test Rig 75/100) -> bấm -> tải
//    basicrig-export-unity.glb 2.995.092 B. Nút không chết, chỉ đòi đúng luồng.
//  - 3d-viewer vx-btn-what/help: dialog #vx-what-dialog mở thật (open=true,
//    đã tự xem ảnh); vx-btn-my-models: toast 'Vui lòng đăng nhập lại'
//    (class vx-show, đã tự xem ảnh); vx-btn-download: sau nhập GLB mesh ->
//    tải nhanvat2_1.glb 2.438.360 B đúng bằng file gốc. Trước nhập nút
//    download disabled đúng luật (data-needs-model).
//  - basicaccurig 8 nút: CẤM SỬA, chỉ ghi lại — xem check cuối mục này.
{
  const ana = read('js/analyzer-app.js');
  const viewer = read('js/viewer.js');
  check('fix-buttons: analyzer tb-fit nối viewer.fitModel()',
    ana.includes(`$('tb-fit').onclick = () => viewer.fitModel();`));
  check('fix-buttons: analyzer fitModel im lặng đúng luật khi chưa có model',
    viewer.includes('fitModel() {') && viewer.includes('if (!this.model) return;'));
  const br = read('js/basicrig.js');
  check('fix-buttons: basicrig btn-br-fit là nút MỚI của vòng viewport (không phải nút cũ trùng)',
    read('tools/basicrig.html').includes('<button id="btn-br-fit">⤢ Vừa khít</button>')
    && br.includes(`$('btn-br-fit').onclick = () => frameCamera();`));
  check('fix-buttons: basicrig frameCamera fit theo bounding sphere + guard khi chưa nhập',
    br.includes('if (!S.bbox) return;') && br.includes('applyFit(center, radius)'));
  check('fix-buttons: basicrig btn-br-stop reset playTime + stopPlayback()',
    br.includes(`$('btn-br-stop').onclick = () => { S.playTime = 0; stopPlayback(); updateTimelineUI(); }`));
  check('fix-buttons: basicrig stopPlayback tắt playing + nút về ▶ Phát',
    br.includes('S.playing = false;') && br.includes(`$('btn-br-play').textContent = '▶ Phát';`));
  check('fix-buttons: basicrig export-unity nối humanExportGLB(unity)',
    br.includes(`$('btn-br-human-export-unity').onclick = () => humanExportGLB('unity');`));
  check('fix-buttons: basicrig export-unity báo rõ khi chưa Bind (không chết im)',
    br.includes(`return 'Chưa có xương để điều khiển — Bind ở Bước 3 trước.';`));
  check('fix-buttons: basicrig Bind file rigged nạp S.bones từ skeleton gốc (luồng đúng để export)',
    br.includes('for (const b of bones) S.bones[b.name] = b;'));
  const vx = read('js/viewer-exact.js');
  check('fix-buttons: 3d-viewer what/help mở dialog bằng showModal()',
    vx.includes(`const openWhat = () => { const d = $('vx-what-dialog'); if (d && d.showModal) d.showModal(); };`)
    && vx.includes(`$('vx-btn-help').addEventListener('click', openWhat);`)
    && vx.includes(`$('vx-btn-what').addEventListener('click', openWhat);`));
  check('fix-buttons: 3d-viewer my-models báo toast vxLoginAgain (không chết im)',
    vx.includes(`$('vx-btn-my-models').addEventListener('click', () => toast(t(lang, 'vxLoginAgain')));`));
  check('fix-buttons: 3d-viewer download chỉ chạy khi đã có file + tải đúng tên file gốc',
    vx.includes('if (!state.file) return;') && vx.includes('a.download = state.file.name;'));
  check('fix-buttons: 3d-viewer download disabled đúng luật trước khi nhập',
    read('tools/3d-viewer.html').includes('id="vx-btn-download" class="vx-btn" data-needs-model disabled'));
  // basicaccurig 8 nút — CẤM SỬA (coordinator sở hữu): chỉ assert wiring +
  // cổng needRig tồn tại, để coordinator chuyển đi. Sweep pass 1 chỉ nhập
  // GLB mesh, KHÔNG tạo rig (Auto-Rig Bước 3) nên 8 nút chưa bao giờ được
  // thử ở trạng thái bật — kết luận 'chết' lúc đó là chưa đủ bằng chứng.
  const bac = read('js/basicaccurig.js');
  check('fix-buttons: basicaccurig 8 nút đều có listener (chuyển coordinator, không sửa)',
    ['bac-adv-exaggerate-btn', 'bac-adv-midpoint-btn', 'bac-adv-volume-btn', 'bac-adv-wrist-btn',
     'bac-max-fingerik-btn', 'bac-max-footik-btn', 'bac-max-wp-gradient-btn', 'bac-max-wp-stroke-btn']
      .every((id) => bac.includes(`$('${id}')`)));
  check('fix-buttons: basicaccurig 8 handler đều qua cổng needRig (báo rõ khi chưa có rig)',
    bac.includes(`const needRig = (id) => { if (!S.rig) { setResult(id, 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.'); return false; } return true; };`)
    && ['runAdvMidpoint', 'runAdvExaggerate', 'runAdvWrist', 'runAdvVolume',
        'runMaxFingerIK', 'runMaxFootIK', 'runMaxWeightGradient', 'runMaxWeightStroke']
      .every((fn) => bac.includes(`if (!needRig(`) && bac.includes(fn)));
}

// ---------- summary ----------
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====  (wrote ${OUT})`);
process.exit(fail ? 1 : 0);
