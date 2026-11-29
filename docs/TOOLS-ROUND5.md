# Vòng 5 — 20 tool "Sắp ra mắt" (TOOLS-ROUND5)

- Ngày: 2026-11-29. 4 phase song song (5A/5B/5C/5D), mỗi phase 1 worker, coordinator kiểm chứng toàn bộ.
- Nền: commit 933ab033 đã đẩy; KHÔNG commit, KHÔNG đẩy vòng 5 (user quyết định 08:13: chờ vòng 4 + vòng 5 xong rồi đẩy CHUNG một lượt).
- Tổng file repo sau vòng 5: 124 file (93 trước vòng 5 + 28 file mới của vòng 5 + 3 file vòng 4 thêm trong lúc chạy song song), 0 binary.

## Bối cảnh trung thực

Trang thật 3DLabTools ghi cả 20 tool này là "Coming soon" nên KHÔNG có giao
diện thật để đối chiếu. Toàn bộ 20 tool là thiết kế BẢN GỐC theo quy ước site:
xử lý local trong trình duyệt, khung tool chung (header, nav trái, viewport
giữa, gợi ý footer), flow Import → Xử lý → Xuất file. Chỗ nào chỉ là xấp xỉ
đã GHI RÕ trong UI từng tool (xem mục Giới hạn bên dưới), không bịa nút giả.

## File theo phase

### 5A — 4 tool chính (9 file + JSON)
- Viết lại: `tools/glb-optimizer.html`, `tools/glb-compressor.html`,
  `tools/converter.html`, `tools/texture-compressor.html`
- Mới: `js/glb-optimizer-app.js`, `js/glb-compressor-app.js`,
  `js/converter-app.js`, `js/texture-compressor-app.js`
- Harness: `test/test-round5a.js` (+ `test/test-round5a.json`)

### 5B — 7 tool xem/kiểm tra (15 file + JSON)
- Viết lại: `tools/gltf-viewer.html`, `tools/obj-viewer.html`,
  `tools/stl-viewer.html`, `tools/glb-inspector.html`,
  `tools/model-statistics.html`, `tools/material-inspector.html`,
  `tools/texture-inspector.html`
- Mới: `js/gltf-viewer-app.js`, `js/obj-viewer-app.js`, `js/stl-viewer-app.js`,
  `js/glb-inspector-app.js`, `js/model-statistics-app.js`,
  `js/material-inspector-app.js`, `js/texture-inspector-app.js`
- Harness: `test/test-round5b.js` (+ `test/test-round5b.json`)

### 5C — 6 tool chuyển đổi/tối ưu (13 file + JSON)
- Viết lại: `tools/model-optimizer.html`, `tools/glb-converter.html`,
  `tools/obj-converter.html`, `tools/stl-converter.html`,
  `tools/texture-converter.html`, `tools/texture-atlas.html`
- Mới: `js/model-optimizer-app.js`, `js/glb-converter-app.js`,
  `js/obj-converter-app.js`, `js/stl-converter-app.js`,
  `js/texture-converter-app.js`, `js/texture-atlas-app.js`
- Harness: `test/test-round5c.js` (+ `test/test-round5c.json`)

### 5D — 3 tool kiểm tra/metadata (7 file + JSON)
- Viết lại: `tools/model-validator.html`, `tools/model-metadata.html`,
  `tools/file-validator.html`
- Mới: `js/model-validator-app.js`, `js/model-metadata-app.js`,
  `js/file-validator-app.js`
- Harness: `test/test-round5d.js` (+ `test/test-round5d.json`)

Không worker nào sửa file cấm (index.html, css/main.css, js/i18n.js, js/app.js,
js/testrig.js, js/analyzer.js, js/analyzer-app.js, 7 trang tool cũ, test vòng 4,
docs/WEAKNESSES.md, js/viewer.js — chỉ import dùng chung).

## Bảng 20 tool

| # | Tool | Phase | Làm gì | Trạng thái |
|---|---|---|---|---|
| 1 | GLB Optimizer | 5A | Import GLB → dedupe đỉnh trùng (giữ seam), quantize vị trí, prune node/material/texture thừa, bỏ thuộc tính thừa → xuất GLB + % giảm đo thật | Xong |
| 2 | GLB Compressor | 5A | Nén theo preset Nhẹ/Cân bằng/Tối đa (quantize + downscale texture) → báo dung lượng trước/sau | Xong |
| 3 | 3D Converter | 5A | Import GLB/glTF/FBX/OBJ/STL → xuất GLB/glTF/OBJ/STL (writer tự viết) | Xong |
| 4 | Texture Compressor | 5A | Ảnh rời hoặc trích texture từ GLB → resize 512/1024/2048, chất lượng, PNG/JPG/WebP → tải từng ảnh | Xong |
| 5 | glTF Viewer | 5B | Xem .gltf/.glb, chọn nhiều file (.gltf+.bin+texture), orbit/wireframe/thống kê | Xong |
| 6 | OBJ Viewer | 5B | Xem .obj (+ .mtl tùy chọn), thống kê + danh sách vật liệu | Xong |
| 7 | STL Viewer | 5B | Xem .stl ASCII/binary, solid/wireframe, tris/bbox/thể tích ước tính | Xong |
| 8 | GLB Inspector | 5B | Parse chunk JSON+BIN, extensions, counts, cây phân cấp (+orphan), JSON thô + sao chép | Xong |
| 9 | Model Statistics | 5B | GLB/glTF/FBX/OBJ/STL → bảng đầy đủ + draw call/bộ nhớ ước tính | Xong |
| 10 | Material Inspector | 5B | Liệt kê vật liệu (loại, màu, map+thumbnail, metalness/roughness, 2 mặt, trong suốt), bấm để highlight mesh | Xong |
| 11 | Texture Inspector | 5B | Mô hình hoặc ảnh rời → tên/định dạng/kích thước/dung lượng ước tính/vai trò, thumbnail, tải từng cái | Xong |
| 12 | Model Optimizer | 5C | GLB/glTF/FBX/OBJ/STL → decimate, gộp mesh, quantize, prune → xuất GLB + bảng trước/sau | Xong |
| 13 | GLB Converter | 5C | GLB→glTF tách, glTF→GLB, GLB→OBJ, GLB→STL | Xong |
| 14 | OBJ Converter | 5C | OBJ+MTL → GLB/glTF tách/STL | Xong |
| 15 | STL Converter | 5C | STL ASCII/binary → GLB/glTF tách/OBJ | Xong |
| 16 | Texture Converter | 5C | PNG↔JPG↔WebP, nhiều file, resize, tải từng file | Xong |
| 17 | Texture Atlas | 5C | Nhiều ảnh hoặc texture từ GLB → shelf packing → preview canvas + bảng map UV + atlas PNG + mapping JSON | Xong |
| 18 | Model Validator | 5D | Import mô hình → bộ check (NaN, tam giác suy biến, thiếu normal/UV, weight, texture thiếu, clip lỗi) → verdict + xuất báo cáo JSON | Xong |
| 19 | Model Metadata | 5D | Metadata đầy đủ (tên, dung lượng, SHA-256, định dạng+phiên bản, generator, copyright, cây node, extensions, extras) → xuất JSON | Xong |
| 20 | 3D File Validator | 5D | Kéo-thả file bất kỳ → nhận diện bằng magic bytes (GLB, glTF, FBX nhị phân/văn bản, OBJ, STL ASCII/nhị phân, PNG/JPG/WebP) → verdict + gợi ý tool phù hợp | Xong |

## Kiểm chứng (coordinator tự chạy lại)

- `node --check` toàn bộ `js/*.js` + `test/*.js`: sạch.
- Toàn bộ 18 harness, mỗi cái chạy 2 lần (lần 2: **2.241 PASS / 0 FAIL**):

| Harness | Lần 1 | Lần 2 |
|---|---|---|
| test-phases | 70 / 0 | 70 / 0 |
| test-nv2 | 19 / 0 | 19 / 0 |
| test-round2 | 43 / 0 | 43 / 0 |
| test-round3 | 102 / **3** (xem ghi chú) | 105 / 0 |
| test-analyzer | 73 / 0 | 73 / 0 |
| test-analyzer4 | 53 / 0 | 53 / 0 |
| test-cleaner | 117 / 0 | 117 / 0 |
| test-retopology | 59 / 0 | 59 / 0 |
| test-lod | 66 / 0 | 66 / 0 |
| test-texture | 79 / 0 | 79 / 0 |
| test-animation-recheck | 86 / 0 | 86 / 0 |
| test-skinned | 51 / 0 | 51 / 0 |
| test-viewer-exact | 241 / 0 | 241 / 0 |
| test-testrig | 38 / 0 | 38 / 0 |
| test-round5a | 251 / 0 | 251 / 0 |
| test-round5b | 400 / 0 | 400 / 0 |
| test-round5c | 273 / 0 | 273 / 0 |
| test-round5d | 217 / 0 | 217 / 0 |

Ghi chú về 3 FAIL ở lần 1 của test-round3: chạy lại test-round3 thêm 3 lần
nữa đều 105/0. Nguyên nhân là vòng 4 đang chạy song song và sửa file chung
trong lúc harness đọc (vòng 4 chưa xong, `test/test-round4.js` chưa có) — không
phải hồi quy do vòng 5 (vòng 5 không chạm file nào của round3). Lần 2 toàn bộ
xanh nên kết luận: vòng 5 không làm hỏng gì.

- 0 file binary; 0 tham chiếu tới file đã xóa (`js/viewer-app.js`,
  `tools/3d-viewer-exact.html`) trong code (chỉ còn trong docs lịch sử
  WEAKNESSES.md / VIEWER-EXACT.md).
- 0 lần xuất hiện "Sắp ra mắt" trong nội dung chính của 20 trang tool
  (coordinator đã sửa 5 ghi chú nguồn gốc trong what-box — glb-optimizer,
  glb-compressor, converter, texture-compressor, model-validator — thành cách
  nói "tool gốc chưa công bố giao diện", giữ nguyên ý trung thực). Cụm này chỉ
  còn trong comment/note của file test và ghi chú lịch sử trong docs.
- Số đo nv2 thật (harness assert, file chỉ đọc): file1 `nhanvat2_1.glb`
  50.000 tris / 37.613 verts / 1 mesh / 0 skin; file2 `nhanvat2_Rigged.glb`
  50.000 tris / 37.637 verts / 1 skin / 21 joints; file3
  `nhanvat2_NeckFix.glb` 52.016 tris / 39.753 verts. Lưu ý: file3 là **1 mesh /
  2 primitives** (2 materials), không phải 2 meshes như brief vòng 1 ghi —
  harness 5A/5B assert theo số đo thật.

## Giới hạn còn lại (đã ghi rõ trong UI từng tool)

- **Không có encoder Draco/meshopt/KTX2 trong trình duyệt** — GLB Compressor
  chỉ quantize + downscale texture; Texture Compressor chỉ resize + mã hoá lại
  canvas PNG/JPG/WebP. Muốn Draco/KTX2 phải dùng tool trên máy tính.
- **Không xuất được FBX trong trình duyệt** — three.js không có FBX writer;
  mọi lựa chọn đích FBX đều bị vô hiệu kèm giải thích (Converter, GLB/OBJ/STL
  Converter). Hướng dẫn xuất GLB rồi dùng Blender.
- **Decimation là xấp xỉ** — edge-collapse gộp cạnh ngắn nhất (js/lod.js),
  không dùng quadric metric, KHÔNG phải QuadriFlow; chi tiết mỏng có thể mềm đi.
- **File rigged → xuất thành GLB tĩnh** (optimizer/compressor/converter):
  skin/binding không giữ lại, theo quyết định user 2026-11-29 cho LOD/Texture.
  OBJ/STL đích chỉ giữ hình học (mất animation, skin, morph, material PBR).
- **FBX chỉ đọc header + đếm regex** (Validator/Metadata): không parse toàn bộ
  cây node FBX. Hash chỉ SHA-256 (MD5 không có trong WebCrypto).
- **Texture Atlas chỉ ghép ảnh**, KHÔNG tự remap UV của mesh (mapping JSON để
  remap tay/tool khác); shelf packing tự viết, không phải MaxRects.
- **Texture Converter không đóng gói ZIP** — tải từng file; JPG mất alpha.
- **Các số ước tính đã ghi rõ là ước tính**: draw call, bộ nhớ (Model
  Statistics), thể tích STL (giả thiết lưới kín), dung lượng texture theo RGBA
  đã giải nén (Texture Inspector).
- **Chưa test trên trình duyệt/phone thật** (chỉ Node harness + `node --check`);
  loader/Viewer chạy qua CDN three r160 nên cần mạng khi mở trang.
- **index.html CHƯA cập nhật badge** — 20 tool vẫn ghi "Sắp ra mắt" trên trang
  chủ. Theo brief, parent cập nhật sau khi vòng 4 xong (đang chờ đẩy chung).

## Ghi chú nhỏ

- Định dạng file JSON kết quả harness không thống nhất: 5A/5C có `pass`/`fail`
  ở top-level, 5B/5D lồng số đo nv2 trong `results` (số PASS chỉ in ra stdout).
  Không ảnh hưởng kết quả; nên thống nhất ở vòng sau nếu cần.
- Worker 5D tìm và sửa 1 bug trong lúc làm: `detectFormat` so sánh magic FBX
  21 ký tự gồm byte `\0` cuối nên không nhận FBX nhị phân thật — đã sửa thành
  20 ký tự + kiểm tra byte 20 = 0, có test hồi quy.
