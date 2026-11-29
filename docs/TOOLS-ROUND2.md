# TOOLS — ROUND 2 (2026-11-29)

Clone của 3DLabTools: 5 tool còn lại nâng từ placeholder lên bản đầy đủ +
Animation re-check theo quan sát live 2026-11-29 06:37–06:39 (trang VI,
không đăng nhập, không upload thật). Mọi số liệu post-import dưới đây đều đo
từ file nv2 thật; những gì chỉ thấy ở trạng thái trống + dialog "Công cụ này
làm gì" được ghi rõ là theo spec trống, chưa có số thật để đối chiếu.

Quy tắc chung: mọi thứ chạy local trong trình duyệt, file không upload.
Text files only, 0 file binary trong repo. Chưa thử trên điện thoại thật.

## 1. 3D Model Analyzer — tools/analyzer.html

- Bố cục 3 cột: trái "TÓM TẮT PHÂN TÍCH" + "HỒ SƠ MỨC SẴN SÀNG", giữa
  viewport, phải "CHẨN ĐOÁN". Profile mặc định "Web Ready" (Web / Game / DCC).
- Flow: 1. Import GLB/FBX · 2. Check your metrics · 3. See readiness + issues.
- Footer: "GLB · FBX · Được phân tích trong trình duyệt của bạn" +
  "Mô hình gốc · Số liệu tính cả các bản sao lưới · Kích thước theo đơn vị mô hình".
- `js/analyzer.js` (pure): tris/verts/meshes/materials/textures (+px, bytes),
  bbox, readiness score theo profile (Web: 100k tris / 2048px / 10 MB;
  Game: 200k / 4096px / 50 MB, cần rig; DCC: 500k / 8192px / 200 MB,
  topology nghiêm) + issues Critical/High/Medium/Low.
- KHÔNG có nút Export/Download — đúng UI quan sát được.
- nv2 (test/test-analyzer.js 48 PASS):
  - `nhanvat2_1.glb`: 50,000 tris, 37,613 verts, 1 mesh, 1 mat,
    3 textures 1024² (932,531 B), 0 xương — Web 92 / Game 75 / DCC 73
    (hiệu chuẩn lại vòng 3 khi có dữ liệu topology; số vòng 2 là 97/80/70);
    issues: `[Critical] NECK_NO_GEOMETRY` (0 verts trong 0.05 m — đúng lỗi
    thật của 3DLabTools) + `[High] NO_RIG`.
  - `nhanvat2_Rigged.glb`: 50,000 tris, 21 xương, 1 skin — 0 issues,
    Web 100 / Game 100 / DCC 95 (khi chưa truyền dữ liệu topology; vòng 3
    đo có topology: 2 issues Medium, Web 95 / Game 95 / DCC 93).
  - `nhanvat2_NeckFix.glb`: 52,016 tris — Web 90 / Game 73 / DCC 72
    (hiệu chuẩn lại vòng 3; lỗi cổ đã hết, vẫn mesh-only).
- Hạn chế: readiness budgets là định nghĩa của clone (tool thật chỉ quan sát
  ở trạng thái trống, không có điểm thật để đối chiếu); DCC topology không
  kiểm chứng được manifold từ số đếm — UI nói rõ thay vì fake pass; browser
  không đọc được byte size texture từ loader (chỉ có kích thước px).

## 2. Mesh Cleaner — tools/mesh-cleaner.html

- Bố cục 3 cột: trái "Thiết lập làm sạch" (TÀI SẢN + Retopology + NÂNG CAO),
  giữa viewport, phải "KẾT QUẢ LÀM SẠCH" + "ĐẦU RA" + "KẾ HOẠCH LÀM SẠCH".
- ASSET: "Up to 100 MB and about 2M triangles. Static single- or multi-mesh
  GLB." Engine retopology mặc định "Trình duyệt — Thử nghiệm" (Tự động /
  QuadriFlow — Khuyến nghị / OpenVDB — Thử nghiệm / Trình duyệt — Thử nghiệm),
  kèm cảnh báo engine thử nghiệm + ghi chú QuadriFlow.
- Viewport: toggle Original / Cleaned, Display mode Material, ĐÁNH DẤU:
  "Cạnh hở (cam)", "Cạnh non-manifold (đỏ)", "Mặt có vấn đề (đỏ)" — cả 3
  tick mặc định; overlay giới hạn 2.000 đối tượng/hạng mục.
- Flow: 1. Import a GLB · 2. Review measured issues · 3. Apply cleaning ·
  4. Export cleaned GLB. Export: "Xuất GLB đã làm sạch" + "Xuất GLB đã
  retopology" (cả 2 disabled tới khi import).
- `js/mesh-geometry.js` (pure): duplicate verts, degenerate, non-manifold,
  open edges, zero-area, isolated, normals recompute, UV seams, small
  components. Clean giữ materials/textures/animations, Undo được (giữ bản
  gốc trong bộ nhớ). Format: GLB ONLY.
- nv2 (test/test-cleaner.js 77 PASS):
  - `nhanvat2_1.glb` trước: 37,613 verts, 50,000 tris, dup 12,647, open
    edges 23,072, 0 degenerate, 0 non-manifold, 1,249 components, UV seams
    10,229. Sau clean: 24,966 verts, 50,000 tris, dup 0, open 0 —
    **zero triangle loss**. NeckFix sau clean còn 3 components (shell chính +
    trụ cổ + core đầu — shell thật, không phải lỗi).
- Hạn chế: chọn engine retopology chỉ là lựa chọn UI — KHÔNG có QuadriFlow/
  OpenVDB thật chạy trong trình duyệt; "Xuất GLB đã retopology" chỉ toast
  giải thích, không tạo file giả. Non-manifold chỉ đo + đánh dấu đỏ, không
  tự sửa. Mesh thực sự hở (không phải seam trùng) vẫn hở sau clean. Không
  đụng skinned/multi-material mesh. Morph targets bị drop khi clean.

## 3. Auto Retopology Alpha — tools/retopology.html

- 2 cột: viewport lớn + phải "RETOPOLOGY" + "NGUỒN". Preview group Original /
  Result / Wireframe (disabled tới khi import/kết quả). "Tối ưu lưới"
  (disabled), "Số quad mục tiêu" mặc định 1000, "Loại bề mặt" Hữu cơ /
  Bề mặt cứng. Ghi chú "Mục tiêu chỉ mang tính xấp xỉ…", cảnh báo Alpha.
- Flow: 1. Import GLB/FBX · 2. Set target quad count · 3. Optimize mesh ·
  4. Preview result. Formats GLB, glTF nhúng, FBX; static geometry only.
- `js/retopology.js` (pure): edge-collapse decimation về target tris =
  target quads × 2 + đo deviation (symmetric point-to-triangle, cả 2 chiều).
  Hard surface: cost ×(1 + 8·feature) với dihedral > 25° + feature-vertex
  snap. **Đây là xấp xỉ, KHÔNG phải QuadriFlow** — output là triangle mesh
  đã decimate, không phải quad flow thật; không giữ UV/materials, skin/
  bones/animations bị drop (static, bind pose).
- Export GLB chỉ xuất hiện sau khi Optimize thành công.
- nv2 (test/test-retopology.js 41 PASS):
  - `nhanvat2_1.glb` organic 50,000 → 2,000 tris (1,000 quads), deviation
    forward mean 0.34 mm / p95 1.59 / max 6.76 mm (~2.0 s); hard mode mean
    0.17 mm. Reverse deviation lớn hơn nhiều (tới 90 mm max ở NeckFix) —
    đo chi tiết mất ở vùng dày; cả 2 chiều đều hiện trong UI.
  - Cube test: hard giữ 80/96 sharp edges vs organic 45/96.

## 4. LOD Generator — tools/lod.html

- 3 cột: trái "TÀI SẢN" + "TẠO LOD", giữa viewport, phải "KẾT QUẢ LOD" +
  "ĐẦU RA". ASSET: "Up to 100 MB and about 2M triangles. Static GLB."
  3 sliders Reduction (disabled tới khi import): LOD1 50%, LOD2 25%,
  LOD3 10% ("% được giữ so với lưới gốc").
- Viewport toggle Bản gốc / LOD1 / LOD2 / LOD3 (LOD disabled tới khi tạo).
  Output: "Tạo tất cả mức LOD" + "Xuất GLB" (disabled tới khi tạo).
- Flow: 1. Import a GLB · 2. Choose reduction levels · 3. Generate LODs ·
  4. Export. Mỗi level decimate từ gốc (không chain).
- `js/lod.js` (pure): edge-collapse riêng (shortest-edge-first, heap),
  `generateLODs()`, `suggestLevels()`, `estimateGLBSize()`.
- nv2 (test/test-lod.js 53 PASS):
  - `nhanvat2_1.glb` 50,000 tris → LOD1 24,969 (49.94%), LOD2 12,454
    (24.91%), LOD3 4,974 (9.95%) — trong ±0.1pp, xa trong ±5pp yêu cầu.
    NeckFix 52,016 → 25,977 / 12,958 / 5,176. Attributes (normal/uv/skin)
    được giữ theo vertex; morph targets bị drop.
- Hạn chế: collapse theo độ dài cạnh, không có quadric error metric —
  chi tiết mỏng (ngón tay, viền áo) có thể mềm nhanh hơn decimator quadric;
  UI dặn so sánh trong preview trước khi export. Tạo LOD đồng bộ ~2–4 s
  cho mesh 50k tris (tab bận trong lúc tạo).

## 5. Texture Optimizer — tools/texture.html

- 3 cột: trái "UV, bake và texture", giữa viewport, phải results panel
  (trống). "Up to 100 MB. UV generation and baking up to 500,000 triangles.
  Static GLB."
- Viewport: toggle Bản gốc / Đã tối ưu (disabled) + checkbox "Khung dây"
  (unticked). Footer "GLB · Được xử lý trong trình duyệt của bạn. Không có
  gì được tải lên."
- Flow: 1. Import a GLB · 2. Review UV and texture · 3. Apply optimization ·
  4. Export optimized GLB. Ops: tạo UV còn thiếu (box/planar projection),
  bake AO + Normal (xấp xỉ), UV overflow check, texel density, resize,
  nén PNG / JPG / WebP. Export chỉ bật sau khi Apply.
- Ghi chú: "Baking có thể thay đổi diện mạo." + "UV và texture được tối ưu
  trong trình duyệt."
- nv2 (test/test-texture.js 72 PASS):
  - Cả 3 file cùng 3 textures: `nhanvat2_glb_normal` 270,737 B,
    `nhanvat2_glb_basecolor` 416,663 B, `nhanvat2_glb_rm` 245,131 B —
    tổng 932,531 B, đều 1024×1024 JPEG, đều dùng bởi material Tripo.
  - `nhanvat2_1.glb`: 37,613 UVs, U/V [0.0005, 0.9995], overflow 0,
    uvArea 0.5091, worldArea 2.0092 m², texel density @1024 = 515.4 tex/m
    (ok); plan resize 1024→512.
  - NeckFix: prim trụ cổ có UV toàn (0,1) → uvArea 0, texel density null —
    báo là không đo được, không fake số.
- Hạn chế: bake là xấp xỉ (AO = curvature proxy, Normal = fill theo face
  normal trong UV space) — ghi "xấp xỉ" trong UI. WebP/JPG phụ thuộc
  `canvas.toBlob` của trình duyệt. Map texture sau resize theo thứ tự
  material (multi-material có thể map sai slot). Size estimates trước Apply
  là heuristic; số thật đo từ `toBlob` sau Apply.

## 6. Animation — re-check (không rebuild)

Đối chiếu build 7 phase với quan sát mới, sửa 7 chỗ (test/test-animation-recheck.js
55 PASS):
- Thêm dialog "Đang xử lý — Nhân vật → Bộ xương → Hoạt ảnh → Retarget → Xuất"
  với đúng 5 waiting text (`Import a character` / `Waiting for character` /
  `Waiting for rig` / `Waiting for animation` / `Available after Apply`),
  step list `1. Character : Pending` (clickable), các step sau Pending + disabled.
- Next label: `Tiếp theo: Select a character or an animation`.
- Packs panel: nút `Tải lên`, label `Duyệt các gói`, form `Nguồn Tài nguyên
  hoạt ảnh` (slug + `Mở nguồn hoạt ảnh` disabled khi trống), nút `Nhập GLB
  hoạt ảnh đã retarget` dùng input riêng (trước đây dùng chung input nhân vật).
- Viewport tablist Character (selected) / Animation / Retarget (disabled,
  "Available once the character has a usable rig.").
- Retarget step Done chỉ sau Apply (không phải sau Generate); preview clip
  tính là đã chọn clip cho Animation step.
- Không đổi: 45 clips (5+40), mapping 23 roles, retarget Ready/REVIEW/FAIL,
  test-rig, export. `test-phases.js` vẫn 53 PASS.

**Known tech debt:** fix Retarget-step ở trên làm ở tầng hiển thị
(`js/app.js` `renderSteps()` sửa `stepStates.retarget` trước khi vẽ);
`js/state.js` `computeSteps()` vẫn gate retarget bằng `retargetGenerated`.
Muốn sửa sạch thì đổi gate trong `state.js` sang applied-based — nhưng
`test-phases.js:124-127` đang assert "all steps done after accept" với
`retargetResults` đã set, nên đổi gate cần cập nhật cả test đó. Để vòng sau.

## Tổng hợp test (chạy 2 lần, xem test/test-round2.js)

| Harness | PASS |
|---|---|
| test-phases.js (Round 1) | 53 / 0 FAIL |
| test-nv2.js (Round 1) | 16 / 0 FAIL |
| test-analyzer.js | 48 / 0 FAIL |
| test-cleaner.js | 77 / 0 FAIL |
| test-retopology.js | 41 / 0 FAIL |
| test-lod.js | 53 / 0 FAIL |
| test-texture.js | 72 / 0 FAIL |
| test-animation-recheck.js | 55 / 0 FAIL |
| test-round2.js (aggregator, nv2 cross-tool) | 43 / 0 FAIL |
| **Tổng** | **458 / 0 FAIL** |

`node --check` sạch trên toàn bộ `js/*.js` + `test/*.js`.
