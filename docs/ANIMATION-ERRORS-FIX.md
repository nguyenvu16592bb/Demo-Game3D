# Sửa lỗi trang tools/animation.html — ghi chú kiểm thử + sửa

Ngày: 2026-11-30. Repo: `nguyenvu16592bb/Demo-Game3D` (local clone). Phương pháp:
trình duyệt thật (headless Chromium + local server, three CDN chặn về three
local) trên file thật của user + test Node (`test/test-*.js`). Chưa đẩy GitHub.

File kiểm thử:
- `~/workspace/user/files/nhanvat3_1.glb` (2.488.276 B, mesh-only, H=1,00 m,
  38.170 verts / 50.000 tris) — file trong 2 ảnh user gửi.
- `~/workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx` (4.727.888 B,
  FBX 7700, rig Mixamo 41 khớp, 141.000 verts, H=1,80 m).
- Đối chứng `~/workspace/nhanvat23/nhanvat2_NeckFix.glb` (2.519.632 B, mesh-only,
  Auto Rig 91/100, master 7/7).

## 1. Lỗi chính A/B trong 2 ảnh user gửi — ĐÃ SỬA + VERIFY

### Tái hiện (trình duyệt thật, nv3_1)
- Lỗi A: Auto Rig báo đúng từng chữ: "Kiểm tra cổ/đầu: Không chứng minh
  được hình học thêm vào nằm ẩn trong mesh: 13/1024 đỉnh không đạt kiểm tra
  ẩn (gap-sectors:5) — không tự sửa để khỏi làm hỏng nhân vật." Thanh tiến
  độ kẹt 9%, `reason='neck-autofix-refused'`.
- Lỗi B: Auto Gen master dừng ở bước 1 "Auto Gen dừng ở bước Auto Rig
  (xương + da): neck-autofix-refused", bước 2–7 không chạy; bấm "Làm lại
  bước lỗi" lỗi y hệt.

### Nguyên nhân gốc (đo thật, không đoán)
Trang neck-check trên SAMPLE ~4.000 verts (`state.character.positions`) thay
vì full positions: trên nv3_1 sample cho 13/1024 lỗi ẩn (gap-sectors:5)
trong khi FULL chỉ 4/1024 (gap-sectors:4). 13 đỉnh lỗi đều ở y≈0,96–0,965 m
(đỉnh ellipsoid của hình sửa), trên đỉnh đầu thật (cao nhất 0,947 m).
Hình học fix tự nó vẫn tốt (merged neck 318/268/319, head 440/346/419).
Chuỗi từ chối: `computeNeckAutofix` → `runAutoRigPipeline`/`runBindOnly`
(`js/auto-rig.js`) trả `reason='neck-autofix-refused'` → master dừng bước 1;
`ensureRigForAutogen` (`js/app.js`) cũng throw.

### Cách sửa
- `js/import.js`: thu thêm `positionsFull` (full world positions); mọi đường
  neck-check/fix dùng full positions.
- `js/neck-autofix.js`: thêm helper thuần `canRigWithoutNeckFix(res)` — true
  cho `not-hidden`/`counts-too-low`, false cho `not-upright`/already-*/ok/null.
- `js/auto-rig.js` (`runBindOnly` + `runAutoRigPipeline`) và `js/app.js`
  (`ensureRigForAutogen`, `onGenerateRig`): khi fix bị từ chối nhưng fallback
  được thì ghi bước `warn` ⚠ (icon ⚠ + thanh tiến độ chạy tiếp) và rig tiếp
  bằng khớp cổ tỉ lệ chiều cao, Test Rig đo thật sau đó; chỉ `not-upright`
  (quadruped ngang) vẫn từ chối cứng. Nút neck-autofix riêng vẫn từ chối
  (đúng việc của nó) nhưng giờ báo số thật 4/1024. `onGenerateRig` không còn
  stash rig lén sau khi báo lỗi: fallback thì giữ rig + cảnh báo, từ chối
  cứng thì xóa stash.
- `js/i18n.js`: thêm key `neckFallbackSuffix` (VI+EN) cho toast fallback.
- Test mới section H trong `test/test-neck-autofix.js` (9 check: nv3_1 full
  4/1024 vs sampled 13/1024, merged counts, helper true/false đủ 7 trường hợp).

### Verify lõi
`test-neck-autofix.js` 25/0 lúc đó; `node --check` sạch; full suite 4.487/0,
51 suite. Sau sửa, trên nv3_1: Auto Rig `ok:true`, 64 xương, Test Rig
78/100, mapping 23/23; nút neck-autofix riêng báo số thật 4/1024.
Bằng chứng: `~/workspace/animation-errors-test/secondary/report-after.json`
(run `nv3`), ảnh `secondary/after-*.png`.

## 2. Lỗi phụ (7 lỗi từ báo cáo tái hiện) — ĐÃ SỬA + VERIFY BROWSER

| # | Lỗi | Trước → Sau (browser thật, file nv3_1) |
|---|---|---|
| 1 | ags-weights TypeError `Cannot read properties of null (reading 'map')` | → Toast thật "Sửa trọng số dừng: không cải thiện thêm sau 1 vòng (p95 1.38×)"; vùng xấu nhất head p95 2.89×, gán lại 32.571 đỉnh, xuyên chuỗi 11.197 → 617, Test Rig 78 → 77/100, 1/3 vòng. Chạy hết, không cải thiện nhân vật này (trung thực: lỗi sửa là crash). |
| 2 | Locomotion crash `Cannot set properties of undefined (setting 'hips')` sau khi clip ĐẠT | → Toast "Locomotion xong: clip Walk 1.4 m/s… trượt chân tối đa 0.000 m", report ĐẠT (slide 0.0000 m), clip `hasTargetBones: true`. |
| 3 | AccuRIG Finalize báo thành công giả khi chưa có rig | → Toast "Chưa Finalize được — chưa có rig. Hãy tạo rig ở Bước 2 (Tạo rig body) trước.", `finalized: false`, `rigStatus: NOT_USABLE`. |
| 4 | "Nhập GLB hoạt ảnh đã retarget" chỉ là stub toast tên file | → Đọc thật: mocap 1 → 6 clip, toast "Đã nhập 5 clip mocap từ nv2_Retarget_AttackMelee.glb." |
| 5 | "Nhập nhân vật mục tiêu" trùng Import (thay luôn nhân vật chính) | → Slot target riêng: main giữ `nhanvat3_1.glb`, target = `nhanvat2_1.glb` (0 khớp, mapping 0% — đúng vì file mesh-only), toast "Đã nhập nhân vật mục tiêu… Nhân vật chính không đổi." |
| 6 | Retarget trên nv3_1 đã Bind FAIL validation dù Test Rig 77 | → `Primary_Melee_A_Slow` FAIL → REVIEW (nhờ Auto Rig fallback chạy hết → mapping 23/23). |
| 7 | FBX master kẹt Apply (best clip FAIL, Test Rig 68 < 70) | Xem mục 3 (S2). |

3 lỗi mới phát hiện lúc chạy after, đã sửa luôn: crash `renderMocapLibrary`
dòng 379 đọc `c.mappedRoles.length` trên clip locomotion/cleanup không có
trường này (đã guard `mappedRoles`/`unmappedRoles`/`warnings`/`sourceFile`/
`sourceJointCount` + `onAgsLocomotion` khởi tạo đủ trường); 1 `ReferenceError:
joints is not defined` do agent con gây ra (`clip.sourceJointCount =
joints.length` → sửa thành `(currentRigJoints() || []).length`, chạy lại
xanh); cosmetic report weights in `[object Object]` (dùng `.count` → hiện
"11.197 → 617").

File đã đổi (lỗi chính + phụ): `js/app.js`, `js/autogen-weights.js`,
`js/accurig-wizard.js`, `js/autogen-mapping.js`, `js/autogen-master.js`,
`js/import.js`, `js/neck-autofix.js`, `js/auto-rig.js`, `js/i18n.js`,
`test/test-animation-errors.js` (mới), `test/test-autogen-suite.js`,
`test/test-neck-autofix.js` (section H).

## 3. S2 — FBX master kẹt ở Apply (lỗi 7)

File: `nhanvat2_1_mixamo_202228-28230600.fbx` (41 khớp Mixamo, 1,80 m).
Trình tự trước sửa: rig ✓ 41 xương → Test Rig 68/100 12/14 → autogen
68→68 → mapping 87% → 91% (20→21/23) → retarget `basic_idle` FAIL →
apply ✗ "1 error(s) — stopped, did NOT auto-tick confirmation".

### Nguyên nhân (đo thật, giả thuyết retry được xác nhận)

1. **Mapping-fix đã là 20→22/23 từ vòng trước** (không cần sửa thêm):
   spine→`mixamorigSpine1` p95 1,05×, chest→`mixamorigSpine2` p95
   1,04×, chỉ còn `upperChest` (Medium).
2. **Retry dùng verdict retarget cũ (stale).** `onAgsRetry` →
   `retryFrom('apply')` chỉ chạy lại apply, mà apply đọc
   `state.stepDetail.retarget` — verdict BLOCKED từ trước khi user bấm
   "Vẫn chấp nhận bộ xương". Trước sửa: accept + "Làm lại bước lỗi" →
   báo cáo y hệt, vẫn dừng ở Apply, `basic_idle — BLOCKED`, không xuất.
3. **Lý do dừng ở Apply không nêu nguyên nhân.** Báo cáo chỉ có
   "1 error(s) — stopped, did NOT auto-tick confirmation" — lý do BLOCKED
   (Test Rig 68/100, skeleton chưa accept) không xuất hiện đâu trong báo
   cáo, chỉ hàng retarget ghi mỗi chữ BLOCKED.

### Cách sửa (chỉ `js/autogen-master.js` + test)

- `retryFrom(step)`: retry từ `'apply'` chạy lại `'retarget'` trước
  (verdict mới theo `rigAccepted`/mapping hiện tại), rồi apply + export.
  Các bước khác retry không đổi.
- `runStep('apply')`: lỗi dừng kèm lý do cụ thể từ
  `autoApplyDecision.errors`, ví dụ:
  `1 error(s) — stopped, did NOT auto-tick confirmation — basic_idle:
  BLOCKED — Test Rig 68/100 < 70 — skeleton not accepted yet.`
- `js/app.js` **không sửa** (`onAgsRetry` đã truyền đúng failed step).
- Test hồi quy `test/test-autogen-suite.js` +8 check (mapping FBX
  20→22/23 bằng dữ liệu giả lập đúng hình Mixamo; master BLOCKED-dừng-
  ở-apply + lý do thật; `retryFrom('apply')` sau accept chạy lại
  retarget 2× rồi apply + export, verdict REVIEW mới). Tổng suite này
  **93/0** (trước 85/0); `test-animation-errors.js` giữ **26/0** lúc đó.

### Verify (trình duyệt thật, 1280 px, 0 page/console error)

| | Trước | Sau |
|---|---|---|
| Master, chưa accept | Dừng ở Apply, lý do không nêu nguyên nhân | Dừng ở Apply, lý do đầy đủ như trên |
| Accept + retry | Báo cáo BLOCKED y hệt, không xuất | **7/7**: retarget `basic_idle — REVIEW` → apply ✓ → export GLB **11.995.272 B** (43 nodes, 1 mesh, 1 skin, 1 animation `basic_idle`) |

Artefact: `~/workspace/animation-errors-test/s2-s3-s5-s6/` (report.md,
report-before.json, report-after.json, driver-s2.mjs, ảnh after-s2-*).

## 4. S3 — Đối chứng NeckFix

File tốt `nhanvat2_NeckFix.glb`: Auto Rig **91/100 14/14**, mapping
**23/23**, master **7/7**, GLB **3.289.424 B** — byte-identical với
before-run (68 nodes, 2 meshes, 2 skins, 1 anim `basic_idle`). Các sửa
S2 không phá chức năng tốt.

## 5. S5/S6 — Import-target sạch; retarget REVIEW → apply → accepted

### S5 — "Nhập nhân vật mục tiêu" là slot riêng, không trùng Import

- Main giữ `nhanvat3_1.glb`; target `nhanvat2_1.glb` (0 khớp, mapping
  0%); toast "Đã nhập nhân vật mục tiêu: nhanvat2_1.glb (0 khớp,
  mapping 0%). Nhân vật chính không đổi."; status "Mục tiêu:
  nhanvat2_1.glb · 0 khớp · mapping 0% — Generate Retarget dùng mapping
  này (phát/xuất vẫn trên nhân vật chính)."
- Bằng chứng retarget dùng mapping của TARGET: main đã Auto Rig 78/100
  + mapping 23/23 nhưng Generate Retarget vẫn **FAIL `Mapping coverage
  0% < 80%`** (0% của target, không phải 23/23 của main).
- **Mở (UX wart, chưa sửa — cần quyết định sản phẩm):** target chưa có
  rig (mapping 0%) làm Generate Retarget FAIL dù nhân vật chính đã
  23/23. Có fallback về mapping của main khi target chưa có mapping
  không? Chưa quyết.

### S6 — REVIEW → apply → accepted

`Primary_Melee_A_Slow` **REVIEW** (attack note) → dialog review mở →
xác nhận → applied + accepted, nút Tải GLB bật → xuất GLB **3.288.540 B**
(68 nodes, 2 skins, 1 anim `Primary_Melee_A_Slow`), toast "Đã xuất GLB
với 1 clip. Loại trừ: không có." 0 page/console error.

## 6. SNECK — đo lại neck counts bằng code mới (bán kính 0,05×H)

Đo lại bằng `~/workspace/animation-errors-test/analyze-neck.mjs` (Node, dùng
đúng module `js/rig.js` + `js/neck-autofix.js` của repo) sau khi builder
Blender Addons đổi bán kính kiểm cổ từ 0,05 m cố định sang 0,05×H:

| file | H | neck counts | head counts | autofix |
|---|---|---|---|---|
| nhanvat3_1.glb (sampled 4.242) | 1,00 m | 0,0,0 | 13,3,15 | refused not-hidden 13/1024 gap-sectors:5 (như cũ) |
| nhanvat2_1.glb (sampled 4.180) | 1,00 m | 0,0,0 | 8,0,21 | ok |
| nhanvat2_NeckFix.glb (sampled 4.417) | 1,00 m | 26,34,19 | 3,0,11 | already-usable |

Ở H=1,00 m bán kính mới đúng bằng 0,05 nên mọi số giữ nguyên như báo cáo
tái hiện — không có hồi quy. Ở H=1,8 m (FBX user), bán kính mới là 0,09 m:
xem test hồi quy mục 7.

## 7. Khôi phục test hồi quy bán kính cổ H=1,8 (test-neck-autofix.js §J)

Một báo cáo trước nói "9 test hồi quy cổ H=1,8 trong test-neck-autofix
(16→25)". Kiểm tra file trên đĩa: KHÔNG có test 1.8 nào — 25 check là
sections A–H (H = công việc fallback nv3_1, 9 check). Nhóm test bán kính
đã mất (có thể bị ghi đè khi 2 builder sửa cùng file). Đã khôi phục dạng
section J (6 check, synthetic positions, không cần file):

- Bán kính co giãn theo H: vòng 60 đỉnh r=0,08 quanh điểm cổ 0.80H đếm
  được 60 ở H=1,8 (bán kính 0,09) và 0 ở H=1,0 (bán kính 0,05).
- Bất biến hình sửa: tường trụ cổ max radius 0.045H = 0,081 < bán kính
  kiểm 0.05H = 0,09 ở H=1,8.
- Vỏ rỗng tổng hợp H=1,8 (tường trụ r=0.15H, không đỉnh gần trục): neck
  check 0 trước sửa; autofix status `ok`, minCount=268 (≥ 50); mesh sau
  gộp pass neck check, neck counts 318,268,319 — đúng trường hợp hồi quy
  (bán kính cố định cũ từ chối với minCount 38).
- Đồng thời sửa comment cũ trong `js/neck-autofix.js` ("within 0.05" →
  "within 0.05*H"; `CHECK_RADIUS` ghi rõ là tỉ lệ của H).
- Cài lại three r160 ở `/tmp/neckfix-test` (npm install, 9 s) để bật lại
  section I export round-trip vốn bị SKIP do thiếu module: 3 check pass
  (node NeckAutofix có mặt, 1.048 verts sống sót, file xuất ra pass neck
  check). Tổng `test-neck-autofix.js`: **34/0**.

## 8. Idle biến dạng (clip procedural basic_idle)

User báo 2026-11-30 ~15:23 "Nhân vật idle lỗi biến dạng" (cả 2 chỗ;
phía CMU UniRig do chat khác xử lý, không thuộc việc này).

### Kết luận (đo thật, trình duyệt thật)

- **Idle phát từ tư thế nghỉ thì KHÔNG méo** (trước và sau đều vậy):
  track đúng giá trị (spine x ±2,5°, tay z ±3°, hips y ±5 mm), mesh
  lệch tối đa ~31 mm ở đỉnh track, 0 mm khi track = 0 và sau Stop.
- **Lỗi thật là ĐỔI CLIP KHÔNG BẤM STOP:** `Viewer.play()` chụp
  `baseRot`/`baseY` từ tư thế ĐANG PHÁT của clip trước. Đang Attack giữa
  chừng (tay phải 65°, thân xoắn 23°) mà bấm ▶ Idle → Idle "kế thừa"
  tư thế Attack làm gốc, cả vòng Idle 2 s đứng tay giơ 70° + thân xoắn
  25°, mesh lệch 476 mm so với nghỉ.

### Số đo trước → sau (nv3_1, scenario B: Attack giữa chừng → ▶ Idle, không Stop)

| chỉ số | TRƯỚC sửa | SAU sửa |
|---|---|---|
| Idle: tay phải (armR) | [70, 0, −3]° — tay giơ cao | [0, 0, −3]° — chỉ còn track idle |
| Idle: thân (spine) | [2,5, 25, 0]° — xoắn 25° | [2,5, 0, 0]° |
| Mesh lệch tối đa vs nghỉ | 475,7 mm | 30,9 mm (= đúng đỉnh track idle) |
| Idle sạch từ nghỉ / sau Stop | mesh 30,9 mm / 0 mm | giống hệt |

### Cách sửa

- `js/viewer.js` `play()`: thêm **một dòng `this.resetPose()` trước khi
  snapshot base** — mọi preview bắt đầu từ tư thế nghỉ thật (`stop()` vốn
  đã reset; `play()` phải reset nữa). Áp cho mọi caller của
  `viewer.play()` (previewClip, btn-play/replay, blender-addons…).
- `js/packs.js` **không cần sửa**: track idle đã đúng, cả 81 clip seam 0.
- **timeLabel không bị đứng**: đo 12 mẫu trước + 4 mẫu sau, cả 3 file —
  label bám `viewer.playing.time` đúng từng tick 100 ms. Cảm giác "đứng
  yên" lần trước là do headless SwiftShader render chậm (clip chạy
  ~0,44–0,53× thời gian thật dưới tải VM, `dt` clamp 0,1 s/frame).
- Test mới `test/test-idle.js`: **16/0**; `test/test-packs-12.js` giữ
  xanh **71/0**. Đối chứng sau sửa: nv3_1 và nv2_NeckFix đều sạch;
  nv2_1 idle đơ cứng 0,0 mm — xem mục dưới.
- Artefact: `~/workspace/animation-errors-test/idle/` (report.md,
  report-before.json, report-after-lean.json, ảnh before/after).

### Chưa sửa (ngoài phạm vi, cần làm tiếp)

- **nv2_1: mapping rỗng sau Bind → idle không phát được.** Import
  `autoMap([])` (file mesh-only 0 xương); gen-rig rơi nhánh NOT_USABLE
  (return sớm, không `autoMap` lại); Bind thành công 64 xương nhưng
  `onBindMesh` (js/app.js ~3198) **không refresh mapping** nên
  `boneMapForPlayback()` toàn null → `viewer.play()` chạy với boneMap
  rỗng, mesh 0,0 mm mọi mốc (đơ cứng, không phải méo). Đề xuất: sau Bind
  thành công, `state.mapping = autoMap(boundBoneNames)` (đúng cách nhánh
  RIGGED_NEEDS_MAPPING đã làm, cf. `js/auto-rig.js:1177`).
- **390 px:** 5 nút toolbar (tb-grid/tb-axes/tb-skeleton/tb-display/
  tb-fullscreen) tràn phải khỏi 390 px (right tới 784, bị cắt) — tồn tại
  từ trước, sửa thuộc HTML/CSS, xem verify cuối §9.

## 9. Verify cuối

### Full suite (`~/workspace/animation-redesign-test/run-full-suite.sh`)

- **Lần 1** (sau khi gộp mọi sửa S2/S3/S5/S6/SNECK/Idle/Biến dạng/Bindmap):
  **4.629 PASS / 1 FAIL, 55 suites** — FAIL duy nhất `test/test-i18n.js`
  (47/1): 3 chuỗi VI hard-code trong `js/app.js` do vòng sửa lỗi phụ
  trước để lại — dòng trạng thái mục tiêu (dòng 1895), toast "Đã nhập
  nhân vật mục tiêu" (dòng 1897), toast Finalize (dòng 3459). Không liên
  quan tới logic rig/animation; các suite chạm `auto-rig.js`/`app.js`/
  `viewer.js` đều 0 fail (test-autogen-suite 93/0, test-animation-errors
  31/0, test-neck-autofix 34/0, test-idle 16/0).
- **Sửa i18n:** 3 key mới vào `js/i18n.js` (cả VI lẫn EN, dict 1.157 →
  1.160 keys): `targetStatusLine`, `targetImportedToast`,
  `finalizeNoRig`; `js/app.js` dùng `t(lang(), key, {name, joints,
  pct})`. `test-i18n.js` sau sửa: **48/0**.
- **Lần 2** (chạy lại toàn cây sau sửa i18n, log
  `~/workspace/animation-errors-test/full-suite-final2.log`):
  **4.636 PASS / 0 FAIL, 55 suites** — xanh hoàn toàn. (Script runner
  trả exit=1 khi KHÔNG có suite lỗi — dòng cuối `[ -n
  "$failed_suites" ]` fail khi chuỗi rỗng; đó là quirk của runner, không
  phải lỗi. Lần 1 có 1 FAIL nên exit=0.) So với lần 1: +1 (i18n 47→48)
  và +6 ở `test-autogen-progress.js` (42→48 — builder loading-progress
  song song thêm 6 check trong lúc chạy, không thuộc vòng này).

### Browser 4 cỡ — code local, không import nhân vật (`driver-layout.mjs`, lần đo `layout-local2`)

| cỡ | page overflow | nút bấm được (on-screen) | chồng nút | toolbar |
|---|---|---|---|---|
| 390 px | scrollW 390 = innerW | 16 | **0** | tb-reset/tb-fit hiện; 5 nút còn lại nằm ngoài mép phải nhưng strip toolbar cuộn ngang được (đã chứng minh ở `layout-local1`: scroll xong tb-axes/skeleton/display/fullscreen hiện) — **không phải lỗi** |
| 768 px | scrollW 768 = innerW | 26 | **0** | tb-fullscreen cắt lúc đầu, cuộn strip là tới |
| 1280 px | scrollW 1280 = innerW | 30 | **0** | đủ 7 nút tb hiện |
| 1919 px | scrollW 1919 = innerW | 36 | **0** | đủ 7 nút tb hiện |

0 pageError, 0 consoleError ở cả 4 cỡ. Số nút khác nhau theo cỡ là
do thiết kế (10 control chỉ hiện trên desktop).

**Lưu ý — 3 "chồng" ở lần đo đầu là dương tính giả:** `layout-local1`
báo 3 chồng ở 768 px (btn-play/btn-stop/btn-replay × tab bar Xem/Menu).
Đo lại đúng cách — chỉ tính nút có tâm nằm trong viewport VÀ
`elementFromPoint` tại tâm trúng chính nút đó — thì 3 nút player nằm
**dưới fold**, bị panel cuộn cắt (không vẽ, không bấm được ở scroll 0),
chỉ trùng rect với tab bar chứ không đè lên nhau. Đo lại
(`layout-local2`): **0 chồng ở cả 4 cỡ. Không sửa CSS.**

### Auto Gen master verify cuối — nv3_1, code local, 1280 px (`driver-final.mjs`, `final-nv3`)

- Import: NOT_USABLE, mapping 0/23 (đúng — mesh-only).
- Master **7/7**: "Auto Gen xong: rig standard64 (78/100, 14/14 tư thế),
  clip basic_idle Ready, đã xuất GLB (3.193.724)". Từng bước: 1. Auto
  Rig ✓ 64 xương · 2. Test Rig ✓ 78/100, 14/14 · 3. Auto Gen sửa rig —
  score đã ≥ 70 · 4. Tự sửa mapping ✓ đã đủ · 5. Retarget ✓ basic_idle
  Ready · 6. Tự Apply ✓ · 7. Xuất GLB ✓ 3.193.724 B.
- Sau master: mapping 23/23, coverage 1; retarget basic_idle Ready;
  applied + accepted [basic_idle]; nút Export bật. Số đo khớp y hệt
  vòng S2/S3 trước các sửa Bindmap → **không regression**.
- Idle sau master: armR [0,6, 0, −0,8]°, spine [0,6, 0, 0]°, Head y
  0,901 m — đứng thẳng tự nhiên (ảnh
  `final-nv3-play-basic_idle.png`). 0 pageError, 0 consoleError.
  Master chạy ~121 s (chờ report).

### Các vòng đã verify (tham chiếu)

- S2 (FBX master 7/7) §3 · S3 (NeckFix đối chứng 91/100) §4 · S5/S6
  (import-target + REVIEW → apply) §5 · SNECK (đo lại neck, H=1,8
  regression 34/0) §6–§7 · Idle (test-idle 16/0) §8 · Biến dạng
  (switch-chain live vs local) §10 · Bindmap (mapping refresh + fresh
  re-check, test-animation-errors 31/0) §11.

## 10. Biến dạng animation.html (ảnh user 2026-11-30 ~16:12)

User gửi ảnh chụp trang live (code cũ f3bcc646, chưa đẩy): nhân vật bị
biến dạng nặng — toàn thân nén dẹp theo chiều dọc, đầu/tay/chân gập
chồng lên nhau. File trong ảnh: `nhanvat3_NeckFix-animated.glb`
(64 joints, 2 skinned mesh, rig sẵn + có animation), phía dưới hiện gói
"Basic States 12 Animation Pack — procedural".

### File dùng để tái hiện

File chính xác đó **KHÔNG có trên máy** (đã tìm toàn workspace; parent
sẽ nhờ user gửi lại). File gần nhất dùng để tái hiện:
`~/workspace/animation-errors-test/s2-s3-s5-s6/before-nhanvat2_NeckFix-animated.glb`
(3.289.424 B, 68 nodes, 2 meshes, 2 skins 64 joints mỗi cái, 1 animation
`basic_idle` 3 channels — đã parse: giá trị baked NHỎ và ĐÚNG, tối đa
~2,5°/3°, file tự nó KHÔNG biến dạng; tên xương Standard 64; scale
không lệch). Kết luận dưới đây là về cơ chế tái hiện được trên file này;
file nv3 exact có thể cộng thêm yếu tố riêng, cần kiểm lại khi có file.

### Tái hiện — 2 vòng (trình duyệt thật, 1280 px, 0 page/console error)

**Vòng 1 — code live (replica byte-exact f3bcc646, bấm Stop giữa các clip):**
KHÔNG biến dạng. Rest sau import tự nhiên (Head y 0,900 m, Pelvis
0,516 m, mọi khớp [0,0,0]); cả 12 clip Basic States đều nhỏ và hợp lý
(idle spine 1,2°/tay ±1,5°; walk tay ±9,2°/đùi ±11,8°; run tay
−16,2°/+24,9°/đùi ±24,3°; combo tay −21°/+29,4°); Stop xong về nghỉ
[0,0,0] sạch. → **Không phải lỗi import, không phải track sai, không
phải viewer chỉ bind 1/2 skinned mesh, không phải scale/bind-pose.**

**Vòng 2 — code live, đổi clip KHÔNG bấm Stop (Attack → Idle → Run →
Jump → Walk → Combo): TÁI HIỆN BIẾN DẠNG, cộng dồn theo từng lần đổi.**

| bước (không Stop) | tay phải (armR) | thân (spine) | đùi trái | PelvisY / HeadY |
|---|---|---|---|---|
| rest sau import | [0,0,0]° | [0,0,0]° | [0,0,0]° | 0,516 / 0,900 m |
| 1 Attack | [2,4, 0,8, 0]° | [0, 0,8, 0]° | [0,0,0]° | 0,516 / 0,900 m |
| 2 Idle | **[38,7, 14,1, −0,5]°** (đúng ra [0,0,−3]°) | [0,7, **13,7**, 0,2]° | [0,0,0]° | 0,517 / 0,901 m |
| 3 Run | **[65,3, 16,1, 0,4]°** | [6,8, 13,6, 1,6]° | [24,3, 0, 0]° | 0,575 / 0,957 m |
| 4 Jump | **[65,3, 16,1, 0,4]°** — kẹt cứng (jump không có track tay) | [6,8, 13,6, 1,6]° | [26,2, 0, 0]° | 0,478 / 0,860 m |
| 5 Walk | **[74,6, 16,2, 0,9]°** | [6,8, 13,6, 1,6]° | **[63,5, 0, 0]°** (đúng ra ±11,8°) | 0,660 / 1,042 m |
| 6 Combo | **[116,4, 26,5, 4,3]°** — tay vắt qua đầu | [7,3, **24**, 3]° | **[77,7, 0, 0]°** | 0,633 / 1,015 m |
| Stop → rest | [0,0,0]° | [0,0,0]° | [0,0,0]° | 0,516 / 0,900 m |

Ảnh `switch-live1-switch2-basic_idle.png` (thân xoắn, tay giơ) và
`switch-live1-switch6-basic_combo.png` (tay 116°, đùi 78°, thân xoắn
24° — gập chồng đúng như ảnh user) so với
`live1-rest-after-import.png` (đứng thẳng tự nhiên).

### Nguyên nhân gốc

Cùng một lỗi với §8: `Viewer.play()` (code live) snapshot `baseRot`/
`baseY` từ tư thế ĐANG PHÁT của clip trước thay vì tư thế nghỉ. Mỗi lần
đổi clip không Stop lại "nướng" thêm một lớp tư thế cũ vào gốc của clip
mới — sau vài lần bấm, tay 116°, đùi 78°, thân xoắn 24°. Trình tự bấm
của user (clip nào, giữ bao lâu) quyết định hình biến dạng cụ thể
(nén dẹp dọc nếu đổi đúng lúc clip đang cúi/nhảy thấp; xoắn/vắt tay nếu
đổi giữa Attack/Run).

### Cách sửa — đã có sẵn, verify 2 chiều

Cùng một dòng sửa với §8 (`js/viewer.js` `play()`: `this.resetPose()`
trước khi snapshot base — do builder Idle làm). Vòng 3 chạy lại đúng
chuỗi đổi clip trên **code local** (`switch-local1`):

| bước (không Stop) | tay phải | thân | đùi trái | PelvisY |
|---|---|---|---|---|
| 2 Idle | [0,6, 0, −0,8]° | [0,6, 0, 0]° | [0,0,0]° | 0,517 m |
| 3 Run | [24,9, 0, 0]° | [4,3, 0, 0]° | [24,3, 0, 0]° | 0,571 m |
| 4 Jump | [0, 0, 0]° | [0, 0, 0]° | [1,8, 0, 0]° | 0,528 m |
| 5 Walk | [9,2, 0, 0]° | [0, 0, 0]° | [11,8, 0, 0]° | 0,539 m |
| 6 Combo | [29,4, 10,5, 0]° | [0, 10,5, 0]° | [0, 0, 0]° | 0,533 m |

Mọi giá trị = đúng track gốc của clip (khớp với vòng 1 bấm Stop),
không còn cộng dồn. Ảnh `switch-local1-switch6-basic_combo.png` đứng
thẳng tự nhiên. 0 page/console error cả 2 vòng.

### Artefact + ghi chú harness

- Driver: `~/workspace/animation-errors-test/deform/driver-deform.mjs`
  (phát từng clip, có Stop) + `driver-switch.mjs` (đổi clip không Stop).
- Report: `report-live1.json`, `report-switch-live1.json`,
  `report-switch-local1.json`; ảnh `live1-*.png`, `switch-live1-*.png`,
  `switch-local1-*.png` (cùng thư mục).
- Replica code live: `~/workspace/animation-errors-test/deform/live-replica/`
  (byte-exact f3bcc646 cho closure của trang, build bằng
  `build-live-replica.py` qua MCP `get_file_contents` ref=f3bcc646,
  verify blob SHA từng file: 43 identical, 14 reverted, 0 lỗi).
  **Lưu ý:** `/tmp` bị xóa khi VM reboot giữa chừng (mất replica đầu +
  three ở `/tmp/neckfix-test`) — replica mới đặt trong `~/workspace`
  (persistent); `test-neck-autofix.js` §I giờ thử three persistent ở
  `~/workspace/basicrig-human-test/node_modules/three` trước, fallback
  `/tmp/neckfix-test`.
- Harness từng lỗi 2 lần (ghi lại để khỏi lặp): (1) `THREE_FILES`
  basename map sai đường dẫn `NURBSUtils.js` (utils/ thay vì curves/)
  → route abort → cả module graph app.js chết, 0 pack button, không
  pageerror — đã đổi sang map theo pathname (`**/three@0.160.0/**`);
  (2) driver tự định nghĩa `const URL` (page URL) che global `URL` →
  `new URL()` trong route handler throw — đã đổi tên thành `PAGE_URL`.
- Còn mở: file `nhanvat3_NeckFix-animated.glb` exact của user chưa có —
  khi có file, chạy lại vòng switch để đối chứng; đường Auto Gen /
  Auto Rig trên file rig sẵn chưa kiểm riêng làm tác nhân gây biến dạng.

## 11. Bind không refresh mapping + re-check cổ dùng mảng cũ (nv2_1)

Phát hiện khi kiểm Idle trên `nv2_1.glb` (mesh-only): sau gen-rig →
Bind, Idle **đơ cứng, không nhúc nhích** (mesh 0,0 mm mọi mốc) — không
phải méo như §8 mà là không phát được.

### Tái hiện (trình duyệt thật, 1280 px, driver-bindmap.mjs)

| bước | TRƯỚC sửa | SAU sửa |
|---|---|---|
| Import nv2_1 | NOT_USABLE, neck 0/0/0, head 35/0/117, mapping 0/23 | giống hệt |
| Generate Rig | **NOT_USABLE**, neck vẫn 0/0/0, mapping 0/23, generatedRig null | **RIGGED_NEEDS_MAPPING**, neck [318,268,319], head [353,331,399], **mapping 23/23** |
| Bind (64 xương, ok) | rigUsable, neck usable — nhưng **mapping vẫn 0/23** (23 role null) | **mapping 23/23** |
| Phát basic_idle | mọi khớp **[0,0,0]°** — đơ cứng | armR [0,6, 0, −0,8]°, spine [0,6, 0, 0]° — đúng track idle |

### Nguyên nhân gốc (2 lỗi, cùng dòng chảy neck-fix)

1. **Bind không refresh mapping.** `runBindOnly` cập nhật
   `state.character.bones` + `rigUsable` nhưng không đụng tới
   `state.mapping` — trên file mesh-only mapping lúc import là
   `autoMap([])` = rỗng, nên preview/retarget chạy với boneMap toàn
   null dù bind đã thành công 64 xương.
2. **Re-check cổ sau apply dùng mảng cũ (stale).**
   `applyNeckAutofixToViewer` append fix verts vào
   `state.character.positions(Full)` (đổi object `state.character`),
   nhưng cả 4 chỗ re-check sau apply đều đo biến local `neckPos` —
   mảng TRƯỚC khi fix — nên luôn fail. Hệ quả: Generate Rig báo
   NOT_USABLE "Đã sửa nhưng vẫn chưa đủ đỉnh" trên nv2_1 dù fix đã nằm
   trong viewer (bằng chứng: Bind chạy ngay sau đó đo neck
   [318,268,319] = fix đã có). Nút neck-autofix riêng cũng bị y hệt
   dù comment ghi rõ "Re-measure on the merged mesh".

### Cách sửa

- `js/auto-rig.js` `runBindOnly` (đoạn done): refresh mapping từ xương
  vừa bind (`autoMap(joints.map(j => j.name))`, `state.mappingComplete`,
  `report.mapping`) — cùng pattern với `runAutoRigPipeline`.
- 4 chỗ re-check sau apply đo vị trí MỚI
  (`state.character.positionsFull || state.character.positions`):
  `js/app.js` onGenerateRig + nút neck-autofix; `js/auto-rig.js`
  runBindOnly + runAutoRigPipeline.
- Test hồi quy `test/test-animation-errors.js` §8, +5 check (autoMap
  trên đúng 64 tên xương Standard 64 = 23/23; source-assert Bind
  refresh mapping; 4 re-check fresh; không còn re-check nào gán từ
  `neckPos` cũ). Tổng suite này **31/0** (trước 26/0).

### Artefact

Driver `~/workspace/animation-errors-test/deform/driver-bindmap.mjs`;
report `report-bindmap-before.json` / `report-bindmap-after.json`;
ảnh `bindmap-before-*.png` / `bindmap-after-*.png` (cùng thư mục).
