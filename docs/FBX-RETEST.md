# FBX-RETEST — Kiểm thử lại tất cả trang FBX: sửa lỗi import FBX và Auto Gen AI

- **Vòng:** Kiểm thử lại tất cả trang FBX — sửa lỗi import FBX và Auto Gen AI
- **Repo:** `~/workspace/Demo-Game3D`, remote head lúc giao: `237fba8c`
- **Ngày kiểm (builder 3):** 2026-12-01 (giờ UTC+7)
- **Builder 3 (tests + kiểm trình duyệt + docs):** file test `test/test-fbx-retest-builder3.js`,
  probe `~/workspace/fbx-retest-test/builder3/probe-retest.mjs`, docs này.
- **Bằng chứng tập trung:** `~/workspace/fbx-retest-test/` (`builder3/` — xem §7).
- **KHÔNG đẩy GitHub** trong vòng này. Builder 3 không sửa logic của builder 1/2
  (chỉ file test + docs của mình); các file cấm trong nhiệm vụ không bị đụng.

> Trạng thái sửa của builder 1/2 (cập nhật 2026-12-01 ~03:43 UTC): test mới
> **50 PASS / 0 FAIL** trên phiên bản app 02:47 UTC (md5 `4bb23e0c…`, xem §3).
> **CHẶN:** builder 1/2 sửa tiếp file app lúc ~03:34–03:36 UTC và làm HỎNG cú
> pháp module (`export` lồng trong khối `if (document…)` — xem §5.0): trang
> auto-gen-ai hiện chết hẳn, test builder 3 không load được, probe autogen
> phải chạy lại sau khi sửa xong. Spot-check 5 trang (§4.3) đã xong và không
> bị ảnh hưởng (dùng file app khác).

## 1. Bảng 15 trang FBX × file đã kiểm

Danh mục 15 trang theo `docs/FBX-PAGES.md` §1. Cột "Builder 3" ghi hình thức kiểm
độc lập của builder 3 trong vòng này (không lặp lại bằng chứng cũ của `FBX-PAGES.md`).

| # | Trang | Builder 3 kiểm | Kết quả |
|---|---|---|---|
| 1 | `tools/fbx-viewer.html` | Spot-check trình duyệt (rigged FBX) | PASS boot + nạp file (§4.3) |
| 2 | `tools/fbx-converter.html` | Spot-check trình duyệt (rigged FBX) | PASS (§4.3, ảnh đã xem) |
| 3 | `tools/fbx-inspector.html` | Chưa spot-check vòng này (giữ bằng chứng cũ) | — |
| 4 | `tools/fbx-to-bvh.html` | Chưa spot-check vòng này | — |
| 5 | `tools/fbx-animation-player.html` | Chưa spot-check vòng này | — |
| 6 | `tools/fbx-auto-gen-ai.html` | **Kiểm trình duyệt đầy đủ** (nv3 + soidown) + test Node §A–§E | §2 lỗi 1–4, §4 — **đang CHẶN bởi hồi quy §5.0** |
| 7 | `tools/fbx-optimizer.html` | Chưa spot-check vòng này | — |
| 8 | `tools/fbx-retarget.html` | Spot-check trình duyệt (rigged FBX) | PASS, model hiện, 100% (§4.3, ảnh đã xem) |
| 9 | `tools/fbx-merger.html` | Chưa spot-check vòng này | — |
| 10 | `tools/fbx-splitter.html` | Chưa spot-check vòng này | — |
| 11 | `tools/fbx-pose-editor.html` | Quét bù bằng lệnh builder 2 (`probe-all.js`) | **PASS nhập + hiển thị** (§4.6); export 100% trong trang nhưng chưa xác nhận download |
| 12 | `tools/fbx-auto-gen-ai-animation.html` | Spot-check trình duyệt (rigged FBX) + quét bù builder 2 | PASS boot + nạp file (§4.3); quét sâu (generate) đang chờ (§4.6) |
| 13 | `tools/fbx-clip-library.html` | Spot-check trình duyệt (rigged FBX) + quét bù builder 2 | **PASS với `.fbx`** (§4.3: mapping 19/23, model hiện, 100%); quét sâu (search + chọn clip) đang chờ (§4.6) |
| 14 | `tools/fbx-animation-mixer.html` | Quét bù bằng lệnh builder 2 (`probe-all.js`) | Chưa quét — đang chờ (§4.6) |
| 15 | `tools/fbx-pose-library.html` | Quét bù bằng lệnh builder 2 (`probe-all.js`) | Chưa quét — đang chờ (§4.6) |

## 2. Lỗi trước / sau (nguyên nhân thật + cách sửa)

### Lỗi 1 — "Unexpected token 'with'" ở bước 6 clip procedural (nv3)

- **Trước (ảnh user):** pipeline `fbx-auto-gen-ai.html` + `nhanvat3_NeckFix.glb`
  dừng ở bước 6/7 (clip procedural, 71%), báo `Unexpected token 'with'`,
  không xuất GLB.
- **Nguyên nhân thật (builder 1 xác định 2026-12-01, ghi trong file sửa):**
  `js/packs.js:6` dùng `import packsData from '../data/packs.json' with
  { type: 'json' }` — import attribute `with` chỉ có từ Chrome 123 /
  Firefox 139 / Safari 26.2. Trình duyệt cũ hơn (máy PC của user) parse
  `packs.js` lỗi ngay: `SyntaxError: Unexpected token 'with'`. Bước clip import
  động `packs.js` nên pipeline DỪNG ở bước 6/7; bước rig cũng import `packs.js`
  gián tiếp qua `js/auto-rig.js` nhưng đã catch rồi fallback rig nên chỉ bước
  clip chết hẳn. (Builder 3 xác nhận độc lập: `with` không xuất hiện như định
  danh trong bất kỳ file `js/*.js` nào; không có `eval`/`new Function` trong
  `js/` lẫn three r160; `JSON.parse` trên Node 24 báo token 1 ký tự `'w'`,
  không phải `'with'` — chỉ còn lại import attribute là nguồn SyntaxError
  khớp chuỗi lỗi. Trên VM Chromium 1255 lỗi KHÔNG tái hiện vì trình duyệt đủ
  mới để parse `with` — probe lần 1 chạy qua bước 6 tới bước 7/7, xem §4.1.)
- **Cách sửa (builder 1, đã vào cây 2026-12-01 ~02:31–02:33 UTC):** sinh clip
  Idle procedural NGAY TẠI TRANG — `LOCAL_IDLE_TRACK_SPECS` +
  `buildLocalProceduralIdle()` trong `js/fbx-auto-gen-ai-app.js`, đúng spec
  `KIND_TRACKS.idle` của `packs.js`; `buildProceduralClip()` không còn import
  `packs.js` ở bất cứ đường nào. `js/packs.js` giữ nguyên cho các trang khác
  (quyết định đổi `with` → `assert` toàn repo thuộc về coordinator — xem §5).
- **Kiểm chứng (builder 3):** test A5a (trigger `with` trong `packs.js:6`),
  A5b (clip fn không còn import `packs.js`), A9–A10 (clip local ≡ spec
  `packs.js` idle, track-by-track sai số < 1e-9, seam 0), A7–A8 (three thật:
  4 track, tay dịch **29,0 mm**). Probe trình duyệt trên code ĐÃ SỬA: xem §4.1
  (lần 3).

### Lỗi 2 — Export GLB khi file KHÔNG có texture: "No valid image data found"

- **Trước:** `THREE.GLTFExporter: No valid image data found. Unable to process texture`
  khi material có `map` mà `image` null (placeholder của FBXLoader khi texture
  ngoài thiếu / `.tga` không có loader) — cả file convert thất bại.
- **Nguyên nhân thật (đo bằng three r160 thật trong Node):**
  - File lỗi thật của user là **`tripo_convert_soidown_Anims.fbx`** (bước 7/7),
    không phải GLB rigged: FBX có Video **`.fbm`** (tên thư mục media nhúng,
    không phải ảnh) → FBXLoader cảnh báo `Image type "fbm" is not supported`
    → `map` + `normalMap` có `image=null` → `GLTFExporter.processImage` throw.
  - Material không texture: export binary OK (**1.936 B**).
  - Material có `map = new THREE.Texture()` (image null): throw đúng câu trên.
  - Sau khi gỡ `map = null`: export OK (**1.908 B**), gắn lại sau khi xuất thì
    scene gốc không đổi (test B1–B3).
- **Cách sửa (mẫu đã có trong repo):** `withSanitizedTextures` ở
  `js/fbx-converter-app.js:668` — chờ ảnh đang tải tối đa 3 s/ảnh, ảnh lỗi/thiếu
  thì gỡ tạm map lúc xuất rồi gắn lại, ghi log texture đã bỏ. Builder 1 đã nối
  cùng mẫu này vào `fbx-auto-gen-ai-app.js` dưới dạng helper pure mới
  `isBrokenTextureImage` / `brokenTextureSlots` (+ `EXPORT_TEXTURE_SLOTS`,
  8 khe) và gọi trong `exportGLB` (dòng ~1001, ~1193) — đã vào cây
  2026-12-01 ~02:31–02:33 UTC.
- **Sau (builder 3 kiểm):** test **B5 PASS** (exportGLB sanitize trước
  `parseAsync`), B6a–B6c PASS (helper pure đúng quy tắc). Probe trình duyệt
  trên code ĐÃ SỬA: xem §4.1–§4.2.

### Lỗi 3 — Mapping 0% trên mesh-only (nv3) + soidown (thú 4 chân)

- **Trước:** map theo tên cho **0%** trên cả hai (test C3):
  - nv3: file mesh-only thật (1 mesh, 0 skin, 0 anim, 3 ảnh nhúng) — chưa rig
    thì không có tên xương nào để map.
  - soidown rigged: 26 xương tên chung `bone_0..bone_25` — `autoMapWithFallbacks`
    0/23, `autoMapQuadruped` 0/25 (không tên vai trò nào khớp alias).
- **Nguyên nhân thật:** mapping của trang chỉ dùng tên; tên chung / chưa có xương
  thì không map được. Đường cứu đã có trong repo: rig fallback sinh xương tên
  chuẩn, và map theo topology (cây xương + vị trí).
- **Số đo (file thật, chỉ đọc):**
  - nv3 sau rig fallback (`generateRig('standard64', 1.8)`, 64 khớp):
    `autoMapWithFallbacks` = **23/23 (100%)** (test C2; khớp probe mesh-only cũ).
  - soidown (vị trí thế giới thật từ GLB): `autoMapByTopology` (bảng người) =
    **17/23 (74%)**, 1 shared (`upperChest->bone_3`); tìm được 2 chân sau đối
    xứng (`thighL=bone_18`, `thighR=bone_22`) (test C4–C5).
  - soidown theo đường sửa mới của builder 1: `detectBodyFormFromGeometry`
    (bbox thật) = **`quadruped`** (test C8); `mapQuadrupedByTopology` =
    **23/25 (92%)** — đúng giải phẫu: `head=bone_5` (không phải tai `bone_7`),
    `neck=bone_4`, đuôi `bone_15/16/17`, 4 chân đủ (chỉ thiếu 2 bàn chân trước
    `pawFL/pawFR` vì rig chỉ có 3 đốt chân trước) (test C9–C10);
    `computeMappingForBones(..., 'quadruped', bbox)` chọn topology-quad 23/25
    thay vì tên 0/25 (test C11); mesh-only → mapping `null` (chưa đo được),
    không phải 0% FAIL (test C12).
  - Form detection theo tên: soidown = `unknown` (đúng — không đoán bừa, test C6a);
    hình học thân ngang: dài Z **0,77 m** > cao Y **0,63 m**, 7 nhánh con từ
    `bone_0`/`bone_2` (test C6b).
  - File lỗi thật: `tripo_convert_soidown_Anims.fbx` (3.123.436 B), header
    binary FBX **7400** (test C13).
- **Sau:** mapping > 0% đã đo được bằng đường topology/fallback (test C2/C4 PASS).
  Việc nối đường này vào bước mapping của trang là phần sửa của builder 1 —
  xem kết quả probe soidown §4.2 (bước mapping trên trang sau sửa).

### Lỗi 4 — Kế hoạch tự sửa còn "[✗ KHÔNG LÀM ĐƯỢC]" vì thiếu callback

- **Trước (probe mesh-only cũ):** plan liệt kê 18 bước `[✗ KHÔNG LÀM ĐƯỢC]`
  (remap, neck autofix, rebind, 15 × fixPose) vì `engineCtx()` của trang chỉ đưa
  `getPose/resetPose/setJointPose/stopClip/runMapping/runNeckCheck/runTestRig`,
  thiếu `remap/runNeckAutofix/rebind/fixPose`.
- **Nguyên nhân thật:** `diagnoseToPlan` đánh `available=false` đúng theo
  `hasCallback(ctx, action)` trong `js/autogen-ai-fix.js:303` — engine làm đúng,
  trang chưa nối callback (test D3/D4 xác nhận đặc tả này).
- **Số đo (test D1/D2/D5/D6):** ctx đủ 4 callback → mọi bước sửa `available=true`,
  `renderPlan` không còn `KHÔNG LÀM ĐƯỢC`; `autoFix` chạy thật cả 4 callback
  (remap, runNeckAutofix, rebind, 14 × fixPose đều `ok`), không còn unfixable
  vì "thiếu callback" (unfixable còn lại chỉ là lý do đo được: Test Rig 10 < 70,
  Mapping 0% < 80%, Neck FAIL, pose fail).
- **Sau (builder 3 kiểm 2026-12-01 ~02:33 UTC):** `engineCtx` đã đưa đủ 4
  callback — `remap` (dòng ~1130), `rebind` → `rebindSkinWeights()` (~1137),
  `runNeckAutofix` → `runNeckAutofixOnPage()` (~1139), `fixPose` (~1143) —
  test **D7 PASS**. Cần probe trình duyệt xác nhận plan trên trang không còn
  `[✗ KHÔNG LÀM ĐƯỢC]` (xem §4.1–§4.2, lần chạy code đã sửa).

## 3. Số đo tổng hợp

| Đo | Giá trị | Nguồn |
|---|---|---|
| Test mới (builder 3) | **50 PASS / 0 FAIL** (50 checks, 1 file; trước khi sửa vào cây: 35/2 — B5, D7 FAIL đúng nghĩa hồi quy) | `test/test-fbx-retest-builder3.js` |
| Test mới (builder 1) | **59 PASS / 0 FAIL** (coordinator chạy lại đúng; tăng từ 53/0 — builder 1 thêm test) | `test/test-fbx-retest-builder1.js` |
| Test mới (builder 2) | **22 PASS / 0 FAIL** (auto-boot guard fixes ở `fbx-viewer-app.js` `#view-modes` + `glb-optimizer-app.js` `#opt-dedupe`; chạy lại 04:12 UTC) | `test/test-fbx-retest-builder2.js` |
| Full suite | **CHƯA XONG — tổng tạm tính sau 39/154 file: 2.211 PASS / 17 FAIL** (cộng dồn `full-suite-chunked.log`; 17 fail đều của glbcases, xem dưới; 1 file `test-autogen.js` TIMEOUT 600s chưa đếm). Batch 1 (file 19–40) xong 06:10 UTC; đang chạy batch 2. Baseline giao: 8.341/3, 105 suite — nay đã **154 file** test. Builder 1 chạy dở riêng: chết ở 15/102, 0 FAIL tới đó. | `~/workspace/animation-redesign-test/run-full-suite.sh` + `~/workspace/fbx-retest-test/builder3/run-chunk.sh` |
| Full suite — fail KHÔNG thuộc vòng này | `test/test-advanced-animation-glbcases.js`: **17 PASS / 17 FAIL** (chạy lại trực tiếp 04:35 UTC, cùng kết quả) — suite của vòng advanced-animation (coordinator khác): elbow-bend tracks (a1/a4/a5), PACKS quadruped (b1/b2/b4), page adapter `runTestRig: () => null` (c1/c2), autoMap UniRig bone_N 0/23 (e4), clipForm kind/form (f4/f5/f7), start/finish/cancel timer (g2/g3/g4), importAndRig/exportGLB hips-bob (h2/h3). Không liên quan file builder 3; không do vòng FBX-RETEST gây ra. Ghi rõ để coordinator phân biệt với 0 fail mới của vòng này. | `test/test-advanced-animation-glbcases.js` |
| Full suite — lưu ý | `test/test-advanced-animation.js` lần này **60/0** (không còn fail 59/1 đã biết trước đó — có thể coordinator khác đã sửa, hoặc số đếm đổi; cần tổng cuối để khẳng định). 2 bản full suite chạy song song (coordinator khác chạy `suite-baseline-run2.log`) nên tiến độ chậm (~1 suite/45s lúc tải cao). | — |
| Clip procedural Idle | 4 track, 48 frame, seam 0, tay dịch **29,0 mm** | test A1/A2/A8 (three thật) |
| Export GLB không texture | **1.936 B** OK; map hỏng throw; strip xong **1.908 B** OK | test B1–B3 (three thật) |
| Mapping nv3 sau rig fallback | **23/23 (100%)** | test C2 |
| Mapping soidown theo tên | **0/23** (human), **0/25** (quad) | test C3 |
| Mapping soidown theo topology | **17/23 (74%)**, 1 shared | test C4 |
| Form soidown theo tên | `unknown` (không đoán bừa) | test C6a |
| Callback autoFix (ctx đủ) | remap + neck + rebind + 14 fixPose đều `ok` | test D5 |
| `node --check` 8 file JS liên quan | PASS hết **trên phiên bản 02:47 UTC**; phiên bản hiện tại (03:36 UTC) FAIL ở `fbx-auto-gen-ai-app.js:1062` — xem §5.0 | test §E |
| Pipeline nv3 trên trình duyệt | tới bước 7/7, 86% lúc `t=92s` | probe lần 1 (§4) |

## 4. Kiểm trình duyệt độc lập (headless Chromium, server local)

Cách chạy: `node probe-retest.mjs <case>` trong `~/workspace/fbx-retest-test/builder3/`
(server http local phục vụ repo; CDN `three@0.160.0` route về vendor local
byte-identical vì Chromium trên VM không fetch được jsDelivr qua proxy — HTML giao
vẫn trỏ CDN thật). Mỗi ảnh đều được builder 3 tự xem trước khi báo.

### 4.1 fbx-auto-gen-ai + nhanvat3_NeckFix.glb (lỗi 1)

- **Lần 2 — BASELINE code CŨ (2026-12-01 ~02:22–02:47 UTC, trang tải code lúc
  02:23, trước sửa 02:27–02:33):** boot OK (1 canvas, status "Chưa tải mô hình",
  không tràn 1280). Pipeline 7/7: bước 3/7 (29%) lúc t=2s, bước 4/7 (50%) lúc
  t=62s, bước 7/7 (86%) lúc t=92s; cuối: status **"Auto Gen AI xong"**,
  steps `analyze:done scale-up:done autofix:warn rig:done mapping:done clip:done
  export:done`, sizes **Trước 2,67 MB → Sau (GLB) 3,54 MB**, 0 pageerror,
  0 console error, không tràn 390px. Nội dung báo cáo: rig `runAutoRigPipeline`
  44 xương Test Rig 59/100; **Mapping 23/23 (100%)**; clip procedural Idle
  (ghi `js/packs.js generateProceduralClip`) xương Hand_R dịch **22,6 mm**;
  xuất GLB 3,54 MB. **Plan vẫn còn `[✗ KHÔNG LÀM ĐƯỢC]`** (remap, rebind,
  14 × fixPose — thiếu callback, code cũ); autofix: Test Rig 10 FAIL, Mapping
  0% FAIL (đo lúc chưa rig), Neck PASS, Poses 0/14 FAIL. Log:
  `probe-nv3-run2.log`; JSON: `retest-nv3-probe.json`. **Hạn chế lần 2:** ảnh
  `running`/`done`/`390` đều timeout (headless-shell bận, xem §5 mục 6) nên
  chỉ có ảnh `empty` đã tự xem (trang boot sạch, empty state đúng, không toast
  lỗi); nút tải GLB bấm rồi nhưng không ra download event trong headless-shell
  (kích thước GLB 3,54 MB lấy từ `#sizes` — export đã xong, xem §5 mục 5).
- **Lần 1 (~01:55 UTC):** cùng kết quả tới bước 7/7 (86%) lúc t=92s, 0 lỗi;
  dừng ở `page.click #btn-download` timeout nên không có JSON (đã vá probe sau đó).
- **Lần 3 — code ĐÃ SỬA (`probe-run3-all.log`, ~03:0x UTC):** case nv3 +
  soidown **KHÔNG HỢP LỆ** — probe kiểm canvas sau 4s cố định trong lúc VM
  quá tải nên báo `bootFailed` giả (debug-boot riêng ngay sau đó cho thấy trang
  boot bình thường: `hasCanvas:true`, 0 pageerror). Đã vá probe (chờ canvas
  tới 60s) và chạy lại ở lần 4/4b — xem §4.4.

### 4.2 fbx-auto-gen-ai + soidown rigged (lỗi 2/3, bước 7)

Chưa có lần chạy hợp lệ nào hoàn tất:

- Lần 3: case soidown `bootFailed` giả (cùng nguyên nhân probe như nv3, §4.1).
- Lần 4 (03:20 UTC): bị giết bởi runtime restart khi nv3 đang chạy — soidown
  chưa tới lượt.
- Lần 4b (03:29 UTC): case soidown chết trang nhanh (VM vừa restart, load
  15–19; không kết luận lỗi trang); case `soidown-fbx` (file lỗi thật của user
  — FBX Anims có Video `.fbm`) boot tốt và chạy tới **bước 3/7, 33% lúc
  t=62–78s** rồi bị giết cùng restart lần 2 — không có JSON. Bước 3 (autofix)
  chậm là đúng vấn đề hàm `rebindRefusalReason` mới định sửa (soidown kẹt
  autofix > 432 s vì rebind 3 vòng trên da nhập sẵn — xem §5.0).
- Chạy lại sau khi hết chặn §5.0: `autogen-soidown` (GLB rigged) +
  `autogen-soidown-fbx` (FBX Anims thật).

### 4.3 Spot-check 5 trang FBX (lần 3, `probe-run3-all.log`)

File mẫu: `nhanvat2_Rigged_Anims.fbx` (2,99 MB, 50.000 tris, 21 xương, 3 clip),
trừ clip-library dùng nhầm `nhanvat3_NeckFix.glb` (xem ghi chú dưới). Tất cả
0 pageerror, 0 console error, không tràn ngang 390px.

| Trang | Kết quả (đã tự xem ảnh) |
|---|---|
| `fbx-auto-gen-ai-animation` | PASS boot + nạp file: status "Đã nạp: nhanvat2_Rigged_Anims.fbx", 1 canvas, report "Chưa sinh clip nào" (đúng — chưa bấm Sinh clip). Ảnh `spot-anim-390.png` đã xem: không tràn, không toast lỗi. |
| `fbx-viewer` | PASS: nạp file, thống kê 150.000 đỉnh / 50.000 tris / 21 xương / 3 clip / 1 skinned mesh, 1 canvas. Ảnh `spot-viewer-390.png` đã xem: trạng thái đúng, không tràn; viewport 3D nằm dưới fold ở 390px nên model không thấy trong ảnh này (không kết luận được model có hiện ở 390px — xem §5). |
| `fbx-converter` | PASS: hàng đợi "nhanvat2_Rigged_Anims.fbx · 2,99 MB · 1 mesh · 50.000 tris · 21 xương · 3 clip · đã rig — Đã đọc xong", 3 clip Attack/Run/Idle đã tick, 2 texture. Ảnh `spot-converter-loaded.png` đã xem: đầy đủ chi tiết, toast "Đã thêm 1 file FBX", không lỗi. |
| `fbx-retarget` | PASS: **model hiện rõ trong viewport** (chiến binh goblin đội mũ sừng, toàn thân, căn giữa), "Đã tải đích: … 21 xương, 3 clip", thanh tiến độ **100%** xanh "Xong trong 21 s", bảng xương (Hips 95,0,0… lệch 0,0°). Ảnh `spot-retarget-loaded.png` đã xem. |
| `fbx-clip-library` | **PASS (lần 5, file `.fbx` đúng loại):** "Đã tải: nhanvat2_Rigged_Anims.fbx — 21 xương, mapping **19/23 roles mapped (83%)**", **model hiện rõ trong viewport** (goblin toàn thân), tiến độ **100%** "Xong trong 17 s", 93/93 clip, không toast lỗi. Ghi chú mapping: Spine ambiguous (2 candidates: Spine, Spine1); Spine2/Chest/UpperChest missing. Ảnh `spot-cliplib-fbx-loaded.png` đã xem. (Lần 3 nạp nhầm `.glb` nên trống — lỗi probe, không phải lỗi trang.) |

### 4.4 Chạy lại lần 4 (code đã sửa, probe đã vá chờ canvas 60s)

- `autogen-nv3`, `autogen-soidown` (GLB rigged), `autogen-soidown-fbx` (file lỗi
  thật của user ở bước 7 — FBX Anims có Video `.fbm`), `spot-cliplib-fbx`.
- **Lần 4 (03:20 UTC) bị giết giữa chừng do runtime restart** (probe nv3 tới
  bước 4/7, 43% lúc t=2s rồi mất tiến trình, không có JSON). Đã lưu baseline
  lần 2 sang `retest-nv3-probe-RUN2.json` trước khi chạy lại.
- **Lần 4b (03:29 UTC) cũng bị giết do runtime restart lần 2 (~03:43):**
  nv3/soidown chết trang nhanh lúc 03:29 (file lúc đó còn tốt — nhiều khả năng
  do VM vừa restart, load 15–19; không kết luận là lỗi trang); soidown-fbx
  boot tốt (nạp trang trước lúc file hỏng) và chạy tới bước 3/7, 33% lúc
  t=62–78s rồi bị giết cùng restart — không có JSON; clip-library-fbx chưa chạy.
- **Lần 4b bị chặn bởi hồi quy §5.0:** file app hỏng cú pháp từ 03:34:54
  (builder 1/2 chèn `rebindRefusalReason` nhầm vị trí). Đã sửa xong 03:43:48
  (xem §5.0) — chạy lại ở lần 5.
- **Lần 5 (04:0x UTC, trên file đã sửa md5 `9586a666…`):** `autogen-nv3`,
  `autogen-soidown`, `autogen-soidown-fbx` đều **CRASH giữa pipeline do trình
  duyệt chết** (không phải lỗi trang): boot `hasCanvas:true`, 0 pageerror,
  0 console error; nv3/soidown chết lúc chụp ảnh `running`; soidown-fbx tới
  bước 3/7 (29%) lúc t=2s rồi chết lúc poll. VM lúc đó load 29–34, RAM chỉ
  còn 358 MB free — nhiều coordinator chạy song song (full suite + browser
  khác). `spot-cliplib-fbx` **PASS** (xem §4.3). Đã vá probe thêm
  `PROBE_NO_SHOT=1` (bỏ screenshot khi VM quá tải) — chạy lại ở lần 6.
- **Lần 6 (`probe-run6*.log`, `PROBE_NO_SHOT=1`, 04:11 UTC):** nv3 boot
  `hasCanvas:true` trên code đã sửa, tới **bước 4/7 (43%, Tự rig) lúc t=2s**,
  rồi bị giết bởi **runtime restart lần 3** (load lúc đó 78); soidown /
  soidown-fbx chưa tới lượt. Đây là bằng chứng tốt nhất hiện có rằng trang đã
  boot + pipeline chạy lại sau sửa — nhưng **chưa có lần chạy 7/7 hoàn chỉnh
  nào trên code đã sửa**. Cần chạy lại 1 case nv3 khi VM bớt tải (xem §5.0).
- Full suite: đang chạy lần 1 (`full-suite-run1.log`, bắt đầu 04:17 UTC).

### 4.5 Kết quả trình duyệt của builder 1 — coordinator đã kiểm lại + CHẤP NHẬN

(Nguồn: coordinator kiểm `report.txt` + tự xem 2 ảnh. Ghi vào đây theo yêu cầu
bổ sung; builder 3 chưa chạy lại độc lập 3 case này.)

| Case | Kết quả |
|---|---|
| **soidown** (`tripo_convert_soidown_Anims.fbx`) | **DONE 59 s**, GLB **8,34 MB**, mapping **23/25 (92%)**, Test Rig **45 FAIL**, poses **3/14**. Ảnh tự xem: model hiện rõ đúng khung nhưng **RẤT TỐI (không texture)** — ghi nhận, chưa sửa (xem §5). |
| **nhanvat3** (`nhanvat3_NeckFix.glb`) | **DONE 533 s**, GLB **3,54 MB**, mapping **23/23**, Test Rig **78 PASS**, poses **13/14** (chỉ Squat fail). Ảnh tự xem: chibi Valkyrie hiện đầy đủ, có texture, đúng khung. |
| **nv2mixamo** (`nhanvat2_1_mixamo_202228-28230600.fbx`, rig 41 xương + clip) | **DONE 43 s**, GLB **11,47 MB**, mapping **23/23**. Test Rig **"không đo được" — `runTestRig` trả `null`, chưa rõ nguyên nhân** (ghi vào docs theo yêu cầu; cần điều tra riêng). Lưu ý: `fitCamera` cắt mất phần đầu (ghi nhận, chưa sửa — xem §5). |

- **Xác nhận thêm của coordinator về builder 1:** test `test-fbx-retest-builder1.js`
  chạy lại **59/0 đúng** (tăng từ 53/0 lúc builder 3 kiểm — builder 1 thêm test);
  `node --check` sạch `js/fbx-auto-gen-ai-app.js` + `js/autogen-ai-fix.js`.
- **Nguyên nhân thật đã xác nhận:** `js/packs.js:6` dùng import attribute
  `with { type: 'json' }` (Chrome < 123 parse lỗi `Unexpected token 'with'`);
  trang không còn import `packs.js` (15 chỗ nhắc `packs.js` trong file chỉ là
  comment giải thích). Lỗi texture: FBX có Video node
  `"tripo_convert_soidown_Anims.fbm"` → texture image null → GLTFExporter
  throw; đã có `sanitizeTexturesForExport` (bỏ 2 khe map/normalMap hỏng).
  Tỉ lệ cm→m ×0.01 đã kiểm bằng đọc byte UnitScaleFactor = 1.0 là **ĐÚNG**.
- **CÒN THIẾU — việc của builder 3 khi máy thoáng:** `nv3mixamo`
  (`nhanvat3_1_mixamo_202203.fbx`, mesh-only) — builder 1 thử **5 lần đều bị
  restart giết**, chưa chứng minh xong. Thử chạy lại 1 lần khi máy rảnh (cùng
  pipeline với nv2mixamo đã PASS nên rủi ro thấp, nhưng chưa có bằng chứng).
  Nếu vẫn chưa chạy được, ghi rõ trong docs (xem §5).
- **Full suite của builder 1:** chạy dở, chết ở **15/102, 0 FAIL tới đó** —
  phần full suite vẫn là của builder 3 (đang chạy theo batch, xem §3).

### 4.6 Quét bù 5 trang (builder 3, lệnh của builder 2 — `probe-all.js` / `probe-slow.js`)

Builder 2 chưa quét được 5 trang do VM restart + tải cao; builder 3 quét bù từng
case một (không chạy lô lớn lúc tải cao). File kiểm theo case của builder 2
(xem `~/workspace/fbx-retest-test/builder2/probe-all.js`). Kết quả chi tiết
gộp trong `~/workspace/fbx-retest-test/builder2/scan-results.json` (probe tự
gộp, không ghi đè); bản sao + ảnh vào `~/workspace/fbx-retest-test/builder3/`
(`b2-<trang>.png`, `scan-results-after-<trang>.json`).

| Trang | Kết quả (đã tự xem ảnh) |
|---|---|
| `fbx-pose-editor` | **PASS nhập + hiển thị; export CHƯA XÁC NHẬN download.** Import `nhanvat2_1_mixamo_202228.fbx` (mesh-only) OK 36 s, 141.000 đỉnh / 47.000 tris / **0 xương** (đúng — mesh-only), 3,74 MB, toast "Đã tải", 0 console / 0 pageerror / 0 failed request, 1 canvas, không tràn ngang. Ảnh `b2-pose-editor.png` đã xem: **model goblin hiện rõ, có texture, đúng khung**; "0 xương · bấm một xương để chọn"; độ lệch 0,0°. Hạn chế do file mesh-only: không có hàng xương để bấm ("no bone row found" — đúng), trượt xoay chưa kiểm được trên xương thật (cần file rig); `rot-x fill` timeout 30 s là giới hạn probe trên file 0 xương, không kết luận lỗi trang. **Export GLB: trang báo "Đã xuất … 100%", "Xong trong 4 ph 40 s"** (280 s — chậm) nhưng probe chỉ chờ download 180 s nên ghi "NONE" — **chưa xác nhận được sự kiện download**, nhiều khả năng do cửa sổ chờ của probe quá ngắn, không phải lỗi trang. Cần chạy lại với chờ dài hơn nếu muốn khẳng định download. |
| `fbx-auto-gen-ai-animation` | _chưa chạy — tiếp theo_ |
| `fbx-clip-library` | **PASS nhập + hiển thị + mapping; chọn clip chưa xác nhận bằng case builder 2.** Import `nhanvat2_1_mixamo_202228.fbx` (mesh-only) OK 48 s, toast "Đã tải … — 0 xương", **93/93 clip** (81 procedural + 12 CMU thật — CMU chỉ hiện sau khi nạp file), mapping **0/23 (0%) — đúng** (file 0 xương), 0 console / 0 pageerror / 0 failed request, 1 canvas, không tràn ngang. Ảnh `b2-cliplib.png` đã xem: **model goblin hiện rõ, có texture, đúng khung**; tiến độ 100% "Xong trong 10 s". Hai thao tác của probe builder 2 thất bại do **sai selector của probe, không phải lỗi trang**: hàng clip là `<button class="clip-btn">` (không có `data-clip`, không phải `li`/`tr`) nên probe báo "no clip row found"; `fill` ô `#lib-search` timeout 30 s (chưa kết luận được — có thể do tải máy). Kiểm riêng bằng selector đúng (`clip-select-check.mjs`, đang chạy): xem dòng dưới. Lưu ý: `sampleCanvas` đọc 1 màu là giả — canvas WebGL không `preserveDrawingBuffer` nên `drawImage` trả về trống; ảnh chụp màn hình mới là bằng chứng đúng. |
| `fbx-animation-mixer` | _chưa chạy_ |
| `fbx-pose-library` | _chưa chạy_ |

## 5. Giới hạn còn lại / lỗi mới phát hiện (không tự sửa — báo coordinator)

0. **HỒI QUY NGHIÊM TRỌNG — `js/fbx-auto-gen-ai-app.js` hiện LỖI CÚ PHÁP, trang
   `fbx-auto-gen-ai.html` chết hoàn toàn.** Phát hiện 2026-12-01 ~03:35 UTC khi
   kiểm lại (builder 1/2 vẫn đang sửa file này song song):
   - `export function rebindRefusalReason(...)` (dòng 1062, hàm mới — từ chối
     rebind skin trên da nhập sẵn; lý do: bind lại bằng 2 xương gần nhất làm
     xấu da thật + tốn ~10,6 s / 150k verts mỗi vòng; trước đây soidown kẹt ở
     bước autofix > 432 s vì engine gọi rebind 3 vòng trên da nhập sẵn) được
     chèn **bên trong** khối `if (typeof document !== 'undefined') {` (dòng
     751) — đo độ sâu ngoặc: tại dòng 1062 depth = 2. `export` chỉ hợp lệ ở
     top-level của module → **SyntaxError**.
   - Bằng chứng: `node --check` exit 1 (`SyntaxError: Unexpected token
     'export'`, dòng 1062); debug-boot trên trình duyệt thật: `PAGEERROR:
     Unexpected token 'export'`, `hasCanvas:false`; test builder 3 không load
     được module (import throw cùng lỗi). File lúc phát hiện: 94.869 B,
     mtime 03:35:15 UTC, md5 `314a7dfa22f58aae0f5d9faf3fd64c83` (ổn định từ
     03:36:40, kiểm lại 03:43 vẫn vậy — builder chưa sửa).
   - Đây là hồi quy **sau** phiên bản đã kiểm 02:47 UTC (93.094 B,
     md5 `4bb23e0c…`, test 50/0, probe lần 2 7/7, debug-boot canvas OK).
     **Builder 3 KHÔNG sửa (đúng luật) — chỉ ghi lại + báo coordinator.**
     Cách sửa đúng (gợi ý cho builder sửa): chuyển `rebindRefusalReason` ra
     khỏi khối `if (typeof document…)` — lên vùng pure top-level (dòng
     ~82–750, cùng các export khác), hoặc bỏ `export` nếu chỉ dùng nội bộ.
   - **ĐÃ ĐƯỢC SỬA (03:43:48 UTC):** builder 1/2 chuyển `export function
     rebindRefusalReason` lên **dòng 463** (vùng pure top-level) — file 95.194 B,
     md5 `9586a666…`, `node --check` sạch, test builder 3 chạy lại **50 PASS /
     0 FAIL** trên file đã sửa (03:54 UTC). Probe trình duyệt chạy lại ở lần 5
     (§4.4). Lỗi này giữ lại đây làm bằng chứng hồi quy đã bắt được.
   - Hệ quả: phải chạy lại toàn bộ kiểm chứng autogen + full suite SAU KHI
     file được sửa và `node --check` sạch. Lần chạy 4/4b đều bị giết giữa
     chừng (2 lần runtime restart; case soidown-fbx nạp trang TRƯỚC lúc file
     hỏng nên vẫn chạy tới bước 3/7, 33% lúc t=62–78s — autofix chậm, đúng
     vấn đề hàm mới định sửa).

1. **`js/packs.js` vẫn dùng `with { type: 'json' }`** — các trang KHÁC vẫn import
   `packs.js` (animation, clip-library, …) nên vẫn lỗi `Unexpected token 'with'`
   trên trình duyệt cũ. Builder 1 ghi rõ quyết định đổi `with` → `assert` toàn
   repo thuộc về coordinator (comment dòng 329–330 trong app file). Đây là lỗi
   còn mở ngoài trang auto-gen-ai.
2. **Soidown: form detection + mapping thú trên trang** — test Node chứng minh
   được đường topology (17/23) nhưng việc trang auto-gen-ai có nhận dạng
   `quadruped` và map 4 chân đúng hay không chỉ xác nhận được bằng probe §4.2
   (đang chạy). Nếu trang vẫn map soidown bằng bảng người thì đây là việc còn
   lại của builder 1/2.
3. **`detectForm` phân loại sai rig sinh `standard64` thành `snake`** (test C7):
   tên `Spine01/Spine02` khớp luật rắn, còn chân tên `Thigh_L/UpperArm_L` không
   khớp luật chân (`[LR]?$` không bắt `_L`). Chỉ ảnh hưởng khi gọi `detectForm`
   trên xương do `generateRig` sinh ra (pipeline nv3 hiện không đi qua đó ở bước
   autofix vì lúc đó chưa có xương) — ghi nhận, chưa sửa (ngoài phạm vi vòng này,
   cần coordinator quyết định có sửa luật `hasLegs` nhận `_L/_R` hay không).
4. **Soidown map bằng bảng NGƯỜI (`autoMapByTopology`) sai đầu:** gán
   `head=bone_7` (thực ra là tai, cao nhất Y=0,674 m) và `neck=bone_4`; chân
   trước (treo từ `bone_2`, không phải từ gốc) không được map. Đây là giới hạn
   của mapper người, KHÔNG phải của đường soidown — mapper thú mới
   (`mapQuadrupedByTopology`) cho `head=bone_5` đúng và đủ 4 chân (23/25).
   Trang phải dùng đường thú cho soidown (đã nối qua `computeMappingForBones`,
   xem §2 lỗi 3); nếu trang nào còn gọi mapper người cho thú thì đó là lỗi
   còn lại cần sửa.
5. **Probe lần 1 dừng ở nút tải GLB** (`page.click` timeout): chưa rõ nút bị
   disabled hay trang bận lúc xuất; probe lần 2 đã đổi sang bấm bằng `evaluate`
   + bắt lỗi để vẫn ghi JSON. Nếu lần 2 vẫn không tải được GLB thì đây là lỗi
   thật cần ghi riêng (không phải lỗi probe).
6. **VM quá tải làm probe chậm:** load average ~16 lúc chạy (nhiều coordinator
   song song); screenshot headless-shell timeout 15s khi pipeline đang chạy nặng
   (autofix/rig trên 50k verts); poll mỗi vòng ~30s thay vì 2s. Kết quả DOM
   (report/status/bar) vẫn đọc được; ảnh `running`/`done` có thể thiếu nếu
   screenshot timeout — đã ghi rõ trong log từng lần chạy.
7. **Chưa kiểm trên điện thoại thật.** Mọi kiểm chứng ở đây là headless Chromium
   trên VM (như mọi vòng trước).
8. **Viewer ở 390px: model chưa xác nhận bằng mắt.** Ảnh `spot-viewer-390.png`
   chỉ thấy panel trên (viewport 3D nằm dưới fold ở layout mobile); DOM xác nhận
   1 canvas + file đã tải + thống kê đúng, nhưng không có ảnh nào thấy model ở
   390px. Cần ảnh cuộn tới viewport nếu muốn khẳng định.
9. **nv3mixamo CHƯA chứng minh xong** (`nhanvat3_1_mixamo_202203.fbx`,
   mesh-only): builder 1 thử 5 lần đều bị restart giết; builder 3 thử lại
   1 lần khi máy thoáng (cùng pipeline nv2mixamo đã PASS nên rủi ro thấp).
   Chưa có bằng chứng DONE — xem §4.5.
10. **nv2mixamo: Test Rig "không đo được"** (`runTestRig` trả `null`) — chưa rõ
    nguyên nhân, cần điều tra riêng (không phải fail, mà là không đo được).
11. **Soidown viewport RẤT TỐI (không texture)** trên ảnh coordinator đã xem
    (model hiện rõ đúng khung nhưng tối) — ghi nhận, chưa sửa.
12. **nv2mixamo `fitCamera` cắt mất phần đầu** trên ảnh coordinator đã xem —
    ghi nhận, chưa sửa.

## 6. Chạy lại

```bash
# Test mới (builder 3) — 50 PASS / 0 FAIL trên phiên bản app 02:47 UTC
# (md5 4bb23e0c…); phiên bản hiện tại (03:36 UTC) hỏng cú pháp nên test không
# load được — chạy lại sau khi builder 1/2 sửa xong (§5.0)
node ~/workspace/Demo-Game3D/test/test-fbx-retest-builder3.js
# Toàn bộ suite (baseline giao 8.341/3, 105 suite — báo tổng mới sau khi chạy)
~/workspace/animation-redesign-test/run-full-suite.sh
# Probe trình duyệt (từng case; xem probe-retest.mjs)
cd ~/workspace/fbx-retest-test/builder3
node probe-retest.mjs autogen-nv3        # nv3, trang auto-gen-ai
node probe-retest.mjs autogen-soidown    # soidown, trang auto-gen-ai
node probe-retest.mjs spot5              # 5 trang spot-check
```

## 7. Bằng chứng (builder 3)

- Test: `~/workspace/Demo-Game3D/test/test-fbx-retest-builder3.js`
  (+ `test/test-fbx-retest-builder3.json` — số đo `measured`).
- Probe + ảnh + JSON: `~/workspace/fbx-retest-test/builder3/`
  (`probe-retest.mjs`, `probe-nv3-run2.log`, `retest-nv3-*.png`,
  `retest-nv3-probe.json`, `retest-soidown-*`, `spot-*-probe.json`,
  `soidown-bones.json` — vị trí thế giới 26 xương soidown thật trích từ GLB,
  `extract-soidown.mjs`, `measure-retest.mjs`, `check-exporter*.mjs`).
- File thật dùng để kiểm (chỉ đọc, không copy vào repo):
  `~/workspace/nhanvat23/nhanvat3_NeckFix.glb`,
  `~/workspace/UniRig/results/soidown_run/tripo_convert_soidown_rigged.glb`,
  `~/workspace/nhanvat23/nhanvat2_Rigged_Anims.fbx`.
