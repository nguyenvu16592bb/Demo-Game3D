# WEAKNESSES — Rà soát liên tục Demo-Game3D (chỉ đọc, không sửa code)

- Snapshot: **2026-11-29 ~07:06 +07** (00:06 UTC). Repo lúc đọc: **74 file, 0 binary, 0 file rỗng**.
- Builder vòng 3 đang sửa code song song trong cùng thư mục — file có thể đã đổi sau thời điểm này. Các số test dưới đây là của snapshot 00:06:19 UTC, chạy trên bản copy trong `/tmp/weak-final` (không đụng repo).
- Nguồn đối chiếu: `docs/PHASES.md`, `docs/TOOLS-ROUND2.md`, `~/MEMORY.md` (kết quả test upload nv2 thật 06:55, đối chiếu clip 07:01, kiểm tra lại LOD/Texture 07:02, quyết định của user 07:05), 3 file nv2 thật trong `~/workspace/nhanvat23/` (chỉ đọc).
- Quy ước mức: **Critical** = sai quyết định user / test suite đỏ / dữ liệu sai nghiêm trọng; **High** = lệch hành vi hoặc số đo quan trọng so với tool thật; **Medium** = lệch vừa, thiếu tính năng đã quan sát, tài liệu sai; **Low** = nhỏ, dead code, mỹ thuật.

---

## Critical

### C1. LOD/Texture đang TỪ CHỐI file rigged — đi ngược quyết định của user (07:05)
- **File:** `js/skinned.js` (tạo 00:04, 8.694 B), `js/lod.js:296-303`, `js/lod-app.js` (import `skinned.js`, panel `skinned-panel`), `js/texture-app.js` (import `skinned.js`, `applyTextureBlockedUI`), `js/texture-ops.js:363` (`buildOptimizationPlan` trả `blocked: true` khi `isSkinned`)
- **Thật:** Site thật TỪ CHỐI file rigged ở LOD ("Skinned (rigged) meshes are not supported yet, because simplifying them would break the skeleton binding.") và Texture ("Skinned (rigged) meshes are not supported: re-baking them would break the skeleton binding.") — xác nhận 2 lần kiểm tra trực tiếp (06:55 và 07:02, upload lại `nhanvat2_Rigged.glb`).
- **Clone:** Code hiện tại triển khai đúng hành vi thật (từ chối + đúng từng chữ thông báo).
- **Bằng chứng:** User quyết định **07:05**: clone **KHÔNG chặn** file rigged ở LOD/Texture mà **THÊM TÍNH NĂNG xử lý file rigged** (LOD tạo mức từ hình học, Texture xử lý UV/texture, kèm cảnh báo skin/binding không được giữ lại) — làm hơn site thật ở điểm này, giống cách Retopology thật làm. Code hiện tại đi ngược quyết định này.
- **Gợi ý sửa:** Bỏ cơ chế từ chối ở LOD/Texture (giữ `js/skinned.js` chỉ làm detector + cảnh báo); LOD decimate hình học bind-pose, Texture xử lý UV/texture bình thường, hiển thị cảnh báo kiểu Retopology ("không giữ lại skin/binding"); cập nhật test (xem C2) theo hành vi mới; ghi rõ trong docs đây là tính năng vượt site thật theo quyết định user 07:05.

### C2. Test suite đang ĐỎ: `test-lod.js` CRASH + `test-round2.js` 2 FAIL
- **File:** `test/test-lod.js:269`, `js/lod.js:303`, `test/test-round2.js`
- **Thật:** Không áp dụng (nội bộ).
- **Clone:** `test-lod.js` chết giữa chừng bằng exception không bắt: `Error: Skinned (rigged) meshes are not supported yet...` tại `js/lod.js:303` (`generateLODs` throw), khi test chạy file2 `nhanvat2_Rigged.glb` — không có dòng tổng kết, harness không hoàn thành. `test-round2.js` **41 PASS / 2 FAIL**: `cleaner file1: after clean 0 dups, 0 open edges` và `cleaner file1: zero triangle loss — tris=50000 verts=37613` (test cũ mong sau clean còn 24.966 verts / 0 đỉnh trùng; hành vi vòng 3 không hàn đỉnh trùng nên verts giữ 37.613).
- **Bằng chứng:** Chạy lại trên bản copy `/tmp/weak-final` lúc 00:06 UTC: `test-lod.js` in 6 PASS rồi crash (`file:///tmp/weak-final/js/lod.js:303`); `test-round2.js` 41/2 FAIL. Nguyên nhân: builder thêm throw vào `lod.js` nhưng chưa cập nhật `test-lod.js`; test round2 chưa cập nhật theo hành vi cleaner vòng 3. `test-lod.js`, `test-round2.js`, `test-texture.js` hiện KHÔNG có test nào cho hành vi skinned (grep `skinned|blocked` = 0).
- **Gợi ý sửa:** Cập nhật `test-lod.js`/`test-texture.js` theo hành vi đã quyết ở C1 (xử lý được file rigged, có cảnh báo); cập nhật 2 assert cleaner trong `test-round2.js` theo quy tắc vòng 3 (đỉnh trùng được giữ nguyên); thêm test cho `js/skinned.js` (detect + thông báo).

---

## High

### H1. Analyzer: verdict "Sẵn sàng" ở điểm 95 — thật báo "Needs Review" ở cùng điểm
- **File:** `js/analyzer.js:445` (`const verdict = score >= 85 ? 'Sẵn sàng' : ...`), `js/analyzer-app.js:147-157` (hiển thị verdict + class `ok` khi `score >= 85`)
- **Thật:** Analyzer trên `nhanvat2_Rigged.glb`: Web **95** / Game **94** / DCC **96** — cả ba đều **"Needs Review"** (Cần xem lại), dù điểm rất cao (2 cảnh báo: components 1.249, collapsed UV 13).
- **Clone:** Cùng file: Web **95** / Game **95** / DCC **93** — verdict **"Sẵn sàng"** cho cả ba (ngưỡng ≥85). Người dùng thấy "Sẵn sàng" ở chỗ site thật báo "Cần xem lại".
- **Bằng chứng:** `test/test-analyzer.json` (00:05:47): `nv2_rigged` readiness `{web: 95, game: 95, dcc: 93}`, issues 2 Medium. Không test nào assert nhãn verdict (`grep verdict test/test-analyzer.js` chỉ có dòng log).
- **Gợi ý sửa:** Đổi luật verdict cho khớp quan sát: có bất kỳ issue nào (dù Medium) → "Cần xem lại"; chỉ "Sẵn sàng" khi 0 issue; hoặc nâng ngưỡng Sẵn sàng lên ≥97 + 0 issue. Thêm assert verdict vào `test-analyzer.js` cho cả 3 file nv2.

### H2. Test Rig trong trình duyệt: điểm gần như bịa — dùng hằng số thay vì đo thật
- **Trạng thái: ĐÃ SỬA 2026-11-29 (vòng 4, H2+H5)** — xem `docs/TOOLS-ROUND4-H2H5.md`. Mới `js/testrig-measure.js` (pure, không THREE): `measureTestRig` đo thật cả 8 test trên plain data — skin weights từ attributes (hoặc nearest-bone khi skin null), joints-inside bằng ray casting point-in-mesh (3 tia +X/+Y/+Z, đa số 2/3, jitter ~0.1–0.3 mm chống đếm trùng cạnh chung), symmetry trên cả tên Mixamo lẫn tên rig tự sinh, stretch LBS thật (edge + neighbor-instability). `js/app.js onTestRig` bỏ hết hằng số, gọi module chung qua `collectTestRigInput()` (positions/indices/skin/bones thật từ `characterObj`); trình duyệt và Node đo cùng số: file2 **75/100** (joints 21/21), file3 **83/100** (joints ray-cast 55/64 — thay hardcode 0.95 nên điểm đổi 85 → 83, đã ghi rõ). Field nào không đo được trả `null` + UI ghi "Chưa đo được". Lệch còn lại: ray-cast nhạy với khớp nằm sát mặt mesh không kín (vd `Calcaneus_L` outside, `Calcaneus_R` inside).
- **File:** `js/app.js:290-318` (`onTestRig`)
- **Thật:** Test Rig thật chạy 14 pose check + đo stretch thật trên mesh/skin (NeckFix: 68/100 FAIL, 2/14 pose passed).
- **Clone:** `onTestRig` (bản chạy trên điện thoại) dùng hằng số: `jointsInsideFrac: neck.usable ? 0.95 : 0.4`, `symmetryDiff: 0.02`, `weightMaxDev: 0` / `unweightedFrac: 0` (mặc định đúng với mọi file có skin), stretch ước từ `farFrac` (tỉ lệ đỉnh xa khớp). Chỉ `feetMinY` và `neckVertsNear` là đo thật. Điểm Test Rig user thấy trên điện thoại không phản ánh skin thật.
- **Bằng chứng:** `js/app.js:308-309` đọc trực tiếp; `js/testrig.js` (Node harness) mới là bản đo LBS thật — hai đường điểm khác nhau, UI không phân biệt.
- **Gợi ý sửa:** Đo thật trong trình duyệt (skin weights từ `skinWeight` attribute — đã có hàm `checkWeightAttrs` ở `analyzer-app.js`; joints-inside bằng point-in-mesh hoặc raycast; symmetry từ vị trí xương hai bên); nếu chưa đo được thì hiển thị "ước tính" rõ ràng, không ghi điểm như đo thật.

### H3. Rig sinh ra: nhiều khớp chồng đúng 1 điểm + parent trỏ tới xương không tồn tại
- **File:** `js/rig.js:65` (`Head: 'Neck'` trong `PARENTS`), `js/rig.js:118` (`/^ToeTip_[LR]$/` unreachable), `js/rig.js:140-175` (`generateRig` fallback `[0, 0.52*height, 0]`)
- **Thật:** Skeleton Standard 64 thật có Neck01/Neck02 ở 2 cao độ khác nhau, Talus/Calcaneus/MidFoot/Ball ở vị trí bàn chân riêng, ngón tay tách nhau (mapping 23/23, Test Rig chạy được).
- **Clone:** Chạy `generateRig('standard64', 1.0)` cho thấy 12 khớp cùng tọa độ `(0, 0.52, 0)`: Root, Pelvis, Talus_L/R, Calcaneus_L/R, MidFoot_L/R, Ball_L/R, CenterOfMass, IKFoot_L/R; Chest = UpperChest cùng điểm; Neck01 = Neck02 cùng điểm; 10 khớp ngón tay mỗi bàn tay cùng 1 điểm; 4 khớp twist mỗi bên cùng 1 điểm. Segment xương có độ dài 0 → skinning nearest-bone cho vùng bàn chân/ngón tay là sai hẳn. Parent treo: `Head → Neck` (standard64/advanced133 không có xương `Neck`), `ToeTip_L/R → Toe03_L/R` (không tồn tại — do regex `/Tip_[LR]$/` ở `parentOf` khớp trước, biến `ToeTip` thành `Toe03`).
- **Bằng chứng:** Chạy `node -e` với `generateRig` trên bản copy: standard64 `danglingParents= ["Head->Neck"]`; advanced133 `danglingParents= ["Head->Neck","ToeTip_L->Toe03_L","ToeTip_R->Toe03_R"]` + các nhóm cùng tọa độ như trên. Test `test-phases.js` chỉ assert "joints have parents (except Root)" cho standard64 — nhưng không kiểm tra parent có tồn tại trong danh sách khớp, và không kiểm tra trùng tọa độ.
- **Gợi ý sửa:** Sửa `parentOf`: `Head → Neck02` với standard64/advanced133 (hoặc theo profile), `ToeTip → Toe`; đặt vị trí riêng cho Talus/Calcaneus/MidFoot/Ball (dọc bàn chân 0.06H→0.02H), Neck01/Neck02 tách cao độ (0.80H/0.84H), ngón tay tách theo đốt; thêm assert: mọi parent phải tồn tại + không có 2 khớp khác vai trò nào trùng tọa độ (trừ Root/Pelvis).

### H4. Analyzer: thiếu toàn bộ bảng điểm hạng mục của tool thật (đặc biệt UV 75)
- **Trạng thái: ĐÃ SỬA 2026-11-29 (vòng 4, H4)** — xem `docs/TOOLS-ROUND4-H4.md`. `js/analyzer.js` có `scoreCategories` (9 hạng mục đo được) + `countChecks` + `estimateDecodedBytes`; `js/analyzer-app.js` render panel "ĐIỂM THEO HẠNG MỤC" + dòng tổng kiểm tra; `measureTopology` thêm đo UV overflow (0 trên cả 3 file nv2); normals đo thật từ `geometry.attributes.normal` (0 thiếu / 0 không hợp lệ trên cả 3 file). Kết quả Web trên file rigged: Geometry **90** (khớp thật), UV **74** (thật 75, band 70–80), 7 hạng mục còn lại 100 (khớp thật); NeckFix UV 30 (2.029 collapsed — kiểm chứng tính nhạy). Counts của clone: rigged Web 16 đạt · 0 lỗi · 5 cảnh báo — định nghĩa đếm khác thật (38/0/2), đã ghi rõ trong code + UI + docs. Lệch còn lại: thật cho DCC Geometry 100, clone cho 90 ở mọi profile; UV lệch −1; bộ nhớ giải mã là ước tính (+7%).
- **File:** `js/analyzer.js:353-445` (`scoreReadiness`), `js/analyzer-app.js:127-157` (`renderReadiness`)
- **Thật:** Analyzer rigged file hiện điểm theo hạng mục (Web): Geometry 90, Materials 100, Textures 100, Performance 100, Normals 100, **UV 75**, Transforms 100, Hierarchy 100, Animation 100; **38 kiểm tra đạt**, 0 lỗi, 2 cảnh báo; bộ nhớ giải mã 2.15 MB; ~1 draw call; bộ nhớ texture ước tính 16 MB; bbox 0.7495 × 1.000 × 0.4582 m.
- **Clone:** Chỉ hiện các check ngân sách tự định nghĩa (Triangles/Vertices/Meshes/Materials/File size/Texture size/Rig/Feet/Components/Collapsed UV/Topology). Không có điểm hạng mục nào (UV — hạng mục thấp nhất của thật — hoàn toàn không hiện), không đếm số check đạt, không có draw call, không có bộ nhớ giải mã / bộ nhớ texture ước tính (bytes texture = null, chỉ ghi chú trung thực).
- **Bằng chứng:** Đối chiếu `test/test-analyzer.json` (chỉ có readiness + issues, không có hạng mục) với báo cáo test upload thật 06:55.
- **Gợi ý sửa:** Thêm panel hạng mục đo được: UV (từ collapsed UV faces + UV coverage + overflow → thang 0–100), Geometry (từ components/tiny/open/non-manifold), Normals (đỉnh thiếu normal / normal không hợp lệ), Performance (draw call = số mesh, decoded memory ước tính); ghi rõ thang hạng mục là tự định nghĩa.

### H5. Test Rig: không có pose check nào — thật có 14 pose check
- **Trạng thái: ĐÃ SỬA 2026-11-29 (vòng 4, H2+H5)** — xem `docs/TOOLS-ROUND4-H2H5.md`. `js/testrig-measure.js` định nghĩa đủ **14 pose** (`POSES`: head-yaw-90, head-pitch-30, armL/R-raise-120, armL/R-forward-90, legL/R-raise-90, squat, spine-twist-45, spine-bend-30, elbowL/R-bend-120, kneeL-bend-90), resolve theo ROLE qua mapping/name fallback, mỗi pose chạy LBS + neighbor-instability, pass khi p95 ≤ 2.0 và max ≤ 20. `scoreTestRig` vẫn 8 test (pose báo riêng, không cộng điểm). UI hiện "Kiểm tra tư thế: X/14 passed". Đo trên nv2: file2 **13/14**, file3 **13/14** (chỉ squat fail, p95 2.30/2.53) — báo đúng số đo, KHÔNG ép về 2/14 của thật (cùng nguyên nhân skin như lệch 83 vs 68: skin nearest-bone của clone mượt hơn skin tự động của tool thật).
- **File:** `js/testrig.js` (8 test tĩnh), `js/app.js:290-318`
- **Thật:** Test Rig NeckFix: **68/100 FAIL**, "kiểm tra tư thế chỉ **2/14 passed**", lỗi ghi rõ: vị trí chân trái, influences vượt chuỗi giải phẫu, skin transfer cần xem lại.
- **Clone:** 8 test tĩnh (weights, unweighted, joints-inside, feet, symmetry, neck-geometry, stretch p95/max), không pose check nào. Điểm NeckFix clone **92/100 PASS** vs thật **68/100 FAIL** (lệch đã biết, đã ghi trong `docs/PHASES.md` và `test/test-nv2.json` — giữ lại, không ép điểm).
- **Bằng chứng:** `test/test-nv2.json` file3: clone 92 vs real 68, `match: false`, lý do đã đo (skin clone mượt hơn: instability max 6.13× vs thật 110×).
- **Gợi ý sửa:** Thêm pose check đo được (ví dụ: xoay Head yaw 90° + tay nâng 120° rồi đo stretch — đã có phép đo neighbor-instability; chạy trên vài pose mẫu, báo số pose passed/total như thật); ghi rõ 8 test hiện tại không bao gồm pose check.

### H6. "Vẫn chấp nhận bộ xương" bị tự động hóa ngầm — thật yêu cầu bấm nút riêng
- **File:** `js/app.js:320-326` (`onGenerateRetarget`: `if (state.testRig && !state.testRig.passed) state.rigAccepted = true;`)
- **Thật:** Sau Test Rig FAIL, user phải bấm **"Vẫn chấp nhận bộ xương"** tường minh, rồi Generate Retarget mới ra REVIEW.
- **Clone:** Chỉ cần bấm Generate sau khi Test Rig fail là tự động coi như đã chấp nhận (không có nút, không có xác nhận, không ghi log quyết định). REVIEW vẫn ra đúng (qua `testRigLow && rigAccepted` trong `js/retarget.js`), nhưng bước chấp nhận bị bỏ qua.
- **Bằng chứng:** `js/app.js:326` đọc trực tiếp; comment trong code tự thừa nhận "There is no separate accept button in tools/animation.html; generating is the accept."
- **Gợi ý sửa:** Thêm nút "Vẫn chấp nhận bộ xương" chỉ hiện khi Test Rig < 70; `rigAccepted` chỉ true sau khi bấm nút đó; Generate khi chưa chấp nhận thì báo cần chấp nhận trước (hoặc vẫn cho Generate nhưng kết quả là FAIL/REVIEW kèm ghi chú chưa chấp nhận).

---

## Medium

### M1. Texture Optimizer: cài đặt mặc định của clone đề xuất tối ưu — thật mặc định là "Nothing to optimize"
- **File:** `tools/texture.html:51-58` (mặc định `sel-maxdim` = 512 px, format WebP, quality 0.85), `js/texture-ops.js:363-402` (`buildOptimizationPlan` luôn thêm bước nén)
- **Thật:** Với cài đặt mặc định, tool báo **"Nothing to optimize with these settings"**, nút Optimize bị vô hiệu; chỉ khi đặt AO = Bake mới đề xuất bake AO.
- **Clone:** Mặc định 512 px + WebP nên luôn đề xuất thu nhỏ 1024→512 + nén; nút "Áp dụng tối ưu" bật sau khi import. Hành vi mặc định ngược với thật.
- **Bằng chứng:** Báo cáo test upload thật 06:55 (Texture, file gốc); `tools/texture.html:52` (`<option value="512" selected>`).
- **Gợi ý sửa:** Đổi mặc định theo thật (maxDim 1024 = giữ nguyên, format giữ nguyên/JPEG?) và thêm trạng thái "Không có gì để tối ưu với cài đặt này" + vô hiệu nút Apply khi plan rỗng; chỉ đề xuất khi user đổi cài đặt (ví dụ bật bake AO).

### M2. LOD: không đo độ lệch biên, không xuất nhiều file
- **File:** `js/lod.js` (grep `deviation` = 0 kết quả), `js/lod-app.js:230-260` (`exportCurrent` chỉ xuất mức đang chọn)
- **Thật:** Mỗi mức LOD hiện lệch biên 0.04–0.09% + kiểm chứng validation (degenerate 0, invalid indices 0, mất vật liệu 0, shells 1→1, tất cả PASS); xuất được 1 file hoặc nhiều file GLB (FBX không hỗ trợ).
- **Clone:** Bảng kết quả chỉ có tris/verts/% giảm/kích thước ước tính, không có cột lệch; chỉ xuất 1 mức đang chọn. (Số tris thì khớp tốt: 24.969/12.454/4.974 vs thật 25.000/12.500/5.000.)
- **Bằng chứng:** `test/test-lod.js` (chỉ assert tris/verts, không assert deviation); `js/retopology.js:354` có `measureDeviation` sẵn — LOD chưa dùng.
- **Gợi ý sửa:** Dùng lại `measureDeviation` (hoặc bản rút gọn) cho từng mức LOD, hiện lệch biên + validation tối thiểu; thêm nút "Xuất tất cả mức" (3 file GLB).

### M3. Export GLB: hoạt ảnh xuất ra khác hoạt ảnh xem trước
- **File:** `js/export.js:40-70` (`exportCharacterGLB`)
- **Thật:** Export chứa đúng clip đã áp dụng (chưa kiểm chứng được chi tiết track; flow thật: 1 file GLB duy nhất, mesh + materials + skin + skeleton + clip đã chấp nhận).
- **Clone:** (a) Bỏ qua mọi track `unit === 'm'` (`js/export.js:48`) — hips bob (nhún hông) xem được ở preview thì mất ở file xuất. (b) Track xoay được viết bằng Euler chỉ giữ trục animated, các trục khác = 0 — ghi đè tư thế gốc của xương (xương Mixamo ở tư thế A/T-pose có rotation gốc khác 0 sẽ bị bẻ về 0 ở trục còn lại). (c) Chỉ map 7 role key (hips/spine/armL/armR/legL/legR/head).
- **Bằng chứng:** Đọc code `js/export.js:48-66`; chưa có test nào so sánh track xuất vs track preview (test-phases chỉ assert `exportableClips` loại FAIL).
- **Gợi ý sửa:** Xuất cả track `m` thành position track (`.position` Y offset tương đối); viết quaternion track bằng cách nhân với rotation gốc thay vì thay thế; thêm test round-trip: export → parse lại → so số track/thời lượng với preview.

### M4. Viewer: 8 preset môi trường chỉ là màu nền phẳng, không phải ánh sáng môi trường
- **File:** `js/viewer-exact.js:97-106` (`ENV_PRESETS`: mỗi preset = `{bg, exposure}`; handler `:795-801`) — trang Viewer cũ (`js/viewer-app.js`) đã bị thay bằng bản exact ngày 2026-11-29, tham chiếu cũ đã sửa.
- **Thật:** Preset môi trường thật (Studio Scene, Japanese Garden, Sunset, Beach, Mountain Dawn, Room, White Room) đổi ánh sáng/phản xạ môi trường; chỉ ghi tên preset ở lần quan sát 06:28, chưa đo hiệu ứng hình ảnh.
- **Clone:** Bấm preset chỉ đổi `scene.background` (màu phẳng) + exposure; không có PMREM/environment map, không đổi ánh sáng thực.
- **Bằng chứng:** `js/viewer-exact.js:97-106` đọc trực tiếp. UI popover nay đã ghi "(đổi màu nền + độ phơi sáng)" nên người dùng thấy rõ đây là xấp xỉ màu nền, nhưng vẫn chưa phải environment map thật.
- **Gợi ý sửa:** Dùng `THREE.PMREMGenerator` + `RoomEnvironment` cho preset Studio; các preset cảnh khác giữ màu nền + ghi chú.

### M5. i18n chỉ là mặt tiền: EN gần như không dịch, 6/7 trang bấm nút ngôn ngữ chỉ hiện toast — ✅ ĐÃ SỬA 2026-11-29 (vòng 4 — M5, xem `docs/TOOLS-ROUND4-M5.md`)
- **File (trước khi sửa):** `js/i18n.js` (38 dòng, ~35 key), `js/app.js` (chỉ dùng `t()` cho `next/notLoaded/noSkeleton/notRun`), `js/viewer-app.js:213`, `js/analyzer-app.js`, `js/cleaner-app.js`, `js/lod-app.js:346`, `js/retopology-app.js:252` (nút lang chỉ toast "bản EN đang làm dở")
- **Thật:** Site thật song ngữ VI/EN đầy đủ (đường dẫn `/vi/tools/...`, chuyển ngôn ngữ đổi toàn bộ UI).
- **Đã sửa:** Dictionary `js/i18n.js` mở rộng lên **689 key VI/EN** (0 thiếu, 0 rỗng); 8 trang (7 tool + trang chủ) gắn `data-i18n` (496 key HTML duy nhất); mọi chuỗi động qua `t()`; nút ngôn ngữ mọi trang đổi thật toàn bộ UI + render lại; grep `đang làm dở` / `Bản clone demo — giao diện tiếng Việt` ra 0. Test mới `test/test-i18n.js` **48 PASS / 0 FAIL**; các harness cũ vẫn PASS (phases 70, animation-recheck 86, analyzer 73, round3 105, viewer-exact 241 — xem `docs/TOOLS-ROUND4-M5.md`).
- **Lưu ý:** Trang Viewer được thay bằng bản exact giữa chừng (08:11 cùng ngày) nên phần i18n Viewer làm lại trên `js/viewer-exact.js` + `tools/3d-viewer.html` mới (`vx*` keys, nút `#vx-btn-lang` mới); `js/viewer-app.js` đã xóa. 3 literal VI còn lại có chủ đích, ghi rõ trong `docs/TOOLS-ROUND4-M5.md` (annotationLabel pin test, so sánh verdict `'Sẵn sàng'`).

### M6. Tài liệu + trang chủ sai trạng thái: Retopology/LOD/Texture đã xong nhưng vẫn ghi "đang xây dựng"
- **File:** `index.html:30,41,42` (card Retopology/LOD/Texture ghi "Bản clone: đang xây dựng"), `README.md:18,22-31` ("29 trang tool (9 Sẵn sàng, 20 Sắp ra mắt / placeholder)", danh sách `js/` thiếu `lod.js/texture-ops.js/retopology.js/mesh-geometry.js/analyzer.js/skinned.js`, "test-phases.js (53 assert)"), `docs/PHASES.md` (Phase 4 vẫn liệt kê clip cũ idle_relaxed/walk_casual + thời lượng cũ; mục Hạn chế vẫn ghi "tool placeholder (Retopology, LOD, Texture...)"; "test-phases 53 assert"), `docs/TOOLS-ROUND2.md` (số Analyzer file1 Web 97/Game 80/DCC 70 — nay là 92/75/73 sau hiệu chuẩn vòng 3)
- **Thật:** Retopology/LOD/Texture đã build đầy đủ từ vòng 2; danh sách clip Motifect đúng đã đối chiếu 07:01.
- **Clone:** Trang chủ báo 3 tool đã xong là "đang xây dựng" — user mở trang chủ sẽ tưởng chưa làm. README/PHASES/TOOLS-ROUND2 ghi số liệu cũ.
- **Bằng chứng:** `index.html:30,41,42` đọc trực tiếp; `test/test-analyzer.json` file1 readiness `{web: 92, game: 75, dcc: 73}`.
- **Gợi ý sửa:** Cập nhật 3 card trên `index.html` (bỏ "đang xây dựng", ghi đúng tính năng); đồng bộ README + PHASES.md + TOOLS-ROUND2.md với trạng thái vòng 3 (kèm ngày hiệu chuẩn).

### M7. Test Rig: check cổ/đầu không hợp lệ với file đã rig sẵn
- **File:** `js/testrig.js` (test `neck-geometry`), `test/test-nv2.json` file2
- **Thật:** File rigged 21 xương được thật ACCEPT (RIGGED_NEEDS_MAPPING, Rig Complete) — mesh rỗng ở cổ không ngăn rig đã có hoạt động.
- **Clone:** Test Rig file2 trừ 10 điểm `neck-geometry` (0/10, Critical) vì mesh rỗng không có đỉnh quanh điểm cổ (`neck counts [0,0,0]`), dù rig đã đặt đúng trong mesh. Kết quả 75/100 PASS nhưng có 1 Critical + 1 High + 1 Medium failed — nhãn PASS mâu thuẫn với "1 Critical".
- **Bằng chứng:** `test/test-nv2.json` file2: `neck-geometry` points 0, severity Critical, `issueCount: 3`, score 75 passed true.
- **Gợi ý sửa:** Chỉ chạy check cổ/đầu khi chưa có rig (câu hỏi "tạo skeleton được không?"); với file đã rig thì bỏ test này hoặc đổi thành "khớp cổ/đầu có nằm trong mesh không" (dựa trên vị trí xương thật, không phải điểm cổ ước lượng).

### M8. Mapping: thành phần 4 role chưa map chưa được xác minh + cho phép gán 1 xương cho 2 role
- **File:** `js/mapping.js:13-80` (`autoMap`), `js/mapping.js:66-80` (`applyManualFix`)
- **Thật:** Rigged file mapping 19/23, chỉ nêu 2 HIGH: Spine ambiguous + Chest missing. Không biết 2 role còn thiếu của thật là gì.
- **Clone:** Báo 19/23 với 4 role chưa map: Spine (ambiguous), Chest (missing, High), Spine2 (missing, Medium), UpperChest (missing, Medium). Số đếm khớp nhưng thành phần có thể khác (thật có thể không coi Spine2/UpperChest là role riêng, hoặc map chúng theo cách khác). Ngoài ra `applyManualFix` cho phép gán cùng 1 xương cho 2 role (ví dụ Chest→Spine1 trong khi Spine→Spine1) mà không cảnh báo trùng.
- **Bằng chứng:** `test/test-nv2.json` file2 `mappingWarnings` có 4 mục (2 High + 2 Medium); báo cáo thật 06:55 chỉ nêu 2 HIGH.
- **Gợi ý sửa:** Ghi rõ trong docs là thành phần 2 role Medium chưa xác minh; thêm cảnh báo khi manual fix gán trùng xương (double-assignment) và/hoặc khi 1 xương được dùng cho 2 role.

### M9. Retopology: panel NGUỒN thiếu nhiều trường so với thật
- **File:** `js/retopology-app.js:104-112` (`renderSource`)
- **Thật:** Panel NGUỒN hiện: Format GLB, Meshes 1, Triangles 50.000, Vertices 37.637, Materials 1, Textures 3, Animations 0, Rigged Yes, tệp 3.0 MiB.
- **Clone:** Chỉ hiện tên, KB, mesh, tris, verts, cao, số bones. Thiếu Materials, Textures, Animations, Rigged Yes/No, Format.
- **Bằng chứng:** Báo cáo đối chiếu Retopology 07:01 (source info thật) vs `js/retopology-app.js:104-112`.
- **Gợi ý sửa:** Thêm các trường còn thiếu vào `renderSource` (lấy từ `stats` + đếm materials/textures qua traverse như `analyzer-app.js:collectMaterialsTextures`).

### M10. Texture Optimizer: chỉ thay map màu, các map khác giữ nguyên + map texture theo thứ tự vật liệu
- **File:** `js/texture-app.js` (`onApply`: chỉ thay `mat.map`, dùng `usedCanvases[mi % usedCanvases.length]`)
- **Thật:** Resize/nén áp dụng cho toàn bộ texture của vật liệu; bake AO thêm texture thứ 4, file 2.33 → 2.93 MB (đã đo thật).
- **Clone:** Sau Apply, `normalMap`/`roughnessMap`/`metalnessMap` vẫn trỏ texture gốc (chỉ `mat.map` được thay bằng canvas đã resize); việc map canvas nào vào vật liệu nào dựa trên chỉ số thứ tự vật liệu (`mi % usedCanvases.length`) — sai slot với multi-material. Giới hạn này đã ghi trong `docs/TOOLS-ROUND2.md` nhưng chưa sửa.
- **Bằng chứng:** Đọc `js/texture-app.js` (`onApply`, vòng `mats.forEach`); `docs/TOOLS-ROUND2.md` mục 5 Hạn chế.
- **Gợi ý sửa:** Map texture theo glTF texture index / theo slot (map/normalMap/roughnessMap...) thay vì theo thứ tự vật liệu; resize + thay thế mọi slot dùng cùng source image; thêm test multi-material.

### M11. Cleaner: mesh không có index thì không làm sạch được + gợi ý "QuadriFlow tốt nhất" là chuỗi cứng
- **File:** `js/cleaner-app.js:63,87` (`removeDegenerate`/`compactGeometry` return 0 khi `!geo.index`), `js/cleaner-app.js:522` (`reviewComponents`)
- **Thật:** Không quan sát được hành vi với mesh non-indexed; engine QuadriFlow là lựa chọn trong combobox, không phải gợi ý từ số đo.
- **Clone:** Mesh non-indexed (GLB không có index buffer) sẽ không bao giờ được làm sạch (cả 2 hàm bỏ qua), nhưng UI vẫn báo đã đo 0 lỗi. `reviewComponents` luôn in "Ứng viên retopology tốt nhất theo số đo: QuadriFlow" dù không có phép đo nào chứng minh.
- **Bằng chứng:** `js/cleaner-app.js:63,87,522` đọc trực tiếp.
- **Gợi ý sửa:** Hỗ trợ non-indexed (tạo index tạm từ thứ tự đỉnh, hoặc báo rõ "mesh không có index — không làm sạch được"); bỏ chữ "theo số đo" ở gợi ý QuadriFlow hoặc tính gợi ý từ số đo thật (ví dụ organic vs hard-surface theo tỉ lệ dihedral).

### M12. Analyzer file gốc (chưa rig): điểm không có baseline thật để đối chiếu
- **File:** `test/test-analyzer.json` (`nv2_1`: web 92 / game 75 / dcc 73), `docs/TOOLS-ROUND2.md` (ghi 97/80/70)
- **Thật:** Lần test upload thật chỉ đo Analyzer trên file **rigged** (95/94/96); chưa từng đo trên file gốc chưa rig.
- **Clone:** File gốc cho Web 92 / Game 75 / DCC 73 (sau hiệu chuẩn vòng 3; số cũ 97/80/70 trong doc vòng 2 đã lỗi thời). Không có cách nào biết 92/75/73 là đúng hay sai.
- **Bằng chứng:** Báo cáo 06:55 (Analyzer chỉ test file rigged); `test/test-analyzer.json`.
- **Gợi ý sửa:** Ghi rõ trong docs là điểm file gốc chưa có baseline thật; nếu cần thì upload file gốc lên Analyzer thật 1 lần để lấy baseline (cần browser task).

---

## Low

### L1. `js/packs.js`: kind chết + 1 track dance sai đơn vị
- **File:** `js/packs.js` (`KIND_TRACKS`: `walk`, `run`, `dance`, `jump`, `fall` không còn clip nào dùng sau khi sửa danh sách Motifect 07:01; `dance` có track `{ bone: 'hips', axis: 'y', amp: 20 }` không có `unit: 'm'` — bị hiểu là xoay 20 độ thay vì nhún 20 (đơn vị nào cũng sai)
- **Thật:** Không áp dụng (nội bộ).
- **Clone:** Dead code + 1 track sai đơn vị (hiện không chạy vì không clip nào dùng kind `dance`).
- **Bằng chứng:** Grep kind trong `data/packs.json`: chỉ dùng attack/bow/daily/carry/gesture/locomotion/getup/greeting/sit/wave/idle.
- **Gợi ý sửa:** Xóa các kind không dùng (hoặc giữ lại kèm chú thích "dự phòng"); sửa track `dance` (thêm `unit: 'm'` + amp theo mét, hoặc bỏ).

### L2. Viewer: camera far mặc định 100, spec ghi 1000
- **File:** `js/viewer.js` (`new THREE.PerspectiveCamera(45, 1, 0.01, 100)`), `tools/3d-viewer.html:102` (input `cam-far` mặc định 1000)
- **Thật:** Spec quan sát: Near 0.01, Far 1000.
- **Clone:** Camera khởi tạo far=100; chỉ khi user chạm vào input Far mới đổi thành 1000. Với model ~1 m thì không thấy khác; scene lớn có thể bị cắt.
- **Bằng chứng:** Đọc 2 file trên.
- **Gợi ý sửa:** Khởi tạo camera far=1000 cho khớp input mặc định.

### L3. `js/import.js`: ngưỡng rig 15 xương + lấy mẫu tối đa 4000 đỉnh + Animation không giới hạn dung lượng
- **File:** `js/import.js` (`rigUsable: skinnedMeshes > 0 && bones.length >= 15`; `step = Math.max(1, Math.floor(pos.count / 4000))`; không check `file.size`)
- **Thật:** Chưa quan sát được ngưỡng xương tối thiểu của thật; các tool khác giới hạn 100 MB.
- **Clone:** Rig 8–14 xương (có skin thật) bị coi là "không dùng được" dù có skin; neck check trên mẫu thưa có thể bỏ sót vùng cổ ít đỉnh; Animation Tool nhận file mọi dung lượng (không báo 100 MB như các tool khác).
- **Bằng chứng:** Đọc `js/import.js`.
- **Gợi ý sửa:** Hạ ngưỡng hoặc bỏ ngưỡng xương (chỉ cần `skinnedMeshes > 0` + có bone); tăng mẫu neck check hoặc đo trên toàn bộ đỉnh khi < 50k; thêm check 100 MB ở Animation Tool như các tool khác.

### L4. Viewer: chụp ảnh màn hình có thể ra ảnh trắng
- **File:** `js/viewer-exact.js:179` (renderer khởi tạo không có `preserveDrawingBuffer`), handler `:774-775` — trang Viewer cũ (`js/viewer-app.js`) đã bị thay bằng bản exact ngày 2026-11-29, tham chiếu cũ đã sửa.
- **Thật:** Chưa quan sát được nút Screenshot khi có model (chỉ thấy ở toolbar).
- **Clone:** `WebGLRenderer` không bật `preserveDrawingBuffer: true`; handler render 1 lần ngay trước `toBlob` trong cùng task (`:774-775`) nên thường lấy được ảnh, nhưng không có gì đảm bảo trên mọi trình duyệt (canvas có thể bị clear giữa render và `toBlob` nếu task bị ngắt).
- **Bằng chứng:** `js/viewer-exact.js:179` (renderer khởi tạo không có `preserveDrawingBuffer`); `js/viewer-exact.js:774-775` (screenshot handler).
- **Gợi ý sửa:** Bật `preserveDrawingBuffer: true` (đổi lấy chút hiệu năng) hoặc giữ render-trước-toBlob như hiện tại và kiểm tra thực tế trên Chrome Android.

### L5. Định nghĩa "tiny face" đổi giữa vòng 3 nhưng docs chưa ghi
- **File:** `js/analyzer.js:63-64,78` (nay: diện tích < **7% diện tích TRUNG BÌNH**), `js/analyzer-app.js:118` (UI ghi đúng 7% trung bình), `docs/TOOLS-ROUND2.md` + `docs/PHASES.md` (không nhắc)
- **Thật:** Tiny faces thật = 552.
- **Clone:** Định nghĩa cũ (10% median) cho 579; định nghĩa mới (7% mean) cho đúng **552** — khớp thật. Nhưng thay đổi này chỉ ghi trong `test/test-analyzer.json` (note), không có trong docs; ai đọc `TOOLS-ROUND2.md` sẽ tưởng định nghĩa cũ còn hiệu lực.
- **Bằng chứng:** `test/test-analyzer.json` (`tinyFaces: 552`, note ghi "tiny = area < 7% of mean face area"); `js/analyzer.js:63-64`.
- **Gợi ý sửa:** Ghi định nghĩa hiện tại + ngày đổi vào `docs/TOOLS-ROUND2.md` (hoặc `docs/TOOLS-ROUND3.md`).

### L6. Chữ "Static GLB only" / "static geometry only" giờ gây hiểu lầm
- **File:** `tools/lod.html`, `tools/texture.html`, `js/retopology-app.js` (comment "static geometry only"), `js/lod-app.js`, `js/texture-app.js`
- **Thật:** Retopology thật CHẤP NHẬN file rigged (kèm cảnh báo); LOD/Texture thật TỪ CHỐI; user quyết clone xử lý được file rigged ở cả 3 tool (07:05).
- **Clone:** Chữ "Static GLB only" còn ở khắp nơi trong khi Retopology đã nhận file rigged, và LOD/Texture sắp nhận file rigged theo quyết định user.
- **Bằng chứng:** `js/retopology-app.js` comment + `tools/lod.html` asset text; MEMORY.md quyết định 07:05.
- **Gợi ý sửa:** Đổi chữ thành "GLB (tĩnh hoặc đã rig — file rigged chỉ xử lý hình học/UV, không giữ skin/binding)" ở cả 3 tool khi triển khai xong C1.

### L7. Analyzer: điểm DCC/Game còn lệch nhẹ so với thật (trong band nhưng chưa khớp)
- **File:** `js/analyzer.js:353-445` (công thức tự định nghĩa), `test/test-analyzer.json`
- **Thật:** Web 95 / Game 94 / DCC 96.
- **Clone:** Web **95** ✓ / Game **95** (+1) / DCC **93** (−3). Trong band mục tiêu (Web 90–97, Game 90–96, DCC 93–98) nhưng chưa khớp từng điểm; công thức là tự định nghĩa (đã ghi rõ).
- **Bằng chứng:** `test/test-analyzer.json` note: "clone now reports Web 95 / Game 95 / DCC 93".
- **Gợi ý sửa:** Không ép số (điểm thật không công bố công thức); chỉ ghi rõ độ lệch còn lại trong docs; nếu muốn khớp hơn thì hiệu chuẩn lại trọng số DCC Topology (hiện trừ 5 vì open edges thô + 1+1 vì components/UV).
- **Cập nhật 2026-11-30 (P3 / A5-1 — CHỈ GHI DOCS, không hiệu chuẩn lại):** độ lệch còn lại vẫn là Web 95 ✓ / Game 95 (+1) / DCC 93 (−3), đã kiểm lại bằng `test/test-analyzer.js` (dòng 323 assert đúng 95/95/93). Cơ cấu trừ điểm trên `nhanvat2_Rigged.glb` (đọc từ `js/analyzer.js`): DCC −7 = −5 Topology warn (còn 23.072 cạnh hở đo trên chỉ số thô, weight 10 trừ một nửa) + −1 components warn (1.231 mảnh, weight DCC 2) + −1 collapsed-UV warn (13 mặt, weight DCC 2); Game −5 = −3 components warn (weight 6) + −2 collapsed-UV warn (weight 4); Web −5 tương tự Game. KHÔNG hiệu chuẩn lại vì: (1) công thức thật không công bố — mọi trọng số "khớp hơn" đều là ép số trên đúng 1 file đo; (2) để khớp cả hai số cùng lúc phải đổi 2 trọng số theo 2 hướng khác nhau (ví dụ DCC Topology 10→4 cho DCC 96, Game components 6→8 cho Game 94) mà không có nguyên tắc độc lập nào buộc 2 con số đó — chỉ có 1 file thật để kiểm, đổi xong cũng không chứng minh được gì thêm; (3) `test/test-analyzer.js` đang pin đúng 95/95/93, đổi trọng số sẽ phải sửa cả test lẫn `test-analyzer.json`. Nếu sau này có thêm file thật để hiệu chuẩn (nhiều file, nhiều điểm thật), hãy hiệu chuẩn trên tập đó rồi mới cập nhật test.

### L8. Mapping: alias `ball_l` cho role Toe có thể map nhầm
- **File:** `js/mapping.js` (role `toeL` aliases: `['LeftToeBase', 'Toe_L', 'ball_l', 'CC_Base_L_ToeBase']`)
- **Thật:** Skeleton Standard 64 thật có cả Ball và Toe là 2 xương khác nhau.
- **Clone:** Nếu rig chỉ có `Ball_L` (không có `Toe_L`), role Toe sẽ map vào Ball — chấp nhận được nhưng chưa xác minh; thứ tự alias ưu tiên `Toe_L` trước nên rig đủ xương thì đúng.
- **Bằng chứng:** `js/mapping.js` đọc trực tiếp; test-phases chỉ assert mapping Mixamo 21 + Standard 64 (đủ xương).
- **Gợi ý sửa:** Bỏ alias `ball_l` khỏi role Toe (Ball ≠ Toe) hoặc hạ xuống cảnh báo khi Toe map vào Ball; thêm test với rig chỉ có Ball.

---

## Bảng tổng

| Mức | Số mục |
|---|---|
| Critical | 2 |
| High | 6 |
| Medium | 12 |
| Low | 8 |
| **Tổng** | **28** |

5 mục nghiêm trọng nhất (theo thứ tự sửa): **C1** (LOD/Texture từ chối file rigged — ngược quyết định user 07:05) → **C2** (test-lod crash + test-round2 2 FAIL) → **H3** (rig sinh ra: khớp chồng điểm + parent treo) → **H2** (Test Rig trình duyệt dùng hằng số) → **H1** (verdict Analyzer "Sẵn sàng" vs thật "Needs Review").

---

## Kết quả chạy test (snapshot 00:06:19 UTC, 2026-11-29, bản copy `/tmp/weak-final`)

| Harness | Kết quả |
|---|---|
| `node --check` (32 file `js/*.js` + `test/*.js`) | Sạch, 0 lỗi |
| `test/test-phases.js` | **54 PASS / 0 FAIL** |
| `test/test-nv2.js` | **16 PASS / 0 FAIL** |
| `test/test-round2.js` | **41 PASS / 2 FAIL** (cleaner sau-clean, xem C2) |
| `test/test-analyzer.js` | **63 PASS / 0 FAIL** |
| `test/test-cleaner.js` | **117 PASS / 0 FAIL** |
| `test/test-retopology.js` | **41 PASS / 0 FAIL** |
| `test/test-lod.js` | **CRASH** — chết sau 6 PASS đã in, exception `SKINNED_NOT_SUPPORTED` tại `js/lod.js:303` (file2 rigged), xem C2 |
| `test/test-texture.js` | **72 PASS / 0 FAIL** |
| `test/test-animation-recheck.js` | **74 PASS / 0 FAIL** |
| `test/test-round3.js` | **Chưa tồn tại** (builder vòng 3 chưa viết xong) |
| **Tổng đếm được** | **478 PASS / 2 FAIL + 1 harness crash** (chưa tính phần test-lod chết giữa chừng) |

Kiểm tra khác (cùng snapshot): 74 file, 0 binary, 0 file rỗng; 161 tham chiếu local trong HTML, 0 thiếu; ID dùng trong các file app JS đều tồn tại trong HTML tương ứng (các "thiếu" khi grep thô đều là phần tử tạo động bằng JS: `mapping-list`, `mapping-warnings`, `skinned-title`, `skinned-message`, `verify-box`).

---

## Những gì ĐÃ KHỚP (đừng sửa lại)

- **Packs:** Motifect 40 clip (tên + thời lượng) khớp hoàn toàn danh sách thật đã đối chiếu 07:01 (đã kiểm tra bằng script trên `data/packs.json`); Attack Melee 5 clip khớp.
- **Analyzer topology (đo thật từ mesh):** components 1.231 (thật 1.249, −1,4%), collapsed UV 13 = thật, tiny faces 552 = thật, open edges 23.072 = thật, non-manifold 0 = thật; điểm rigged Web 95 / Game 95 / DCC 93 vs thật 95/94/96 (trong band).
- **Analyzer issues:** đúng 2 cảnh báo Medium trên file rigged (components + collapsed UV); `NECK_NO_GEOMETRY` Critical trên file gốc khớp lỗi thật.
- **Mesh Cleaner:** file rigged analyze-only (0 sửa an toàn, Apply + xuất vô hiệu, "No cleanup needed"); boundary edges 0 (khác open edges 23.072 của Analyzer — đúng 2 định nghĩa); đỉnh trùng vị trí là INFO, không hàn.
- **Retopology:** chấp nhận file rigged + đúng trạng thái "Ready to optimize." + đúng từng chữ cảnh báo Alpha; remesh 50.000 → 2.000 tris (1.000 quad).
- **LOD số liệu:** 24.969 / 12.454 / 4.974 tris (49,94 / 24,91 / 9,95%) vs thật 25.000 / 12.500 / 5.000.
- **Texture số liệu:** 3 texture 1024² JPEG, 932.531 B, UV overflow 0, texel density 515,4 tex/m; bake là xấp xỉ và đã ghi rõ.
- **Animation:** lỗi Neck file gốc khớp thật; file rigged 21 joints + `RIGGED_NEEDS_MAPPING`; mapping 19/23 (Spine ambiguous + Chest missing HIGH) và 23/23 (Standard 64) khớp thật; retarget FAIL khi role bắt buộc chưa giải quyết (3 High) khớp thật; flow REVIEW → Apply → Export mở khớp thật; gate `retargetDone` chỉ sau Apply (nợ vòng 2 đã sửa trong `js/state.js`).
- **Viewer:** chỉ nhận GLB/glTF/FBX (không OBJ/STL); không bịa nút Measure/Share-Embed; "Mô hình của tôi" báo "Please log in again", không làm login.
- **Điều hướng:** đủ 29 tên tool, đúng trạng thái Sẵn sàng/Sắp ra mắt theo trang gốc (trừ 3 card "đang xây dựng" lỗi thời ở M6); placeholder Pipeline/Physics/Landscape/Coming-soon ghi đúng trạng thái.
