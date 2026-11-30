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

// ---------- summary ----------
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====  (wrote ${OUT})`);
process.exit(fail ? 1 : 0);
