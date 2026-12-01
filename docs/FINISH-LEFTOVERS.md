# Làm nốt tính năng còn dang dở — Demo-Game3D

- **Ngày làm:** 2026-11-30 (kiểm kê ~19:30 +07, làm 19:32–20:30 +07). User yêu cầu 19:15 +07: "làm nốt các tính năng còn dang dở ở tất cả các trang ví dụ mesh-cleaner.html, nhiều nhất có thể dài nhất có thể".
- **Kiểm kê:** `~/workspace/finish-leftovers-test/INVENTORY.md` (234 dòng, 19 mục làm-nốt / ~90 mục thuộc sửa-tất-cả / 16 mục builder khác / 11 mục chờ user quyết hoặc không làm được trong trình duyệt / 12 mục đã sửa xong rồi).
- **Quy tắc vòng này:** mỗi tính năng chạy thật đầu-cuối, không toast giả, không nút "thành công giả". Tính năng không làm được trong trình duyệt thì ghi rõ giới hạn thật. KHÔNG đẩy GitHub.
- **Sự cố hạ tầng:** daemon restart 2 lần (19:48 +07 và 20:24 +07) giết cả 2 đợt builder (10 builder con). Điều phối viên tự kiểm chứng lại toàn bộ từ đĩa (node --check, chạy lại test, đọc code, xem ảnh) và viết doc này từ số đo tự kiểm. Bằng chứng builder để lại ở `~/workspace/finish-leftovers-test/p1/` → `p5/`.

## Kết quả kiểm chứng (điều phối viên tự chạy lại)

| Test | Kết quả tự chạy | Nhóm |
|---|---|---|
| test-finish-p1.js | 78 PASS / 0 FAIL | P1 |
| test-cleaner.js | 150 PASS / 0 FAIL (chạy dở — hết 110 s timeout trước khi in tổng; 0 FAIL trong 182 dòng log) | P2 |
| test-lod.js | 66 PASS / 0 FAIL | P3 |
| test-texture.js | 79 PASS / 0 FAIL | P3 |
| test-round5a.js | 251 PASS / 0 FAIL | P4 |
| test-round5b.js | 400 PASS / 0 FAIL | P4 |
| test-round5c.js | 323 PASS / 0 FAIL | P4 |
| test-round5d.js | 217 PASS / 0 FAIL | P4 |
| test-basicrig.js | 90 PASS / 0 FAIL | P5 |
| test-basicrig-human.js | 141 PASS / 0 FAIL | P5 |
| test-basicai.js | 80 PASS / 0 FAIL | P5 |
| test-basicaccurig.js | 73 PASS / 0 FAIL (số từ lần chạy của builder, 20:22 — lần chạy lại của điều phối viên hết 55 s timeout, chưa xong) | P5 |
| test-retopology.js | chưa có tổng (chạy chậm, hết timeout; A3-5 chỉ kiểm bằng đọc code) | P3 |
| test-advanced-animation.js | **59 PASS / 1 FAIL** — xem mục "Lỗi mới do coordinator khác" bên dưới | ngoài vòng |

- node --check sạch 24/24 file đã sửa (cleaner, lod, export, texture, retopology-app, texture-atlas/converter-app, basicaccurig, basicai, basicrig-ik/human/weights, basicai-splineik, i18n, các test mới).
- Full suite toàn cây CHƯA chạy xong (3 lần restart giết tiến trình; log dở `/tmp/fullsuite.log` chỉ có 6 test đầu). Cần chạy lại `~/workspace/animation-redesign-test/run-full-suite.sh` khi máy rỗi để lấy tổng.

## P1 — 3 trang placeholder (A1-1, A1-2, A1-3, A5-2) — XONG, đã kiểm

| Mục | Trước | Sau (đã kiểm) |
|---|---|---|
| Landscape Studio (`tools/landscape.html`) | 12 dòng placeholder | Trang đầy đủ: 5 preset (Đồng bằng / Đồi / Núi / Đảo / Hẻm núi), tham số hạt giống/độ cao/mực nước/mật độ cây/kích thước lưới, xuất ảnh PNG + xuất GLB cảnh quan. Ảnh thật 1280px: đảo có cây 66, đỉnh 9.409, tam giác địa hình 18.432. |
| Physics — 12 phòng thí nghiệm (`tools/physics.html` + `js/physics-app.js`, `js/physics-core.js`) | "đang xây dựng" | Đủ 12 phòng, mỗi phòng chạy thật + tham số + số đo trực tiếp. Test khẳng định đúng 12 lab, id duy nhất, đủ 12 tên (Ném xiên, Con lắc, Lò xo, Va chạm, Rơi tự do, Mặt phẳng nghiêng, Sóng, Thấu kính, Mạch điện, Chuyển động tròn, Ma sát, Cân bằng lực). Ảnh thật: phòng 12 Cân bằng lực hiện Hợp lực R 12.81 N, góc 68.66°. |
| Asset Pipeline (`tools/pipeline.html`) | "đang xây dựng" | Lộ trình 6 bước có hướng dẫn (nhập 1 lần, mang theo qua IndexedDB checkpoint sau mỗi bước, tải lại trang vẫn tiếp tục). Giới hạn thật ghi ngay trên trang: retopology ở đây là edge-collapse (không phải QuadriFlow/OpenVDB); tool độc lập không đọc checkpoint nên mở tool đó phải nhập lại; file đã rig chỉ xử lý hình học. Ảnh chụp là trạng thái trống ("Chưa nhập file") — 6 bước chưa thấy trong ảnh, chỉ kiểm bằng test. |
| A5-2 chữ trạng thái | Card physics/pipeline ghi "đang xây dựng" | Đã cập nhật `index.html` (2 card) + key home trong `js/i18n.js`. |

## P2 — Mesh-cleaner (A2-1 → A2-4) — XONG ở mức Node, trình duyệt chưa chứng minh được

| Mục | Trước | Sau (đã kiểm) |
|---|---|---|
| A2-1 non-indexed | `removeDegenerate`/`compactGeometry` return 0 khi `!geo.index`, UI báo 0 lỗi | Tạo index tạm từ thứ tự đỉnh rồi làm sạch thật. Test-cleaner §11b: file `nv2-nonindexed.glb` 1 primitive, không index — đã chạy qua làm sạch. |
| A2-2 "Xuất GLB đã retopology" | Chỉ toast, không tạo file | Nối sang retopology edge-collapse thật (`js/retopology.js`, chỉ đọc) rồi xuất GLB thật. Test-cleaner §11: 37.613 → 23.346 verts, quadsApprox 12.500, 0 mặt suy biến, độ lệch mean 9,7 µm (< 1 mm), max 1,39 mm (< 10 mm). |
| A2-3 chuỗi "QuadriFlow tốt nhất theo số đo" | Chuỗi cứng, không phép đo | Tính từ tỉ lệ cạnh sắc đo thật (góc dihedral > 30°, `countSharpEdges`): < 5% → organic, > 25% → hard-surface, giữa → hỗn hợp; chưa nhập file thì ghi rõ "sẽ tính sau khi nhập", không bịa band. |
| A2-4 "Tải lên" trùng "Nhập GLB" | 2 nút cùng `openFile` | Đã gộp/bỏ nút trùng trên trang mesh-cleaner (probe của builder: "no duplicate Tải lên button" PASS). Mẫu trùng còn lặp ở nhiều trang round-5 khác — ghi nhận, chưa sửa các trang đó. |

**Giới hạn P2:** probe trình duyệt của builder FAIL ở bước nhập file (`ERR_NO_SUPPORTED_PROXIES` + file-picker không mở được trong môi trường VM) nên KHÔNG có ảnh chứng minh nhập → làm sạch → xuất trên trình duyệt thật; bằng chứng đứng được là test Node (150 PASS / 0 FAIL, chạy dở do timeout). Cần kiểm lại bằng trình duyệt thật khi môi trường ổn.

## P3 — Đo/xuất chính xác (A3-1 → A3-5, A5-1) — XONG, đã kiểm (trừ A3-5 chỉ đọc code)

| Mục | Trước | Sau (đã kiểm) |
|---|---|---|
| A3-1 LOD độ lệch + xuất tất cả mức | Bảng chỉ có tris/verts/%; `exportCurrent` chỉ xuất mức đang chọn | `measureLODDeviation` trong `js/lod.js` tái dùng `measureDeviation` của `js/retopology.js`; có nút xuất tất cả mức. test-lod 66/0. |
| A3-2 export track `unit:'m'` (hips bob) | `js/export.js:61` bỏ qua track `m` | Xuất thành 1 VectorKeyframeTrack `.position` tuyệt đối/bone (`buildMetrePositionTracks`, pure). Điều phối viên tự kiểm trực tiếp: base Hips Y=1,0 + bob 0,05 → 1,05, PASS; clamp ngoài khoảng PASS. |
| A3-3 Texture mặc định ngược site thật | Mặc định 512 px, plan luôn thêm bước nén | Mặc định giữ 1024 + format gốc; thêm trạng thái "Không có gì để tối ưu" + vô hiệu nút Apply khi plan rỗng. test-texture 79/0. |
| A3-4 texture sai slot multi-material | `usedCanvases[mi % usedCanvases.length]` | Map theo glTF texture index / theo slot (`TEXTURE_SLOTS`: map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap); các slot chung 1 source image được thay cùng lúc. test-texture 79/0. |
| A3-5 retopo panel NGUỒN thiếu 5 trường | Chỉ tên/KB/mesh/tris/verts/cao/bones | Thêm Materials, Textures, Animations, Rigged Yes/No, Format (đếm qua traverse như `analyzer-app.js`). Chỉ kiểm bằng đọc code — test-retopology chưa chạy xong. |
| A5-1 Analyzer DCC/Game lệch nhẹ | Web 95 / Game 95 (+1) / DCC 93 (−3), chưa ghi | Đã ghi rõ độ lệch còn lại trong docs (không ép số — công thức thật không công bố). |

## P4 — Round-5 converter/viewer (A4-1 → A4-3) — XONG, đã kiểm

| Mục | Trước | Sau (đã kiểm) |
|---|---|---|
| A4-1 Texture Atlas không remap UV | Chỉ ghép ảnh; mapping JSON remap tay | ĐÃ LÀM remap thật trong trình duyệt: hàm `remapUVs` + nút "Xuất GLB (UV đã remap)" (chỉ cho phép khi mỗi primitive dùng đúng 1 texture trên 1 bộ UV, UV float32 trong [0,1]); kèm script Blender `remap_uv_atlas.py` cho trường hợp không đủ điều kiện. Bằng chứng: `nhanvat2_1-atlas-remapped.glb` 6.591.208 B + `atlas-nhanvat2_1.png` trong `p4/evidence/`. |
| A4-2 Texture Converter không đóng ZIP | Tải lẻ từng file | ZIP store tự viết (stored, không nén, không cần thư viện ngoài) + nút tải tất cả trong 1 file ZIP; vẫn giữ tải lẻ. |
| A4-3 JSON harness không thống nhất | 5A/5C có `pass`/`fail` top-level, 5B/5D chỉ lồng trong `results` | Schema chung `round5/v1` (`test/test-round5-schema.js` + `writeRound5Report` dùng chung); cả 4 harness chạy lại: 251/0 + 400/0 + 323/0 + 217/0, kết quả không đổi. |

## P5 — Nâng cấp xấp xỉ (A6-1, A6-2) — XONG, đã kiểm

| Mục | Trước | Sau (đã kiểm) |
|---|---|---|
| A6-1 nút Bước 1 basicaccurig chạy trên file cũ lúc nhập lại | Chỉ nút cổ được khóa | Mở rộng khóa `S.running` cho mọi nút Bước 1 (prep/autofix/detect/neck): đang nhập thì khóa hết + báo "Đang nhập file — chờ nhập xong rồi bấm lại". test-basicaccurig 73/0 (số của builder; lần chạy lại hết timeout). |
| A6-2 IK / Bone Heat / Weight Paint / BVH chính xác hơn | FABRIK 2–3 xương, Bone Heat Gaussian+Laplacian, Weight Paint hình cầu, BVH bỏ root motion | N-bone FABRIK + pole alignment (`js/basicrig-ik.js`, `poleDeviationDeg`); Bone Heat per-bone sigma + heat-diffusion Jacobi (`js/basicrig-weights.js`); BVH giữ root motion (`extractRootMotion` từ `js/rig-rootmotion.js` trong `js/basicai.js`). test-basicrig 90/0, test-basicrig-human 141/0, test-basicai 80/0. Giới hạn còn lại: không phải solver voxel + linear-solve như Blender thật — đã ghi trong code. |

## Lỗi mới do coordinator khác (ngoài vòng này — KHÔNG sửa)

- **test-advanced-animation.js: 59 PASS / 1 FAIL** (chạy lại 2 lần, xác định): check `mm: exact query retrieves the same frame` — KD-tree trả về frame KHÁC nhưng có feature giống hệt (`dist=0.0e+0`). Điều phối viên tự đo: frame 1234 có **2.335 frame trùng feature hệt nhau** trong DB 4.460 frame / 83 clip. Nguyên nhân: điều phối đa dạng cơ thể đang sửa `js/packs.js` (thêm pack quadruped 4 clip + pack monster-forms 9 clip: winged/four-armed/centaur/snake/spider/floating — mtime 19:51 +07) và `js/rig.js` (20:29 +07), làm đổi nội dung DB motion-matching so với lần full suite 4.636/0 lúc 18:07. Check này vốn đã giòn (chính test ghi chú: "Two frames can tie exactly… so the check is on the DISTANCE, not on frame identity"). Thuộc về điều phối đa dạng cơ thể (hoặc sửa test so khoảng cách thay vì identity) — vòng này KHÔNG chạm `js/packs.js` / `js/rig.js` / `test-advanced-animation.js`.

## Chưa xong / chưa kiểm chứng được

- Full suite toàn cây chưa có tổng (3 lần restart giết tiến trình).
- test-cleaner chưa có tổng cuối (150 PASS / 0 FAIL trong log dở, hết timeout).
- test-retopology chưa có tổng (chạy chậm, hết timeout).
- P2 chưa chứng minh được bằng trình duyệt thật (probe FAIL do môi trường VM: proxy + file-picker).
- P3 chưa có ảnh trình duyệt (thư mục `p3/` trống do builder chết trước khi chụp).
- P5 chưa có thư mục bằng chứng (builder chết trước khi tạo).

## Không làm trong vòng này (theo brief — chỉ liệt kê)

- Vòng-6 rig rebuild (user đã HỦY 2026-11-29); job Staff FBX (user "Để sau đã"); nút "Tải 12 clip CMU từ repo" (user chưa trả lời); tích hợp loading cho animation.html + blender-addons.html (việc riêng đang chờ).
- Xuất FBX trong trình duyệt, encoder Draco/meshopt/KTX2, Meshy API thật, Text-to-Motion thật, QuadriFlow/OpenVDB thật, UniRig/model AI cloud — không chạy được trong trình duyệt, đã ghi rõ trong UI/docs.
- 16 mục thuộc builder khác (animation/blender-addons/Rigbiendang/đa dạng cơ thể/FBX/viewport) — chỉ kiểm kê, xem INVENTORY.md §C.
- ~90 mục thuộc điều phối sửa-tất-cả (2 trang chết, lỗi tải, crash, layout 390px, ~60 nút chết §5) — xem INVENTORY.md §B. Lưu ý: `docs/FULL-SITE-FIXES.md` của họ vẫn không tìm thấy trên đĩa.
- Mở rộng FBX 19:21 (FBX Auto Gen AI + Optimizer/Retarget/Merger/Splitter) — thuộc điều phối FBX; kiểm kê ghi nhận 3/7 trang đề xuất trùng chức năng đã có (Texture Extractor, Batch Converter, Pose Editor).
