# SỬA TOÀN BỘ LỖI KIỂM THỬ TOÀN TRANG — FULL-SITE-FIXES

Repo: `nguyenvu16592bb/Demo-Game3D` (local clone `~/workspace/Demo-Game3D/`).
Báo cáo gốc: `~/workspace/demo-game3d-full-test/REPORT.md` + `report.json` + 113 ảnh
(38/38 trang × 4 file GLB/FBX, 4.982 lần bấm, 98 lần nhập — 83 đạt, 13 lỗi;
74 lần bấm crash, 29/35 trang lỗi layout 390px, ~60 nút chết nghi ngờ thật).

Ngày viết: 2026-11-30. Remote head lúc viết: `f0652d88` (nhóm loading).
Đã đẩy trước đó: `73343c6a` (animation + tay đơ/Puppet), `f0652d88` (loading).
Bằng chứng từng nhóm: `~/workspace/demo-game3d-fixall-test/` (ngoài repo).
**KHÔNG đẩy GitHub khi viết doc này — chờ duyệt đẩy theo nhóm ở §1.**

Phương pháp chung mỗi nhóm: tái hiện bằng trình duyệt thật (headless Chromium,
local static server, three CDN chặn về module three local) với đúng file gây lỗi,
sửa đúng nguyên nhân, kiểm lại bằng trình duyệt thật (390/768/1280/1919px,
nhập đủ 4 file), `node --check` + test liên quan, test toàn cây vẫn xanh.
4 file kiểm gốc: `nhanvat3_1.glb` (mesh-only), `nhanvat2_1_mixamo_202228-28230600.fbx`
(rig 41 khớp), `nhanvat2_Rigged.glb` (rig 21 khớp),
`thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx` (rig).

## 1. Bảng tổng — nhóm nào xong + kiểm chứng (để đẩy)

| Nhóm | Trạng thái | File để đẩy (đường dẫn tương đối trong repo) | Kiểm chứng |
|---|---|---|---|
| **A — trang chết + lỗi console lúc tải** (7 trang) | ✅ XONG + KIỂM CHỨNG (test + trình duyệt độc lập) — **đẩy được** | `js/glb-converter-app.js`, `js/file-validator-app.js`, `js/model-metadata-app.js`, `js/model-validator-app.js`, `js/obj-converter-app.js`, `js/stl-converter-app.js`, `tools/model-metadata.html`, `tools/model-validator.html`, `tools/model-optimizer.html`, `tools/obj-converter.html`, `tools/stl-converter.html`, `tools/texture-atlas.html`, `tools/texture-converter.html`, `test/test-fullsite-deadpages.js` (14 file) | test 57/0 + 217/0; node --check 9/9; trình duyệt thật 7/7 trang 0 lỗi tải, nhập 4/4, 18/18 nút, không tràn 390/768/1280/1919 |
| **B — meshy Diagnose + xuất BVH 3 trang** | ✅ XONG + KIỂM CHỨNG (test + trình duyệt + tự parse BVH) — **đẩy được, xem lưu ý basicAI ở §3** | `js/meshy-pipeline.js`, `js/bvh-export.js`, `js/basicaccurig-export.js`, `js/basicaccurig.js`, `test/test-fullsite-meshy-bvh.js` (5 file) | test 37/0; 8 suite liên quan 803/0; node --check 4/4; Diagnose 11/11×4 file 0 lỗi; BVH tự parse 5/5 PASS (meshy 167f/64 khớp/242.584 B; bac 33f/64 khớp/58.824 B) |
| **C — từ chối im lặng + rig-algorithms** | ✅ XONG + KIỂM CHỨNG (test + trình duyệt thật 6/6 trang) — **đẩy được** | `js/glb-compressor-app.js`, `js/glb-optimizer-app.js`, `js/material-inspector-app.js`, `js/model-statistics-app.js`, `js/texture-inspector-app.js`, `js/rig-algorithms.js`, `test/test-fullsite-silent-refusals.js` (7 file) | test 58/0; node --check 6/6; trình duyệt thật 6/6 trang 0 lỗi tải, nhập OK, nút 0 lỗi (rig-algorithms 25 nút, xuất GLB thật); còn tràn 634px ở 390px trên 5/6 trang (có từ trước, wave 2) |
| **E — blender-addons Puppet Monitor** | ✅ XONG + KIỂM CHỨNG (test + trình duyệt thật 4 file) — **đẩy được** | `js/blender-addons.js`, `test/test-fullsite-blender-monitor.js` (2 file) | test 31/0; node --check 2/2; trình duyệt thật: Monitor chạy trên 3 file rigged với số đo thật (103,7 / 266,5 / 163,1 mm), phát clip walk/run OK, 0 lỗi, 0 stack overflow, layout 390/768/1280/1919 không tràn |
| **Animation (builder Hoạt ảnh)** | ✅ ĐÃ ĐẨY `73343c6a` | 15 file (xem §6) | 5 test chạy lại (48/0 + 34/0 + 93/0 + 31/0 + 16/0); chuỗi đổi clip Attack→…→Combo không Stop sạch |
| **Tay đơ + Puppet** | ✅ ĐÃ ĐẨY `73343c6a` | 4 file (xem §6) | test 146/0 + 79/0 + 57/0 + 35/0; trình duyệt thật 390/768/1919 |
| **Loading tiến độ Auto Gen** | ✅ ĐÃ ĐẨY `f0652d88` | 15 file (xem §6) | node --check 9/9; 6 test chạy lại; LOD Generate chạy đủ 100% trong 16 s |
| **D — layout 390px** | ❌ Wave 2, chưa bắt đầu | — | — |
| **F — ~60 nút chết** | ❌ Wave 2, chưa bắt đầu | — | — |

## 2. Nhóm A — trang chết lúc tải + lỗi console lúc tải (7 trang)

### Lỗi → nguyên nhân đo được → cách sửa → số đo

| Lỗi | Nguyên nhân đo được | Cách sửa | Trước → Sau |
|---|---|---|---|
| model-metadata + model-validator chết lúc tải: `Cannot read properties of null (reading 'addEventListener')` 6×/trang; nhập 4/4 lỗi `Cannot set properties of null (setting 'innerHTML')` | HTML **không thiếu phần tử nào** (khác báo cáo gốc đoán). Thủ phạm là `js/file-validator-app.js` — module vừa là app của file-validator.html vừa là thư viện hàm thuần cho 2 trang này, nhưng cuối file có `init()` chạy **vô điều kiện khi được import** → gắn nhầm nút/file-input của trang khác (double-binding) rồi crash ở `drop-zone`/`fv-results` (chỉ có trên file-validator.html). Vì module import throw nên module của chính trang không chạy được nữa. Thêm: `js/model-metadata-app.js` dùng biến `vp` chưa khai báo | Gate `isOwnPage()` (chỉ auto-init khi có thẻ `<script src$="file-validator-app.js">`) + guard `drop-zone` trong `js/file-validator-app.js`; khai báo `const vp = $('viewport')` + guard `vp` ở cả 2 trang | 6 PAGEERROR + 4/4 nhập lỗi → **0 lỗi tải, nhập 4/4 OK cả 2 trang** (SHA-256, counts, cây node thật; verdict Đạt/Cần xem lại thật) |
| model-optimizer: `TypeError: Cannot set properties of null (setting 'onclick') at init (glb-converter-app.js:461)` 5× | Dòng đó là `$('btn-convert').onclick` — trang này không có `btn-convert`. Cùng bệnh auto-init vô điều kiện của module dùng chung | Cùng gate `isOwnPage()` + helper guard null `on()`/`onClick()`/`setDisabled()` cho mọi nút + `new Viewer` chỉ khi viewport tồn tại | 5× → **0 lỗi tải, nhập 4/4 OK** |
| obj/stl-converter: `ReferenceError: Viewer is not defined at init` (:225 / :227) | init gán `({ Viewer } = ...)` mà **không khai báo `Viewer`** (module strict → ReferenceError) | Thêm `let Viewer = null` vào 2 file | → **0 lỗi tải; cube.obj / cube.stl nhập OK, render thật, "8 đỉnh · 12 mặt (~12 tris)"** |
| texture-atlas + texture-converter: `TypeError: Failed to resolve module specifier 'three' at init (glb-converter-app.js:433)` | 2 trang import `formatBytes` từ glb-converter-app.js → init dùng chung chạy → `import('three')` trong khi 2 trang không có importmap (và không dùng three — trích texture bằng parse tay, chuyển ảnh bằng canvas) | Gate ở trên — **không thêm importmap** (thêm importmap sẽ làm init dùng chung chạy tiếp và gắn nhầm file-input/btn-convert của trang texture) | → **0 lỗi tải; atlas nhập PNG OK + trích 3 texture từ GLB OK; converter nhập PNG OK** |
| Tràn ngang 390px hệ thống (scrollW 634) | `.viewer-layout { 290px 1fr 320px }` trong `main.css` khai báo SAU media query ≤900px nên đè lại layout 1 cột | Override 1 cột `<=900px` trong `<style>` của 7 file HTML (không chạm `main.css` dùng chung) | 634 → **390, không tràn ở cả 4 cỡ, 0 nút chồng** |
| (Phát hiện thêm khi xem ảnh) Overlay "Chưa tải mô hình" vẫn đè lên model đã render trên metadata/validator | `css/main.css:112` đặt `#empty-state { display:flex }` nên `.hidden = true` (UA rule `display:none`) bị đè — overlay không bao giờ mất | Helper `hideEmptyState()` = `style.display='none'`, thay 3 chỗ `.hidden=true` ở mỗi file `js/model-metadata-app.js`, `js/model-validator-app.js` | Ảnh before: overlay đè nhân vật → **after: `getComputedStyle display: "none"` cả 2 trang; nhân vật hiện sạch, status "đã tải, sẵn sàng kiểm tra", kết quả "10 đạt · Verdict: Đạt"** |
| (Phát hiện thêm) Chọn FBX trên glb-converter.html bị lặng im (không toast, không đổi UI) | Handler `change`: không tìm thấy file `.glb/.gltf` → `onImport(undefined)` return sớm | 1 dòng toast `"GLB Converter chỉ nhận file .glb hoặc .gltf."` khi có file chọn mà không có main, trong `js/glb-converter-app.js` | fbx-41 FAIL (lặng im) → **fbx-41 OK, toast từ chối hiện rõ** |

### Kiểm chứng
- `node --check` sạch 9/9 file JS. Test mới `test/test-fullsite-deadpages.js`: **57 PASS / 0 FAIL**
  (đã cập nhật allowlist `DYNAMIC_IDS` + 6 id nút động do builder khác thêm vào
  2 trang texture — xem §7).
- `test/test-round5d.js` (file-validator hồi quy sau khi sửa file dùng chung): **217 PASS / 0 FAIL**.
- Trình duyệt thật (builder A + kiểm chứng độc lập A2): 7/7 trang 0 lỗi tải,
  nhập OK, 18/18 nút chính PASS, không tràn 390/768/1280/1919. 2 trang đối chứng
  (converter, glb-converter) không crash.
- Full suite lúc A2 chạy: 4.816 PASS / 10 FAIL, 61 suites — FAIL chỉ ở
  test-neck-autofix (flaky, chạy lẻ lại 34/0) + test-viewer-scroll-autofit 39/8
  (việc của builder viewport, xem §7).

### Chưa sửa / giới hạn
- obj/stl: không có file OBJ/STL mẫu của user — kiểm bằng fixture cube tự tạo
  (8 đỉnh/12 mặt; STL ASCII 4 facet). Chưa kiểm file OBJ/STL thật lớn.
- texture: kiểm bằng PNG thật + GLB trích texture; chưa kiểm JPG/WebP đầu vào.
- `tools/glb-converter.html` vẫn tràn ngang 390px (scrollW 634, có từ before-report)
  — ngoài phạm vi nhóm A; để wave 2 (builder D).
- Tràn 634px: chỉ sửa 7 trang nhóm này; các trang viewer-layout khác vẫn tràn
  (cần sửa `main.css` chung — wave 2).

## 3. Nhóm B — meshy-pipeline Diagnose + xuất BVH 3 trang

### Lỗi → nguyên nhân đo được → cách sửa → số đo

| Lỗi | Nguyên nhân đo được | Cách sửa | Trước → Sau |
|---|---|---|---|
| Diagnose crash `Cannot read properties of undefined (reading '1')` — 10 nút meshy, 32 lần | `js/meshy-pipeline.js:2043` gọi `checkGroundAndOrigin(S.sampled, bbox)` nhưng hàm (`js/meshy-limits.js:159`) chỉ nhận `(bbox)`; `S.sampled.max` là `undefined` → `bbox.max[1]` throw. Call site sai duy nhất trong repo | `:2043` → `checkGroundAndOrigin(bbox)` (1 dòng) | 8/11 nút crash → **11/11 nút × 4 file, 0 page error**, kết quả Diagnose thật (panel "không phát hiện lỗi…", floating "chân chạm Y=0", diag5-all "Vai/hông sụp khi cử động") |
| BVH `frames is not iterable` (meshy + basicAI), 5 lần | `procClipToBVHFrames` trả OBJECT `{frames,dt,rootJoint}`, caller truyền nguyên object vào `buildBVH` (làm `for…of frames`). Lỗi ẩn cùng handler: `new Blob([bvh])` với `bvh` là object → file `"[object Object]"` | `js/bvh-export.js`: `buildBVH` nhận cả mảng lẫn object `{frames,dt}`; ưu tiên dt `opts.dt ?? frameTime ?? sampledDt ?? 1/fps ?? … ?? 1/24`; guard + lỗi rõ ràng. `js/meshy-pipeline.js:1663–1685` viết lại: destructure `{frames,dt}`, `new Blob([bvh.text])`, `try/catch` | Crash 5 lần → **meshy xuất BVH thật 2/4 file** (GLB mesh + GLB rigged: 167 frame, 64 khớp, 195 ch, 242.584 B, strict-parse PASS). 2 FBX xem mục "chưa sửa" |
| BVH basicaccurig `Maximum call stack size exceeded`, 3 lần | `renameJointsToExport` preset Unity map trùng tên (spine+spine2→`Spine`, chest+upperChest→`Chest`) → khớp tự làm cha mình → `emitJoint` đệ quy vô hạn. Lỗi ẩn cùng handler: truyền `S.mapping` (tên gốc) với khớp đã rename → BVH toàn rotation 0 (clip đóng băng) | `js/basicaccurig-export.js`: tên xuất duy nhất (trùng → giữ tên gốc + hậu tố `.002`/`.003`, parent remap nhất quán). `js/basicaccurig.js:1262–1285` viết lại: dịch role map qua rename (theo mẫu `js/basicrig.js:2256-2257`), `bvh.text`, `try/catch`. `js/bvh-export.js` thêm phòng thủ: giữ khớp đầu tiên khi trùng tên, loại self-parent, visited-Set + depth cap, sanitize tên khớp thành 1 token lúc in (`Left Upper Arm` → `Left_Upper_Arm`, lookup rotation vẫn tên gốc) | Stack overflow 3 lần → **bac xuất BVH thật 3/4 file** (GLB rigged, FBX mesh, FBX rigged: 33 frame, 64 khớp, 195 ch, 58.824 B, maxRot 69,8°, strict-parse PASS). 1 file xem mục "chưa sửa" |

### Kiểm chứng (điều phối viên kiểm lại độc lập)
- `node --check` sạch 4/4 file JS. Test mới `test/test-fullsite-meshy-bvh.js`: **37 PASS / 0 FAIL**.
- 8 suite liên quan trực tiếp tới file sửa: **803 PASS / 0 FAIL** (accurig 34/0,
  autorig-rokoko 31/0, basicaccurig-advanced 55/0, basicaccurig-max 66/0,
  basicaccurig 73/0, fbx-to-bvh 54/0, fullsite-meshy-bvh 37/0, meshy-pipeline 453/0).
- Tự parse lại 2 file BVH trên đĩa: meshy HIERARCHY ✓ ROOT ✓ 167 frame, 63 JOINT
  + ROOT = 64 khớp, 167 dòng motion, 242.584 B; bac HIERARCHY ✓ ROOT ✓ 33 frame,
  64 khớp, 33 dòng motion, 58.824 B.
- **Kiểm chứng độc lập lần 2 (builder B2, chỉ-đọc, không sửa file repo):**
  Diagnose 0 crash / 44 lần bấm (11 nút × 4 file, run-1) + 0 lỗi run-2 trên trạng
  thái đĩa hiện tại (B vẫn đang sửa file lúc B2 kiểm — B2 chạy lại run-2 sau mọi
  sửa của B, kết luận không đổi); BVH parse 5 PASS / 1 FAIL (FAIL duy nhất là
  file basicAI 15 B); Auto Pipeline chạy xong 167,4 s, 0 lỗi, thanh loading còn
  nguyên; layout 0 tràn cả 2 trang, bac 8 chồng có sẵn; test 37/0; node --check
  5/5 sạch. B2 xác nhận artefact 11:57 (`neckCheckAxis is not defined`) là torn
  read lúc `js/rig.js` đang bị viết dở (định nghĩa + import chưa có trên đĩa lúc
  trình duyệt load) — đĩa hiện tại cả 2 đều có mặt, chạy lại thieulam FBX xuất
  BVH bình thường.
- Trình duyệt thật: Diagnose 11/11×4 file 0 lỗi; BVH strict-parse 5/5 PASS;
  meshy 0 tràn/0 chồng ở 390/768/1280/1919, bac 0 tràn + 8 chồng có từ trước;
  Auto Pipeline meshy xong 220,6 s, 0 lỗi, thanh % hiện, tải được 1 GLB
  (không bị phá bởi sửa `meshy-pipeline.js`).

### ⚠️ Lưu ý khi đẩy nhóm B — basicAI tải file rác (chưa sửa, cần wave 2 vá gấp)
Sau khi sửa module chung `js/bvh-export.js`, nút BVH basicAI hết throw nhưng
**tải file rác 15 byte `"[object Object]"`** — đã xác minh bằng cả code lẫn file
trên đĩa (`basicai-glb-rigged-...bvh` 15 byte lúc 11:51). Nguyên nhân:
handler `js/basicai.js:1696-1703` vẫn làm `new Blob([bvh])` với `bvh` là object
(giờ `buildBVH` trả object có `.text`), và `frames.length` là `undefined`
(báo "(undefined frame…)"). Trước đẩy nhóm B thì nút này crash (lỗi hiện rõ);
sau đẩy thì tải file rác (lỗi im lặng, dễ gây hiểu nhầm hơn). **Wave 2 phải vá
`js/basicai.js` ngay sau đẩy** (bản vá đã viết sẵn, xem §5). File `js/basicai.js`
thuộc builder loading (đã đẩy xong) nên wave 2 được sửa.

### Chưa sửa được (lý do thật)
1. **basicAI (3 nút):** chưa áp dụng — xem bản vá wave 2 ở §5.
2. **meshy BVH trên 2 FBX:** Auto-Rig từ chối FBX theo thiết kế
   (`[400] invalid_file_format: Rigging API bắt buộc file GLB`) → không có
   rig/clip để xuất. Đổi cổng này là thay đổi hành vi sản phẩm, ngoài phạm vi.
3. **bac BVH trên GLB mesh (`nhanvat3_1.glb`):** rig bị từ chối bởi neck-check
   (4/1024 đỉnh không đạt kiểm tra ẩn, gap-sectors:4) — thuộc builder Hoạt ảnh
   (`js/neck-autofix.js`, đóng băng).
4. **basicaccurig 8 cặp nút chồng** (đúng 8 chồng như báo cáo gốc §5, mọi cỡ)
   — có từ trước, layout wave 2.

## 4. Nhóm C — từ chối im lặng + rig-algorithms

### Lỗi → nguyên nhân đo được → cách sửa → số đo
| Lỗi | Nguyên nhân đo được | Cách sửa | Trước → Sau |
|---|---|---|---|
| glb-compressor từ chối im lặng file GLB rigged | (a) App `await` dynamic import three.js/Viewer/import.js rồi mới gắn listener `#file-input` — listener chỉ gắn sau **~12 s** từ lúc mở trang (dispatch change ở 5,9/6,5/7,7 s đều im; 12,6 s mới phản hồi). File chọn trước lúc đó mất im lặng vì change không fire lại. Đây là lỗi thật (người dùng mở trang rồi chọn file ngay cũng gặp), không phải lỗi probe. (b) Thiếu phản hồi ngay + cảnh báo rigged | Gắn listener `#file-input` NGAY ở đầu hàm app (trước mọi dynamic import) ở cả 5 file — file chọn sớm được xếp hàng (`queuedFile`/`queuedChangeEvent`) + báo "Đang nhập…" ngay, xử lý khi `appReady = true`; chỉ còn đúng 1 listener change mỗi file (không nhập 2 lần). Thêm guard `#opt-results` (app optimizer không chạy ké trên trang Compressor), cảnh báo rigged + xử lý rigged như file thường (strip skin khi xuất GLB tĩnh) | Nhập cả 2 file GLB đều `false`, 0 lỗi console, status kẹt "Chưa tải mô hình" → **nhập OK, phản hồi ngay "Đang nhập…", nút Nén chạy, báo rõ file rigged được chấp nhận, xuất GLB tĩnh** |
| material-inspector / model-statistics / texture-inspector: mỗi trang từ chối im lặng 1 file rigged | Cùng nguyên nhân (a) + thiếu xử lý SkinnedMesh | Cùng sửa listener sớm + xếp hàng ở cả 3 file; liệt kê material/texture/thống kê trên SkinnedMesh | (đang kiểm chứng trình duyệt — xem dưới) |
| rig-algorithms: lỗi `null[0]` ở nút UniRig/HumanRig khi chưa rig | `sampledData()` trong `js/rig-algorithms.js`: `wts.push(S.weights[vi] \|\| [])` — khi đã nhập file nhưng CHƯA rig, `S.weights === null` nên đọc `null[0]` ném `Cannot read properties of null (reading '0')`. Hai nút UniRig/HumanRig chỉ guard `!S.positions`, không guard `!S.rig \|\| !S.weights` như các nút skin/pinocchio/export | Thêm guard vào 2 handler + làm `sampledData` null-safe | (đang kiểm chứng trình duyệt — xem dưới) |

### Kiểm chứng (đã xong — probe đủ 6 trang, 896,8 s, exit 0)
- `node --check` sạch 6/6 file JS. Test `test/test-fullsite-silent-refusals.js`: **58 PASS / 0 FAIL**
  (§4 assert guard null[0], §5 assert listener sớm + xếp hàng).
- Trình duyệt thật (probe-after.mjs đủ 6 trang, `report.json` 13:37–13:55Z):
  **6/6 trang 0 lỗi tải, 0 lỗi nút** — glb-compressor (nhập 2/2 GLB OK, 4 nút),
  glb-optimizer (nhập 2/2 GLB OK, 4 nút), material-inspector (nhập 4/4 OK, 4 nút),
  model-statistics (nhập 4/4 OK, 4 nút), texture-inspector (nhập 2/2 OK, 2 nút),
  rig-algorithms (nhập 4/4 OK, **25 nút 0 lỗi**, nút rig "64 khớp, Bone Heat,
  0 đỉnh chưa gán" trên cả 4 file, nút Export tải `rig-algorithms-rigged.glb` thật).
  0 nút chồng ở mọi trang. 2 lần screenshot timeout 10 s (chờ font, do VM tải nặng)
  — không phải lỗi trang.
- **Layout 390px vẫn tràn (có từ trước, wave 2 — không thuộc nhóm C):**
  glb-compressor, glb-optimizer, model-statistics, texture-inspector tràn 634px;
  rig-algorithms tràn 437px; material-inspector probe không báo tràn (scrollW đo
  được 1280 — bất thường, để wave 2 kiểm lại ở 390). 768/1280/1919 không tràn.
- `tools/rig-algorithms.html` có thêm 2 script inline của điều phối viên
  Rigbiendang + multiform (mount nút Rigbiendang, dropdown dạng cơ thể) —
  KHÔNG phải nhóm C sửa; nhóm C không chạm file này.

## 5. Nhóm E — blender-addons Puppet Monitor

### Lỗi → nguyên nhân đo được → cách sửa → số đo
| Lỗi | Nguyên nhân đo được | Cách sửa | Trước → Sau |
|---|---|---|---|
| Nút Puppet Monitor crash trên file rigged: `measureBoneRotation: bone [object Object] not found` | Caller trong `js/blender-addons.js` truyền thẳng object xương vào `measureBoneRotation(S.object, spine2, ...)` trong khi hàm (`js/auto-rig.js:284`) nhận TÊN xương (string) và tìm bằng `skel.bones.find(b => b.name === boneName)` — `boneName` thành `"[object Object]"` nên không khớp tên nào. Chỉ có 1 call-site trong `js/blender-addons.js`; `js/ba-real.js` có 0 call-site; các call nội bộ trong `js/auto-rig.js` (dòng 351, 982, 1185) đều truyền tên đúng | Sửa phía caller: truyền `spine2.name` (chuỗi fallback `'Spine2' → 'mixamorigSpine2' → 'Spine02' → 'spine02' → 'mixamorigSpine1' → S.playBoneMap.spine`); bọc `try/catch` (không đo được thì báo rõ lý do, không crash trang); sửa số đo "undefined mm" (measureBoneRotation trả maxDisp/restoreErr theo ĐƠN VỊ MÉT → đổi sang mm bằng ×1000) | (đang kiểm chứng trình duyệt — probe chưa chạy; xem dưới) |
| 3 lần stack overflow không gắn được nút | `monitorDeformation` (`js/puppet-studio.js:286`) là hàm thuần túy, không đệ quy — không phải nguồn stack overflow. 3 lần trong báo cáo gốc không gắn được nút nào (chỉ có 3 lần measureBoneRotation gắn nút btn-ba-puppet-monitor) | Cần tái hiện bằng probe-sweep (chưa có file kết quả) — đang chờ probe | Chưa kết luận |

### Kiểm chứng (đã xong — probe-after2.mjs, 1.908,4 s, exit 0)
- `node --check` sạch 2/2 file JS. Test mới `test/test-fullsite-blender-monitor.js`:
  **31 PASS / 0 FAIL** (đã sửa 1 assertion sai của test: đòi rig ARP có xương tên
  `Spine2`, tên thật theo cây Standard 64 là `Spine01/Spine02` — handler vẫn đúng
  vì fallback chain có `Spine02`; đã sửa cả ghi chú `ARP 'Spine2'` → `'Spine02'`
  trong code).
- Trình duyệt thật (`probe-report-after2.json`, `total errors=0 stackOverflow=0 monitor=0`):
  nhập nhanvat3_1.glb OK (mesh-only, Monitor disabled đúng vì chưa có rig);
  nhập nhanvat2_Rigged.glb OK (21 khớp) → Monitor chạy, xương `Spine` (qua
  playBoneMap.spine), độ giãn đo thật 1,00× → tự sửa 1,00×, xoay thử 30°: da dịch
  tối đa **103,7 mm** (2000/2000 đỉnh), lỗi trả về 0,000 mm, 0 lỗi mới;
  nhập FBX Mixamo OK (41 khớp) → Monitor xương `mixamorigSpine2`, **266,5 mm**,
  0,000 mm, 0 lỗi; nhập FBX thieulam OK (41 khớp) → Monitor `mixamorigSpine2`,
  **163,1 mm**, 0,000 mm, 0 lỗi. Phát clip walk + run trên cả 3 file rigged:
  0 lỗi (phát clip vẫn chạy đúng sau sửa `play()` của `js/viewer.js`).
  Layout 390/768/1280/1919: không tràn, 0 lỗi mới. 4 lần screenshot timeout 30 s
  (chờ font, do VM tải nặng) — không phải lỗi trang.
- **3 lần stack overflow không tái hiện được** trong lần probe này
  (`stackOverflows: []`) — không gắn được nút nào trước đây; Monitor chạy xong
  3/3 file rigged không overflow. Ghi nhận là không tái hiện, không bịa nguyên nhân.
- Kiểm code: `js/ba-real.js` 0 call-site; `js/auto-rig.js` không sửa (cấm).
- Lỗi Puppet xé mesh đã sửa xong ở vòng trước (đã đẩy `73343c6a`) — không làm lại.

## 6. Các nhóm đã đẩy trước (tóm tắt — chi tiết ở báo cáo riêng từng nhóm)

- **Animation (builder Hoạt ảnh, đẩy `73343c6a`):** biến dạng đổi clip do
  `Viewer.play()` snapshot tư thế từ clip đang phát — sửa 1 dòng `this.resetPose()`
  trong `js/viewer.js:311` (Combo tay [116,4°]→[29,4°], đùi [77,7°]→[0°]);
  S2 FBX master dừng ở Apply, S5 slot mục tiêu riêng, S6 REVIEW → apply,
  SNECK test-neck-autofix 34/0, Bindmap mapping 23/23. File: `js/viewer.js`,
  `js/autogen-master.js`, `js/auto-rig.js`, `js/app.js`, `js/i18n.js`, `js/import.js`,
  `js/neck-autofix.js`, `js/accurig-wizard.js`, `js/autogen-weights.js`,
  `js/autogen-mapping.js`, `test/test-idle.js` (mới), `test/test-autogen-suite.js`,
  `test/test-animation-errors.js`, `test/test-neck-autofix.js`, `docs/ANIMATION-ERRORS-FIX.md`.
- **Tay đơ + Puppet (đẩy `73343c6a`):** clip procedural có track tay nhưng trục x
  xương tay Mixamo là hướng vung ngang — sửa bằng `detectArmAxes()` +
  `adaptClipToRig()` trong `js/ba-real.js`; Puppet `puppetParent('root')` làm
  skeleton tách khỏi scene → `null` + `snapPuppetJoints()` căn 62 khớp.
  File: `js/ba-real.js`, `js/blender-addons.js`, `test/test-blender-addons-arms.js`
  (mới), `docs/TOOLS-ROUND6-BLENDER-ADDONS.md`.
- **Loading tiến độ Auto Gen (đẩy `f0652d88`, 15 file):** module dùng chung
  `js/autogen-progress.js` (% + tên bước + ETA + Hủy thật); lod Generate crash
  `generateBar.start is not a function` sửa tận gốc (gọi nhầm wrapper thay vì
  `.bar`) — kiểm bằng trình duyệt thật: LOD Generate chạy đủ 100%
  "LOD3 — 4.974 tris" trong 16 s, hủy ở 67% hoạt động. File:
  `js/autogen-progress.js`, `test/test-autogen-progress.js`,
  `test/test-advanim-progress.js`, `docs/AUTOGEN-PROGRESS.md`, `js/progress-bar.js`,
  `js/advanim-progress.js`, `js/rig-algorithms.js`, `js/basicai.js`, `js/lod-app.js`,
  `js/texture-app.js`, `tools/lod.html`, `tools/texture.html`,
  `test/test-autogen-progress.json`, `test/test-advanim-progress.json`,
  `test/test-lod.json`. Chưa xong: tích hợp animation.html + blender-addons.html
  (chỉ có bản tích hợp, chưa gắn code).

## 7. Danh sách chờ / chưa sửa được / phát hiện ngoài phạm vi

### Chờ builder khác xong mới kiểm/sửa được
- **basicAI BVH (bản vá wave 2, chưa áp dụng)** — handler `bai-export-bvh-btn`
  (`js/basicai.js:1696-1703`, theo code hiện tại):
  ```js
  const sampled = procClipToBVHFrames(S.currentClip, S.mapping || {}, S.rig.joints);
  const bvh = buildBVH(S.rig.joints, sampled.frames, { dt: sampled.dt });
  const blob = new Blob([bvh.text], { type: 'text/plain' });
  downloadBlob(blob, `basicai-${S.currentClip.id}.bvh`);
  setResult('bai-step5-result', `Đã xuất BVH "${S.currentClip.name}" (${bvh.frames} frame, ${S.rig.jointCount} xương).`);
  log(`Xuất BVH ${bvh.frames} frame.`);
  ```
  Cùng bản vá: `bai-weights-fix-btn` — `measureInputForRig (:451, return)` thêm
  `jointPositions: Object.fromEntries(joints.map((j) => [j.name, j.position]))`
  (nguyên nhân: `Object.keys(undefined)` tại `resolveBone (testrig-measure.js:129)`
  ← `worstRegionsFromMeasure (autogen-weights.js:27)` ← `basicai.js:1220` —
  `measureInputForRig` không set `jointPositions`); `bai-ikfk-btn` —
  `basicai.js:1072: ${roll}` → `${rollPct}` trong dòng `log()`.
- **lod Generate** — ĐÃ XONG (sửa + kiểm + đẩy `f0652d88`, xem §6).
- **animation.html 21 nút rig crash** — ĐÃ XONG (builder Hoạt ảnh, đẩy `73343c6a`, xem §6).

### Chưa sửa được / ngoài phạm vi wave 1
- **Wave 2 — D (layout 390px): ĐÃ XONG — xem §9.** Tràn ngang 634px hệ thống trên 24 trang đã sửa tận gốc ở `css/main.css`; 3d-viewer còn 1 nút chồng (`vx-btn-what <> vx-btn-scene-settings`) thuộc file của builder viewport — xem §9.
- **Wave 2 — F (~60 nút chết, REPORT.md §5): ĐÃ XONG — xem §9.** Triage 29 nút, 3 sửa thật, còn lại là false positive / chậm (không chết) / thuộc file cấm hoặc file builder khác đang sửa dở.
- **3 lần stack overflow blender-addons:** chưa kết luận (chờ probe-sweep nhóm E).
- **meshy BVH trên 2 FBX + bac BVH trên GLB mesh:** xem §3.
- **Nhập file quái boss/monster + hỗ trợ nhiều dạng cơ thể:** điều phối viên riêng
  đang làm (không thuộc fix-all này); nhóm fix-all chỉ sửa lỗi nhập trên 4 file
  test gốc, không sửa `js/rig.js`, `js/auto-rig.js`, `js/mapping.js`, `js/packs.js`,
  `js/clip-tracks.js`, `js/neck-autofix.js` cho phần đó.
- **Lỗi viewport (cuộn chuột mất hình + object quá to):** builder riêng đang sửa
  (`js/viewer.js` đóng băng với fix-all; bằng chứng ở
  `~/workspace/viewer-scroll-autofit-test/`).

### Phát hiện ngoài phạm vi (ghi lại, không tự sửa)
- **2 file texture `-app.js` bị builder khác sửa thêm tính năng** (mtime 12:37/12:39Z):
  `js/texture-atlas-app.js` + `js/texture-converter-app.js` thêm Xuất GLB (UV remap),
  Tải script Blender .py, Tải ZIP, progress-slot. Các nút mới này **chưa được kiểm
  bằng trình duyệt** — cần 1 vòng kiểm riêng; không rõ builder nào thêm (không phải
  builder fix-all). Test nhóm A đã cập nhật allowlist `DYNAMIC_IDS` + 6 id động
  để suite vẫn xanh.
- **`test-i18n.js` hiện 44/4** (FAIL duy nhất còn lại của toàn cây): hard VI literals
  do các builder khác thêm sau khi builder Hoạt ảnh sửa xong 48/0 — ở `js/app.js`
  (chuỗi Rigbiendang của điều phối viên quái), `js/cleaner-app.js`,
  `js/lod-app.js`, `js/texture-app.js`. Không thuộc fix-all; cần người thêm vào sửa.
- **`test-viewer-scroll-autofit.js` ĐÃ XANH (47/0)** — builder viewport đã sửa xong
  (trước đó 39/8); `test-viewer-exact.js` 243/0. Không còn FAIL nào thuộc builder viewport.
- **`test-neck-autofix.js` flaky 32/2 → 34/0:** lúc chạy toàn cây là 32/2 do điều phối
  viên quái đang sửa dở `js/rig.js` + `js/neck-autofix.js`; chạy lại lẻ ngay sau đó 34/0.
- **`js/blender-addons.js` đổi lúc 12:10Z, `tools/rig-algorithms.html` đổi lúc
  12:21Z** (sau khi builder E/C dừng): `rig-algorithms.html` là 2 script inline
  của điều phối viên Rigbiendang + multiform (đã xác nhận qua C3); `blender-addons.js`
  12:10Z chưa xác định được ai sửa — cần parent kiểm tra chồng chéo trước khi đẩy.
- **Lỗi mới ngoài phạm vi, phát hiện lúc chạy lại bac FBX:** `ReferenceError:
  neckCheckAxis is not defined` tại `checkNeckHeadGeometry (js/rig.js:399)` ←
  `onImportFile (basicaccurig.js:408)`, kèm `getBodyFormOverride is not defined`
  (`js/rig.js:312`) — lúc đó `js/rig.js` vừa bị sửa bởi builder khác (file mới
  import `./body-forms.js`) → artifact sửa đồng thời, không phải lỗi BVH.
- **Full-suite tổng — ĐÃ CHẠY XONG (runner nối tiếp chống restart):**
  `full-suite-cumulative.log`, 90 suite, ghi nhận **7.377 PASS / 10 FAIL**.
  Chạy lại lẻ ngay sau đó: `test-multiform.js` 137/0 (lúc chạy toàn cây là 128/4 —
  điều phối viên quái sửa xong 4 FAIL của họ giữa chừng) và
  `test-neck-autofix.js` 34/0 (lúc chạy là 32/2 — do quái sửa dở file giữa chừng).
  **Thực chất hiện tại: 7.388 PASS / 4 FAIL**, FAIL duy nhất còn lại là
  `test-i18n.js` 44/4 (xem dưới). `test-round5-schema.js` ghi pass=0 vì file này
  KHÔNG phải test runner — chỉ là module định nghĩa schema JSON chung cho 4 harness
  vòng 5 (87 dòng, không có check nào, exit 0, node --check sạch); runner đếm
  nhầm thành suite 0 check, không phải lỗi.

## 8. Hạ tầng — daemon restart giết builder (ghi lại để khỏi mất việc)

3 lần restart giết builder đang chạy: 11:21:38Z (C, E — "restart drain"),
12:48:30Z (C2, E2), 13:24:39Z (C3, E3) — "no live runtime handle or restart
checkpoint". Nhóm C/E phải giao lại 3 lần. Bài học áp dụng từ lần 3:
**checkpoint ra đĩa sau mỗi bước** (report.json + REPORT-DRAFT.md cập nhật dần),
chạy probe theo từng trang ngắn, không chạy một phiên trình duyệt dài duy nhất.
Probe của điều phối viên cũng bị restart giết 1 lần (không mất gì vì script
`flush()` sau mỗi trang).

## 9. Wave 2 — D (layout 390px) + F (nút chết) — ĐÃ XONG, CHƯA ĐẨY

Điều phối viên Wave 2 (3 builder con D1/D2/F + 1 builder nối tiếp F2 sau khi
daemon restart giết F). Bằng chứng: `~/workspace/demo-game3d-fixall-test/wave2/`
(D1-REPORT.md, D2-REPORT.md, F-REPORT.md, probe-*.mjs, before/after JSON +
ảnh). Điều phối viên kiểm lại độc lập: chạy lại test layout 95/0 +
deadbuttons 39/0, đọc diff 3 file F sửa với remote cdbc6b78, xem ảnh sau sửa.

### D1 — tràn ngang 634px hệ thống (chỉ `css/main.css`)
- Nguyên nhân đúng chẩn đoán wave 1: `.viewer-layout { 290px 1fr 320px }`
  (dòng 98, sau media query ≤900px) — đo thật computed `290px 24px 320px` =
  đúng 634px scrollWidth trên 17 trang tràn.
- Sửa: block `@media (max-width: 900px)` mới ngay sau rule 3 cột,
  `.layout.viewer-layout { grid-template-columns: minmax(0, 1fr); }` +
  `> * { min-width: 0; }`. Desktop giữ nguyên 3 cột.
- Kết quả đo thật: **24/24 trang 634 → 390 ở 390px; cả 30 trang (24 + 6
  kiểm chứng) sạch ở 390/768/1280/1919, 0 tràn, 0 pageerror** (after-*.json).
- Phát hiện thêm: 3/6 trang "đã sạch" thực ra tràn — basicrig 404→390
  (select bodyform 336px), rig-algorithms 437→390 (canvas THREE 419px kéo
  track grid + label bodyform), testrig 395→390 — sửa bằng rule page-scoped
  trong cùng block main.css. Lưu ý: meshy-pipeline có thead 854px nhưng
  trong container overflow ẩn nên scrollWidth vẫn 390 — không phải tràn.
- Test mới `test/test-fullsite-layout.js`: **83/0** (sau gộp mục D2: **95/0**).

### D2 — nút chồng (chỉ CSS/HTML 4 file)
- **0 cặp chồng trên cả 5 trang ở cả 4 cỡ** (sau nhập GLB thật cũng 0):
  basicAI 3 → 0 (94 nút), basicaccurig 41/42/45/53 → 0 (242 nút),
  obj-viewer 1 → 0, stl-viewer 2 → 0, retopology 0 (không cần sửa).
- Nguyên nhân gốc: list 81 clip nhốt trong hộp `max-height:260px;
  overflow:auto`, mỗi hàng 44px → nút clip ngoài cửa sổ đè lên nút sau
  list. Sửa (`css/basicai.css`, `css/basicaccurig.css`): list mở hết
  (`max-height:none; overflow:visible`) + nút clip `min-height:28px`.
  Đánh đổi thật: trang dài thêm (~2.750px cho list 81 clip).
- obj/stl-viewer: toolbar wrap thành cột dọc đè nút Import (do tràn 634px
  bóp cột workspace về ~2px) — sửa `flex-wrap:nowrap` + `white-space:nowrap`
  trong `tools/obj-viewer.html`, `tools/stl-viewer.html` (lớp phòng thủ; D1
  đã sửa gốc bằng main.css giữa phiên đo của D2 — D2 kiểm A/B, bỏ sửa của
  mình vẫn 0 cặp).
- Chẩn đoán (không sửa): **3d-viewer còn 1 cặp chồng thật**
  `vx-btn-what <> vx-btn-scene-settings` 57x15 + tràn 1077px — nguyên nhân ở
  `css/viewer-exact.css` (`.vx-header` cao cố định 64px không wrap/cuộn;
  nút what thiếu `white-space:nowrap` nên chữ wrap cao 119px đè lên nút Cài
  đặt cảnh) — thuộc builder viewport, đề xuất sửa ở wave2/D2-REPORT.md §4.
  **animation: cặp cũ `btn-select-all <> Menu` không còn tái hiện** ở cả 4
  tab mobile (shell v2 chỉ hiện 1 panel) — không cần sửa.
- Check overlap (12) đã gộp vào `test/test-fullsite-layout.js` §8.

### F/F2 — nút chết (triage 29 nút §4, 3 sửa thật)
- **3 sửa thật, đã kiểm bằng trình duyệt thật:**
  1. analyzer `btn-signin`: `alert()` → `toast()` trong trang (tái dùng key
     `signinDemo`, không thêm chuỗi mới) — `js/analyzer-app.js`.
  2. glb-inspector cây phân cấp: thêm toggle ▾/▸ thật + listener ủy quyền
     (ẩn/hiện nhánh con, đổi DOM thật) — `js/glb-inspector-app.js`.
  3. basicAI `bai-paint-show`: 2 `return` lặng → báo rõ bằng tiếng Anh
     không dấu qua `setResult` (chưa có mesh đã gán da / chưa chọn xương) —
     `js/basicai.js`.
- **Phần lớn còn lại là false positive, đã chứng minh bằng click thật:**
  file-picker mở được (Nhập mocap, Chọn video, btn-import các trang,
  blender mgr-import/add), nút khóa đúng luật (bai-export-baked,
  ral-export), guard báo rõ (ral-modular, bac reportcard tải được file JSON
  thật, meshy floating báo đúng cả 2 nhánh, glb-compressor btn-apply chạy ra
  số đo thật, basicAI manual-rig dừng đúng cổng neck-check).
- **4 việc F2 hoàn tất sau khi F bị restart giết (17:17 UTC):**
  1. blender-quickrig — **CHẬM, không chết**: Bone Heat 38.170 verts đi
     54% (t=5s) → 80% (t=40s) → **t=45s nút mở**; bấm QuickRig chạy thật
     (deform 64 + control 18, map 39, 107 ms, rig mới 64 khớp, clip
     basic_walk ĐANG PHÁT). Probe 15–20s trước đó đo quá sớm. 0 lỗi.
  2. basicAI baked-lock — **full-flow chạy hoàn toàn**: nhập GLB rigged →
     AI Rig (76/100 · 14/14) → phát clip → Split → Bakery (34 frame) →
     `bai-export-baked-btn` mở → **tải được `basicai-baked-deform.glb`
     2935 KB**. 0 lỗi.
  3. rig-algorithms fullchain — **chạy, tải được file thật** (chỉ chậm):
     Tạo rig Standard 64 (64 khớp, 38.170 đỉnh, 0 chưa gán) → Xuất →
     **tải thật `rig-algorithms-rigged.glb`, 3.190.368 B** (GLB xong sau
     ~25–30s; 2 lần `waitForEvent('download')` không thấy sự kiện là giới
     hạn của promise chờ đó, probe đối chứng anchor rời vẫn tải được).
  4. animation.html (chẩn đoán, cấm sửa): `btn-signin` **chết thật dạng
     alert** (không đổi DOM) — thuộc builder app.js (cách sửa đã chứng minh
     ở analyzer: alert → toast); `btn-mocap-rec-start` **CHẠY** (catch path
     hiện "Không tải được MediaPipe: Requested device not found", 0
     pageerror — probe-f1 đo sai do nút nằm trong `#mocap-camera-box`
     đang `hidden`); `btn-mocap-video` + `btn-import` false positive.
- Test mới `test/test-fullsite-deadbuttons.js`: **31/0 (F) → 39/0 (F2,
  +8 check §8)**. `node --check` sạch mọi file sửa. `test-i18n` vẫn 45/3
  (F/F2 không thêm chuỗi VI cứng nào).
- **Chưa sửa được (lý do thật):** animation `btn-signin` + lod/texture
  `btn-signin` (file cấm sửa, thuộc builder khác); basicrig `btn-br-bvh`,
  retopology `btn-import2`/`btn-signin`, mesh-cleaner `btn-signin`
  (file DIFF vs remote — builder khác đang sửa dở, F hash-check rồi dừng
  đúng luật). QuickRig / rigalg-export / basicAI-export-baked: không chết
  (chậm/khóa đúng luật) — không cần sửa.
- Hạ tầng: F bị daemon restart giết 17:17 UTC (lúc gần xong); F2 nối tiếp
  chỉ làm 4 việc còn dở, không làm lại. Bài học probe: `scrollIntoViewIfNeeded`
  treo 30s trên trang dài — dùng scroll evaluate tức thì + click theo tọa độ.

### File wave 2 đã đổi (10 file, chưa đẩy)
`css/main.css`, `test/test-fullsite-layout.js`, `css/basicai.css`,
`css/basicaccurig.css`, `tools/obj-viewer.html`, `tools/stl-viewer.html`,
`js/analyzer-app.js`, `js/glb-inspector-app.js`, `js/basicai.js`,
`test/test-fullsite-deadbuttons.js`. KHÔNG nằm trong đợt này:
`js/blender-addons.js` đổi lúc 17:33 UTC do điều phối viên đa dạng cơ thể
(lazy import `js/quadruped-rig.js` — file này từng 404 trên GitHub Pages,
import tĩnh giết cả module) — không phải việc wave 2, không đẩy kèm.

### Chưa sửa được (từ wave 1, không đổi)
meshy BVH trên 2 FBX (Auto-Rig từ chối FBX theo thiết kế); bac BVH trên GLB
mesh (neck-check 4/1024); 3 stack overflow blender-addons không tái hiện
được (0 lần trong probe sau sửa).
