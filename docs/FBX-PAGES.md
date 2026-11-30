# Danh mục FBX — Demo-Game3D

15 trang FBX dùng three.js r160 qua CDN (import map chuẩn `three` + `three/addons/`,
pin `three@0.160.0` qua jsdelivr — mẫu lấy từ `tools/gltf-viewer.html` dòng 8–11),
thêm vào danh mục ở `index.html` (mục "Danh mục FBX — 15 công cụ", đúng 15 dòng link,
mỗi trang 1 dòng). Không đẩy GLB/binary lên GitHub; các trang chỉ xuất file để tải về.

Trạng thái: xong 15/15 trang, test Node **1.391 PASS / 0 FAIL** (15 suite FBX, chạy lại
ngày 2026-11-30) + module .blend **57 PASS / 0 FAIL**. Full-tree suite gần nhất:
7.399 PASS / 6 FAIL, 90 suite — 6 FAIL đều ngoài phạm vi FBX (test-i18n 3 FAIL cũ ở
cleaner-app/lod-app/texture-app; test-blender-addons-real 3 FAIL neck H=1.8/H=1.0).
Bằng chứng trình duyệt: `~/workspace/fbx-pages-test/<trang>/` (ngoài repo).

> Chưa kiểm trên điện thoại thật. Kiểm chứng trình duyệt là headless Chromium trên VM;
> Chromium trên VM không ra được jsDelivr qua egress proxy nên probe route CDN sang
> mirror three r160 local byte-identical — HTML giao vẫn trỏ CDN thật.

## 1. Bảng danh mục (15 trang)

| # | Trang | Tính năng chính | Test Node | Kiểm chứng trình duyệt |
|---|---|---|---|---|
| 1 | [tools/fbx-viewer.html](sandbox://workspace/Demo-Game3D/tools/fbx-viewer.html) | Nạp .fbx (kéo-thả/chọn), OrbitControls, solid/wireframe, hiện/ẩn skeleton, danh sách clip + phát/dừng, danh sách xương, thống kê verts/tris/bones/clips/materials, auto-fit, chụp PNG | 86/0 | probe4 16/0, 0 error, overflowX=0 mọi cỡ; ảnh goblin + skeleton, 145.059 verts / 52.740 tris / 41 bones |
| 2 | [tools/fbx-converter.html](sandbox://workspace/Demo-Game3D/tools/fbx-converter.html) | FBX → GLB / OBJ / STL ASCII+nhị phân / JSON dump; batch nhiều file; chọn clip; giữ/bỏ animation/skin; cảnh báo mất skin khi sang OBJ/STL (xử lý kèm cảnh báo, không chặn); xuất texture nhúng ra PNG (best-effort) | 82/0 | boss1 → GLB 9.000.032 B parse lại KHỚP (1 mesh/49 node/1 skin/3 clip); Mixamo → GLB đầy đủ 12.010.064 B, bỏ anim 11.992.756 B (0 clip), bỏ skin 8.622.480 B (0 skin); Hủy thật đã chứng minh (6/6) |
| 3 | [tools/fbx-inspector.html](sandbox://workspace/Demo-Game3D/tools/fbx-inspector.html) | Chi tiết xương / animation / material / track; sửa nhãn version FBX, height 101 m → 1,011 m (UnitScaleFactor) | 59/0 | 4 FBX thật, 0 console error, bảng khớp 41/41 + 21/21 xương |
| 4 | [tools/fbx-to-bvh.html](sandbox://workspace/Demo-Game3D/tools/fbx-to-bvh.html) | Trích animation xương trong FBX ra BVH (tái dùng luồng BVH của repo, chỉ đọc) | 61/0 | Sửa lỗi thật: BVH root ×100 với file Blender (48 m → 0,48 m, dòng MOTION đầu `0.0000 0.4800 0.0300`); 6/6 clip từ nv2/nv3 Anims, mapping 21/21 |
| 5 | [tools/fbx-animation-player.html](sandbox://workspace/Demo-Game3D/tools/fbx-animation-player.html) | Phát clip gốc trong FBX: timeline + tua, playlist, tốc độ, lặp, bảng góc xương; CHỈ XEM, không rig/mapping | 123/0 | Chưa probe browser sau sửa parseAsync (xem §5); trước đó chỉ checklist |
| 6 | [tools/fbx-auto-gen-ai.html](sandbox://workspace/Demo-Game3D/tools/fbx-auto-gen-ai.html) | 1 nút chạy toàn bộ pipeline FBX (xem §2); nhận cả .blend (xem §3) và .glb đã chuyển đổi | 89/0 | Pipeline đủ 7/7 trên mesh-only (GLB 23.584 B, 64 joints, 1 clip); sau .blend: GLB rigged chạy 7/7, Test Rig 75 PASS, Mapping 23/23 (100%) |
| 7 | [tools/fbx-optimizer.html](sandbox://workspace/Demo-Game3D/tools/fbx-optimizer.html) | Giảm tris + resize texture + dedupe cho FBX theo tier (&lt;1MB / 700K / 500K / 300K) | 101/0 | Chưa probe browser; decimate thật trên 5 FBX (Mixamo 47k → 2.331 tris ở tier 700K); texture chiếm phần lớn kích thước file nên tier cần resize texture về 512 |
| 8 | [tools/fbx-retarget.html](sandbox://workspace/Demo-Game3D/tools/fbx-retarget.html) | Gắn clip từ FBX nguồn lên rig FBX đích; mapping nv2→Mixamo 21/21 (100%); đo góc trước/sau; xuất GLB | 137/0 | Probe 20/22: map Run 21/22 track (95%), smoke xoay LeftArm 30° → mesh dịch tối đa 176,6 mm (2000/2000 đỉnh), đo góc 21 khớp tốt / 2 lệch nhẹ / 0 chênh lớn (Δ max 6,3°); GLB xuất 12.045.312 B (1 animation `Run (retarget)`). 2 FAIL: 1 là artifact VM chậm (download event >120 s, thử lại đã xuất được), 1 là tràn 390px (xem §6) |
| 9 | [tools/fbx-merger.html](sandbox://workspace/Demo-Game3D/tools/fbx-merger.html) | Gộp nhiều FBX thành 1 scene (cạnh nhau/chồng tại gốc), chuẩn hóa chiều cao, đổi tên khi trùng, xuất GLB | 87/0 | 46/46 check, 0 console error: Mixamo+nv2 → 62 xương, 4 clip, 97.000 tris, GLB 24.627.552 B (đọc lại: 2 mesh/2 skin/4 anim); 3 file → GLB 37.129.084 B, đúng 1 clip theo chọn tay |
| 10 | [tools/fbx-splitter.html](sandbox://workspace/Demo-Game3D/tools/fbx-splitter.html) | Tách từng clip trong 1 FBX ra file riêng; hủy thật; sửa material leak, crash texture .fbm | 46/0 | Browser 102/0 (3 lần chạy): 8 GLB mẫu, mỗi file tách ra mở lại đúng 1 clip |
| 11 | [tools/fbx-pose-editor.html](sandbox://workspace/Demo-Game3D/tools/fbx-pose-editor.html) | Chỉnh tư thế từng khớp bằng slider X/Y/Z ±60°, reset từng xương/toàn bộ, preset session, xuất GLB mang tư thế, cảnh báo vượt `DEFORM_DEG=15°` | 55/0 | Xuất GLB rest 12.059.208 B + pose 12.059.220 B (matrix `mixamorigRightArm` khác bản gốc → tư thế 40° đã nướng vào GLB); slider Z 45° → lệch đo 45,0°; preset nạp lại 40,0° |
| 12 | [tools/fbx-auto-gen-ai-animation.html](sandbox://workspace/Demo-Game3D/tools/fbx-auto-gen-ai-animation.html) | Tự sinh 12 clip Basic States (procedural, thích ứng dạng cơ thể) + retarget 12 clip mocap CMU thật; kiểm biến dạng + tự sửa từng clip, PASS/FAIL từng clip | 115/0 | 27 clip: thô 25 PASS/2 FAIL → sau tự sửa 25/25 PASS; sinh xong 12 clip PASS 12/0 trên trang (sau .blend) |
| 13 | [tools/fbx-clip-library.html](sandbox://workspace/Demo-Game3D/tools/fbx-clip-library.html) | Duyệt + gắn 81 clip procedural và 12 clip CMU lên file FBX; xuất GLB kèm clip đã chọn | 106/0 | Browser: 93/93 clip, XBot 65 bones, mapping 20/23, gắn 2 procedural + 1 CMU Walk, GLB xuất 4.882.292 B (3 animation, glTF v2) |
| 14 | [tools/fbx-animation-mixer.html](sandbox://workspace/Demo-Game3D/tools/fbx-animation-mixer.html) | Trộn 2 clip thành 1 clip mới (chunked async, % thật + Hủy thật) | 146/0 | Chưa probe browser đầy đủ (chỉ kiểm logic); đã sửa % giả + chọn clip cũ |
| 15 | [tools/fbx-pose-library.html](sandbox://workspace/Demo-Game3D/tools/fbx-pose-library.html) | Thư viện 28 tư thế (Đứng 9 / Chào 4 / Chiến đấu 9 / Ngồi-nằm 6), tìm + lọc, áp lên FBX đã rig, xuất GLB | 70/0 | 6 tư thế đã xem bằng mắt (T-pose tay ngang, salute tay lên trán, bow cúi, kneel quỳ 1 gối…); 390px không tràn, 0 pageerror; GLB bow 12.456.752 B. Hạn chế: ngồi/quỳ chỉ xoay khớp, hông không hạ (ghi rõ trên trang); thieulam-Mixamo.fbx có 0 xương nên không áp được tư thế nào |

## 2. FBX Auto Gen AI (trang chính của đợt mở rộng)

1 nút chạy toàn bộ pipeline FBX tự động: nhập FBX → phân tích (rig? clip? texture?
tỉ lệ? hướng? biến dạng?) → tự sửa theo luật đo được → tự rig nếu mesh-only →
mapping → gắn clip → phát thử → xuất GLB. Mỗi bước hiện % + tên bước + Hủy thật
qua `js/autogen-progress.js` (chỉ import). Engine tự sửa biến dạng tái dùng
`js/autogen-ai-fix.js` / `js/rigbiendang.js` bằng import (điều phối Rigbiendang sở hữu).

**TRUNG THỰC bắt buộc (ghi trên giao diện + ở đây):** chạy hoàn toàn trong trình duyệt
theo luật đo được, KHÔNG phải model AI cloud, KHÔNG gọi API ngoài, không tải file lên
máy chủ. Trình duyệt không xuất FBX trực tiếp — xuất GLB rồi đổi sang FBX bằng Blender
(File → Import GLB → Export FBX) nếu cần.

Giới hạn đã đo: file rigged probe chưa xong (VM quá tải, Test Rig chậm trên 150k verts);
engine báo trung thực phần không sửa được (Test Rig 51/70, Neck FAIL — thiếu callback
runNeckAutofix/rebind/fixPose/remap, thuộc phần tích hợp của điều phối Rigbiendang).

## 3. Import file .blend (Blender 5.1) — gắn vào Auto Gen AI

Đầu vào mới bên cạnh .fbx/.glb trên 2 trang Auto Gen AI (chính + Animation). Không tạo
trang riêng — .blend chỉ là bước đầu vào của pipeline Auto Gen AI, không đủ lý do
thành trang độc lập.

### 3.1 Trung thực bắt buộc

Trình duyệt KHÔNG đọc hết được file .blend (định dạng riêng của Blender, cấu trúc DNA
nhị phân, không có three.js BlenderLoader, không có bộ giải mã JS hoàn chỉnh). Phần
chạy trong trình duyệt chỉ làm những gì đo được thật; giới hạn này ghi rõ trên giao
diện và trong báo cáo phân tích của trang.

**Đọc được thật** (`js/blend-import.js`, test 57/0): header 12 byte ("BLENDER", cỡ con
trỏ 4/8, endianness, version 3 số — "510" = 5.1; chấp nhận 2.8x–5.x), phát hiện file
nén gzip (magic 1F 8B) + giải nén bằng DecompressionStream, danh sách file-block
(mã 4 ký tự, kích thước, địa chỉ, chỉ số SDNA, số lượng) + đếm theo loại
(OB object, ME mesh, MA material, AR armature, AC action, CA camera, LA đèn…),
đọc khối SDNA + trích TÊN object/mesh/armature/action (tên ID nằm sau offset
4×pointerSize, tối đa 66 byte).

**Không đọc được** (`BLEND_LIMITS`, luôn có trong `analyzeBlend().unreadable`):
đỉnh mesh, skin weight, curve animation, modifiers, materials/textures, shape keys.

### 3.2 Đường chuyển đổi thật

Kèm 2 script Python chạy TRONG Blender (tải về được từ trang):
`scripts/export_blend_to_glb.py`, `scripts/export_blend_to_fbx.py`
— UI: Scripting → Open → Run; CLI: `blender --background file.blend --python
<script> -- out.glb` (mặc định xuất cạnh file .blend, tên `*-from-blend.glb/.fbx`).
GLB: `export_format='GLB'`, apply transforms. FBX: forward `-Z`, up `Y`,
`apply_unit_scale`, `bake_space_transform`, `add_leaf_bones=False`.

Luồng trên trang: kéo .blend vào → phân tích (bước 0, % + Hủy thật) → báo cáo
version/số block/tên + phần không đọc được → hướng dẫn chuyển đổi (2 nút tải script
+ lệnh CLI copy được) → kéo file GLB/FBX đã chuyển đổi vào → trang nhớ `pendingBlend`
và chạy tiếp pipeline, báo cáo ghi "Tiếp tục từ file .blend <tên> (Blender <version>)"
(khớp tên gốc thì ghi khớp, không khớp vẫn tiếp tục nhưng ghi rõ không khẳng định
cùng nguồn).

### 3.3 Kiểm chứng .blend (đã đo)

- Test Node: `test/test-blend-import.js` **57 PASS / 0 FAIL** (fixture tổng hợp:
  header 5.1/2.93, pointer 4/8, little/big endian, gzip round-trip bằng
  DecompressionStream thật của Node 24, SDNA structCount=42, truncated).
  `python3 -m py_compile` cả 2 script OK. test-i18n giữ 45/3.
- Trình duyệt (fixture .blend TỔNG HỢP — VM không có Blender nên KHÔNG có file
  .blend thật để kiểm; không bịa kết quả file thật): plain 5.1 → 5 block,
  OBCube/MECube/ARArmature/ACWalk, đúng giới hạn không đọc được; header sai "5AB"
  và file không phải blend báo lỗi đúng; tải 2 script py được (1.913 B + 2.167 B).
- GLB tiếp tục: trang chính nạp `nhanvat2_Rigged.glb` sau .blend → pipeline 7/7,
  Test Rig 75 PASS (ngưỡng 70), Mapping 23/23 (100%), Idle phát thử (RightHand
  6,7 mm), xuất GLB 2,86 MB. Trang Animation: sinh xong 12 clip PASS 12/0.
  390/768/1919 không tràn, 0 pageerror, 0 console error mới (cả 2 trang).
- **Lỗi thật đã tìm + sửa:** file .blend gzip làm trang kẹt vô hạn — (A)
  `DecompressionStream` TREO vĩnh viễn (không resolve/không reject) trên cả 2 bản
  Chromium của VM; (B) báo cáo gzip sẽ ghi sai (fileSize/compressed của buffer sau
  giải nén). Sửa: `decompressBlendGzipTimed()` (race timeout 15 s, lỗi rõ ràng
  hướng dẫn xuất trong Blender) + `applyBlendGzipInfo()` (khôi phục compressed +
  fileSize gốc) trong cả 2 file app (không sửa `blend-import.js`). Đường "Nén: gzip"
  thành công chỉ chứng minh được qua render module + test Node — **chưa kiểm trên
  Chrome thật (điện thoại)**: cần user mở file .blend nén gzip thật trên điện thoại
  để xác nhận.

## 4. Trang KHÔNG làm (đã kiểm kê, có lý do)

| Trang đề xuất | Quyết định | Lý do |
|---|---|---|
| FBX Batch Converter | BỎ | FBX Converter đã làm batch nhiều file (hàng đợi, convert-all, Hủy giữa chừng) |
| FBX Texture Extractor | BỎ | FBX Converter đã có nút "Xuất texture nhúng ra PNG" (best-effort) |
| FBX Animation Retarget | BỎ | Trùng FBX Retarget (gắn clip lên rig FBX) |
| FBX Animation Export | BỎ | Trùng FBX Splitter (tách clip) + FBX Converter (chọn clip khi xuất GLB) |

## 5. Bài học: `loader.parseAsync` + `fbx.scene` (lỗi 100% nạp FBX)

FBXLoader r160 KHÔNG có `parseAsync` (chỉ GLTFLoader/GLTFExporter có) và `parse()`
trả về THREE.Group trực tiếp, KHÔNG phải `{scene}` như GLTFLoader. Hai trang
(Animation Player, Retarget) đã gọi `await loader.parseAsync(buf, '')` +
`fbx.scene` nên không nạp được file FBX nào trong trình duyệt, trong khi test Node
chỉ kiểm helper thuần nên không bắt được. Đã sửa cả 2 trang về
`const fbx = loader.parse(buf, '');` + dùng Group trực tiếp, kèm check hồi quy
trong test (Player 119 → 123, Retarget 133 → 137). Tất cả trang FBX còn lại đã
grep xác nhận dùng `loader.parse` đúng. Lưu ý đối chiếu: GLTFLoader thì CÓ
`parseAsync` (dùng cho đầu vào .glb sau .blend).

## 6. Phân biệt Pose Editor với Animation Player (chống trùng)

- Animation Player CÓ, Pose Editor KHÔNG: phát clip (`AnimationMixer`), tua timeline
  (`#seek`), playlist/tự phát clip tiếp, tốc độ, lặp, bảng góc xương.
- Pose Editor CÓ, Player KHÔNG: slider xoay X/Y/Z từng xương ±60°, reset từng
  xương/toàn bộ, preset session, xuất GLB mang tư thế, cảnh báo vượt `DEFORM_DEG=15°`,
  chọn xương highlight trên viewport. Test khóa lại (assert không `AnimationMixer`,
  không id `seek/playlist/btn-play/...`); trên trang có dòng phân biệt.

## 7. Còn mở / giới hạn nói thật

1. **Tràn ngang 390px (hệ thống, 24 trang):** FBX Retarget còn tràn 634px ở 390px
   (layout 2 cột không xếp chồng, `aside.state` 320px ở left=314); FBX Converter
   tràn 634px ở 390px nên nút Hủy bị che ở 390px (hoạt động ở 1280px). FBX Merger
   đã sửa được bằng `<style>` riêng của trang — cùng cách sửa áp dụng được cho
   Retarget/Converter khi có lệnh.
2. **`js/fbx-viewer-app.js` tự-init gây lỗi chéo trang:** module này chạy `initApp()`
   trên mọi trang import nó và crash ở `$('opt-bones')` null → 1 console error mỗi
   lần tải trang (Pose Editor, Merger gặp). Cần chủ file FBX Viewer sửa: chỉ init
   khi có phần tử riêng của viewer. Các trang mới tránh import module này (tự định
   nghĩa lại helper cần thiết, có ghi chú).
3. **Chưa kiểm trên trình duyệt thật/điện thoại:** tất cả các trang; file .blend
   thật chưa có để kiểm (mục 3.3); gzip .blend trên Chrome thật chưa kiểm.
4. **Chụp PNG chưa chứng minh được (Pose Editor):** main thread kẹt render
   SwiftShader dưới tải VM nặng (timeout 120–180 s, 3 lần) — cần chạy lại khi VM rảnh.
5. **Thiếu ảnh minh họa:** Merger thiếu 2 ảnh 1280/768px (probe screenshot timeout
   dưới tải VM; chức năng 2 cảnh đó vẫn xanh).
6. **GLB xuất ra lớn hơn FBX đầu vào** (~3,1× ở Merger: buffer float thô + key
   animation) — UI hiện rõ trước/sau, không giấu.
7. **Pose Library:** ngồi/quỳ chỉ xoay khớp, hông không hạ; thieulam-Mixamo.fbx có
   0 xương nên không áp được tư thế nào (tính chất file, không phải lỗi trang).
8. **6 FAIL full-tree ngoài phạm vi FBX** (mục đầu file) — thuộc điều phối khác.
9. `js/viewer-app.js` (đã xóa local) vẫn còn mồ côi trên GitHub — không trang nào
   tham chiếu; user có thể xóa qua web UI.
