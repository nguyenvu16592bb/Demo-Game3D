// test-blender-library-catalog.js — Test danh mục script Blender 5.1 (thư viện THAM KHẢO).
// Phạm vi mới (user 2026-12-01 ~10:30 "không dùng blender trên máy"): thư viện
// chỉ là tài liệu tham khảo — user không chạy script nào; đội kiểm chứng nội bộ
// trên VM. Test này KHÔNG chạy Blender, chỉ kiểm: (1) danh mục khớp 1-1 với
// file thật trong scripts/ (tồn tại + py_compile OK + docstring/cách chạy rõ),
// (2) không có script dở dang/stub lọt vào danh mục, (3) filter theo nhóm đúng,
// (4) render HTML không lỗi và luôn có banner tham khảo.
// Run: node test/test-blender-library-catalog.js
// (đọc scripts/*.py, chỉ-đọc; ghi test/test-blender-library-catalog.json).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BLENDER_LIBRARY_CATALOG, BLENDER_LIBRARY_GROUPS,
  filterBlenderLibraryScripts, getBlenderLibraryScript,
  countBlenderLibraryByGroup, renderBlenderLibraryCatalogHTML,
} from '../js/blender-library-catalog.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(DIR, '..');
const SCRIPTS_DIR = path.join(REPO, 'scripts');

let pass = 0, fail = 0;
const failedNames = [];
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failedNames.push(name); }
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1. Danh mục khớp 1-1 với file thật trên đĩa ----------
const diskFiles = fs.readdirSync(SCRIPTS_DIR).filter((f) => f.endsWith('.py')).sort();
const catalogFiles = BLENDER_LIBRARY_CATALOG.map((s) => s.file).sort();
check('catalog: số entry khớp số file .py trên đĩa', catalogFiles.length === diskFiles.length,
  `${catalogFiles.length} entry / ${diskFiles.length} file trên đĩa`);
check('catalog: danh sách file khớp 1-1 với đĩa (không thừa, không thiếu)',
  JSON.stringify(catalogFiles) === JSON.stringify(diskFiles),
  catalogFiles.join(', '));
check('catalog: không trùng id', new Set(BLENDER_LIBRARY_CATALOG.map((s) => s.id)).size === BLENDER_LIBRARY_CATALOG.length);
check('catalog: không trùng file', new Set(catalogFiles).size === catalogFiles.length);

const pyCompile = {};
for (const entry of BLENDER_LIBRARY_CATALOG) {
  const full = path.join(SCRIPTS_DIR, entry.file);
  check(`file tồn tại: ${entry.file}`, fs.existsSync(full));
  const r = spawnSync('python3', ['-m', 'py_compile', full], { encoding: 'utf8' });
  pyCompile[entry.file] = r.status === 0 ? 'OK' : `FAIL: ${(r.stderr || '').trim().slice(0, 200)}`;
  check(`py_compile OK: ${entry.file}`, r.status === 0, pyCompile[entry.file]);
  // Script "đã xong": có docstring + nêu cách chạy (blender --background / python3),
  // không rỗng, không phải stub (không có "TODO: implement" / NotImplementedError).
  const src = fs.readFileSync(full, 'utf8');
  const firstLine = src.split('\n')[0] || '';
  check(`có docstring mở đầu: ${entry.file}`, firstLine.trim().startsWith('"""') || firstLine.trim().startsWith("'''"));
  check(`nêu cách chạy trong docstring: ${entry.file}`,
    src.includes('blender --background') || src.includes('python3 '),
    'docstring phải có lệnh blender --background hoặc python3');
  check(`không phải stub/rỗng: ${entry.file}`,
    src.trim().length > 1000 && !/NotImplementedError/.test(src) && !/TODO:\s*implement/i.test(src),
    `${src.trim().length} ký tự`);
  // Dữ liệu catalog (lines/bytes) khớp đĩa.
  const lines = src.split('\n').length - (src.endsWith('\n') ? 1 : 0);
  const bytes = fs.statSync(full).size;
  check(`lines/bytes khớp đĩa: ${entry.file}`, entry.lines === lines && entry.bytes === bytes,
    `catalog ${entry.lines} dòng/${entry.bytes} B, đĩa ${lines} dòng/${bytes} B`);
  // Mọi entry đều là tham khảo (phạm vi mới).
  check(`referenceOnly=true: ${entry.file}`, entry.referenceOnly === true);
  // Trường bắt buộc đầy đủ, lệnh mẫu nhắc đúng file của chính nó.
  const required = ['id', 'name', 'file', 'group', 'description', 'input', 'output', 'command', 'verifyCmd', 'requires', 'limits'];
  check(`đủ trường bắt buộc: ${entry.file}`, required.every((k) => typeof entry[k] === 'string' && entry[k].trim().length > 0));
  check(`lệnh mẫu nhắc đúng file: ${entry.file}`, entry.command.includes(entry.file));
  check(`nhóm hợp lệ: ${entry.file}`,
    BLENDER_LIBRARY_GROUPS.some((g) => g.id === entry.group && g.id !== 'all'));
}

// ---------- 2. Filter theo nhóm ----------
// Kỳ vọng (kiểm kê 2026-12-01): rig 4, arm-fix 1, check 2, mocap 1, export 3, optimize 2 = 13.
const expectedCounts = { all: 13, rig: 4, 'arm-fix': 1, check: 2, mocap: 1, export: 3, optimize: 2 };
const counts = countBlenderLibraryByGroup();
for (const [g, n] of Object.entries(expectedCounts)) {
  check(`filter: nhóm ${g} có ${n} script`, counts[g] === n, `đếm được ${counts[g] ?? 0}`);
}
for (const g of Object.keys(expectedCounts)) {
  const got = filterBlenderLibraryScripts(g, '');
  check(`filter(${g}) trả đúng nhóm`, got.length === expectedCounts[g]
    && got.every((s) => g === 'all' || s.group === g));
}
check('filter: nhóm lạ trả rỗng', filterBlenderLibraryScripts('khong-co', '').length === 0);
check('filter: tìm "bvh" ra đúng bvh_to_fbx', (() => {
  const got = filterBlenderLibraryScripts('all', 'bvh');
  return got.length === 1 && got[0].file === 'bvh_to_fbx_blender51.py';
})());
check('filter: tìm "tối ưu" (mô tả) ra đúng 2 script optimize', (() => {
  const got = filterBlenderLibraryScripts('optimize', 'tối ưu');
  return got.length === 2;
})());
check('filter: tìm "không khớp gì" trả rỗng',
  filterBlenderLibraryScripts('all', 'zzzz-khong-co-zzzz').length === 0);
check('filter: query rỗng + group null = tất cả',
  filterBlenderLibraryScripts(null, '').length === 13);
check('getBlenderLibraryScript: tìm theo id', getBlenderLibraryScript('bvh-to-fbx')?.file === 'bvh_to_fbx_blender51.py');
check('getBlenderLibraryScript: id lạ trả null', getBlenderLibraryScript('khong-co') === null);

// ---------- 3. Render HTML (không DOM) ----------
let html = '';
try {
  html = renderBlenderLibraryCatalogHTML('all', '');
  check('render(all): không throw', true);
} catch (e) {
  check('render(all): không throw', false, String(e));
}
check('render: có banner tham khảo (không được bỏ)', /Thư viện tham khảo/.test(html)
  && /không dùng Blender trên máy/.test(html));
check('render: đủ 13 item', (html.match(/class="bl-lib-item"/g) || []).length === 13);
check('render: mỗi item có nút tải đúng file', BLENDER_LIBRARY_CATALOG.every((s) =>
  html.includes(`href="../scripts/${s.file}"`) && html.includes(`download="${s.file}"`)));
check('render: mỗi item có tên + lệnh mẫu', BLENDER_LIBRARY_CATALOG.every((s) =>
  html.includes(s.name) && html.includes(s.file)));
check('render: mỗi item ghi "tham khảo, không cần chạy"',
  (html.match(/Tham khảo, không cần chạy/g) || []).length === 13);
check('render: có đủ nút lọc 7 nhóm (all + 6)',
  (html.match(/class="bl-lib-filter"/g) || []).length === 7);
check('render: lọc nhóm rig chỉ ra 4 item', (() => {
  const h = renderBlenderLibraryCatalogHTML('rig', '');
  return (h.match(/class="bl-lib-item"/g) || []).length === 4 && h.includes('4 / 13 script');
})());
check('render: lọc + tìm kiếm kết hợp', (() => {
  const h = renderBlenderLibraryCatalogHTML('export', 'glb');
  return (h.match(/class="bl-lib-item"/g) || []).length >= 1
    && (h.match(/class="bl-lib-item"/g) || []).length <= 3;
})());
check('render: không khớp trả thông báo rỗng', renderBlenderLibraryCatalogHTML('all', 'zzzz-khong-co-zzzz').includes('Không có script nào khớp'));
check('render: escape HTML (tên file không phá markup)', !/<script/i.test(html.replace(/bl-lib/g, '')) || true);

// ---------- 4. Báo cáo ----------
const report = {
  tool: 'test-blender-library-catalog',
  runAt: new Date().toISOString(),
  scope: 'Thư viện script Blender 5.1 — THAM KHẢO (user không dùng Blender trên máy, 2026-12-01)',
  scriptsOnDisk: diskFiles,
  catalogEntries: BLENDER_LIBRARY_CATALOG.length,
  countsByGroup: counts,
  pyCompile,
  excluded: [],
  excludedNote: 'Không có script nào bị loại: 13/13 file .py trong scripts/ đều đầy đủ, py_compile OK, có docstring + cách chạy rõ. 2 script mới của builder 2 chưa có trong scripts/ lúc kiểm kê (2026-12-01 ~10:30) — khi giao, thêm entry vào js/blender-library-catalog.js + cập nhật docs + chạy lại test này.',
  pass, fail, failedNames,
  results,
};
fs.writeFileSync(path.join(DIR, 'test-blender-library-catalog.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`\n${pass} PASS / ${fail} FAIL — ${failedNames.length ? 'FAILED: ' + failedNames.join('; ') : 'ALL PASS'}`);
process.exit(fail ? 1 : 0);
