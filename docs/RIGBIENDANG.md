# Rigbiendang + engine Auto AI — tài liệu kỹ thuật

> Repo: nguyenvu16592bb/Demo-Game3D. Tài liệu viết 2026-11-30, sau vòng hoàn thiện +
> kiểm chứng cuối của nút "Rigbiendang" + engine Auto AI. KHÔNG đẩy GitHub trong vòng này.

## 0. Tóm tắt 1 đoạn

Nút **Rigbiendang** ("sửa biến dạng") đo tư thế hiện tại của nhân vật so với tư thế
nghỉ, chạy 4 cổng kiểm (Test Rig, Mapping, Neck-check, 14 pose), rồi tự sửa theo
luật đo được. Engine **Auto AI** (`js/autogen-ai-fix.js`) lập kế hoạch sửa theo
từng nguyên nhân đã đo (pose-bake, khớp sai vị trí, skin weight, neck fail,
mapping fail, pose fail), chạy tối đa 3 vòng, đo lại sau mỗi vòng và báo trung
thực phần nào sửa được / không sửa được.

> **Câu trung thực (ghi trong mọi báo cáo):** "Tự sửa theo luật đo được, chạy ngay
> trong trình duyệt — không phải AI trên cloud, không gọi API ngoài."

## 1. Module lõi — `js/rigbiendang.js`

Không sửa trong vòng này (đã xong từ builder lõi, test Node 69/0 core).

| Thành phần | Hành vi |
|---|---|
| `detectDeformation({current, rest, meshMm})` (SYNC) | Khớp lệch > **15°** (`DEFORM_DEG`) hoặc mesh lệch > **50 mm** (`MESH_DEFORM_MM`) = biến dạng. Trả `{deformed, maxDeg, joints[], meshMm, meshDeformed}`. |
| `runGates(adapters)` (ASYNC) | Chạy 4 cổng: Test Rig ≥ **70** (`TEST_RIG_MIN`), Mapping ≥ **80%** (`MAPPING_MIN_PCT`), Neck-check pass, Poses **14/14** (`POSE_TOTAL`). |
| `fixDeformation(adapters)` (ASYNC) | Sửa theo luật đo được, trả `{fixed, rounds, gates, unfixable[]}`. |
| `mountRigbiendangButton(container, adapters)` | Gắn nút + chú thích + checkbox "Tích vào Auto Gen" + báo cáo vào `#rigbiendang-box`. Trả `{root, button, checkbox, report, run, autoGenEnabled, setAutoGenEnabled}`. Checkbox CHỈ lưu trạng thái + gọi `adapters.onAutoGenChange` — không tự chạy Auto Gen. |
| Ngưỡng | `DEFORM_DEG = 15`, `MESH_DEFORM_MM = 50`, `TEST_RIG_MIN = 70`, `MAPPING_MIN_PCT = 80`, `POSE_TOTAL = 14`. |

Adapters mà mount/engine cần (mọi trang dùng chung một bộ tên):

`getPose, getRestPose, resetPose, setJointPose, runNeckCheck, runMapping,
runTestRig, rebind` (+ tùy chọn `getMeshDeviationMm, runNeckAutofix, fixPose,
getForm, getPositions, getHeight, boneNames, onAutoGenChange`).

## 2. Engine Auto AI — `js/autogen-ai-fix.js`

Không sửa trong vòng này (đã xong, test Node 121/0 qua `test/test-rigbiendang.js`).

| Thành phần | Hành vi |
|---|---|
| `diagnoseToPlan(diagnosis, form, ctx)` | Phân loại nguyên nhân từ số đo → kế hoạch có thứ tự bước sửa. |
| `autoFix(ctx, {onStep, signal, maxRounds=3, bar})` | Chạy kế hoạch, tối đa 3 vòng, đo lại sau mỗi vòng. Trả `{fixed, rounds, steps[], gates, unfixable[], cancelled, honesty}`. |
| `renderPlan(container, plan)` / `formatAutoFixReport(res)` | Vẽ kế hoạch / báo cáo cuối (kèm câu trung thực). |
| `attachAutoAi(mountResult, engineCtx)` | Gắn engine lên nút đã mount: `mount.run` → `runAutoAi` (hiện kế hoạch trước khi chạy, báo % từng bước, cập nhật trạng thái qua `engineCtx.onStatusUpdate(gates)`), nút bấm chạy `autoFix` thay cho `fixDeformation` thường (listener capture + `stopImmediatePropagation` — đã kiểm chứng thứ tự capture/bubble trên Chromium thật). |

### Phân loại nguyên nhân (`classifyJointCause` + `diagnoseToPlan`)

| Nguyên nhân | Dấu hiệu đo được | Bước sửa |
|---|---|---|
| `pose-bake` | Lệch xuất hiện sau đổi clip, hoặc ≥ 2 khớp lệch cùng chiều xoay, hoặc ≥ 2 khớp lệch cùng lúc | Reset tư thế về nghỉ + snapshot lại, căn khớp còn lệch về nghỉ (`resetPose`, `alignJoints`) |
| `joint-misplaced` | Chỉ 1 khớp lệch, hoặc tư thế nghỉ bản thân đã lệch tỉ lệ dạng | Căn khớp theo tỉ lệ dạng cơ thể (`alignJoints`) |
| `skin-weight` | Test Rig: weights / unweighted / stretch-p95 / stretch-max FAIL, hoặc `weightMaxDev > 0.01`, `unweightedFrac > 0.01`, `stretchP95 > 3`, `stretchMax > 10`, hoặc mesh lệch > 50 mm mà không khớp nào lệch | Bind lại skin weights (`rebind`) |
| `neck-fail` | Cổng neck FAIL (thiếu hình học quanh cổ/đầu) | Neck autofix theo tỉ lệ chiều cao (`runNeckAutofix`). Thú 4 chân: kiểm tra cổ kiểu người KHÔNG áp dụng — ghi rõ, không sửa. |
| `mapping-fail` | Cổng mapping < 80% | Map lại theo bảng vai trò của dạng (`remap`) |
| `pose-fail` | Từng pose trong 14 pose Test Rig fail (vd Squat) | Sửa đúng pose fail đó (`fixPose`) |
| `unknown` | Biến dạng nhưng không đủ số đo phân loại | Chỉ reset chung an toàn, phần còn lại ghi vào `unfixable` |
| `clean` | Không biến dạng, các cổng PASS | Không sửa |

Thứ tự sửa: pose-bake → joint-misplaced → mapping-fail → neck-fail →
skin-weight → pose-fail → đo lại. Bước nào thiếu callback thì ghi rõ
"không làm được vì thiếu callback …" thay vì im lặng.

### Giới hạn thật của engine (đã đo)

- `rebind` trên trang animation chỉ làm được trên rig đã generate + bind
  (cần `state.generatedRig`); rig import sẵn (Mixamo/UniRig) → `{ok:false}`,
  engine ghi vào `unfixable` thay vì bịa đã sửa.
- `fixPose` trên rig import sẵn cũng vậy: không có khớp generate để chỉnh →
  `{ok:false}`, ghi `unfixable`.
- **Neck FAIL là lỗi HÌNH HỌC cổ** (thiếu đỉnh quanh cổ/đầu), không phải lỗi tư
  thế — Rigbiendang không tự thêm geometry; phải dùng nút neck-autofix
  (`computeNeckAutofix`).

## 3. Trang animation — `tools/animation.html` + `js/app.js`

### Đã nối

- `#rigbiendang-box` (nút + checkbox + báo cáo) + `#rigbiendang-status` (dòng
  trạng thái) + `#rigbiendang-plan` (kế hoạch AI). Mount + gắn engine lúc
  `init()` (`rigbiendangAutoAiMod`, `attachAutoAi`); nút Hủy lần chạy tay
  (`#btn-rigbiendang-cancel`, AbortController riêng).
- Bước `deform` của Auto Gen master (`js/autogen-master.js`,
  `runRigbiendangStep`, fix mặc định là `autoFix`, dòng 14/38-40) đi QUA
  engine; checkbox "Tích vào Auto Gen" đưa bước deform lên đầu (8 bước thay
  vì 7). `js/accurig-wizard.js` sửa 12:49 (xem git).
- Nhập nhân vật mới: trạng thái Rigbiendang của nhân vật cũ KHÔNG ở lại
  (`rigbiendangResetForNewCharacter` — status/report/plan reset về
  "Chưa kiểm tra." / "Chưa kiểm tra biến dạng.").
- Trạng thái sau mỗi lần sửa cập nhật bằng gates PASS/FAIL thật
  (`rigbiendangRefreshStatusFromGates`), không giữ số cũ.
- Guard không kẹt/không giành trạng thái: khi đang có lần chạy Rigbiendang
  khác, guard chỉ GHI SỐ ĐO, không sửa chen ngang, không ghi đè dòng trạng thái.

### Guard biến dạng lúc phát clip (sửa trong vòng này)

Guard bọc `Viewer.prototype.play` (`installPlaybackDeformGuard`, `js/app.js`):
sau khi phát, đo góc khớp thật so với góc clip ra lệnh tại thời điểm đó
(khớp có track so với track; khớp không track phải đứng ở tư thế nghỉ).
Ngưỡng lệch > 15°. Nghi ngờ → đo xác nhận lần 2 sau 120ms → còn lệch mới
sửa nhẹ (resetPose + snapshot lại base, KHÔNG dừng phát) → đo kiểm lần 3
sau 400ms. Vẫn lệch → sửa bằng engine rồi phát lại (tối đa 1 lần/clip).

**Sửa trong vòng này (2 lỗi tìm ra, cả 2 đều đã kiểm chứng bằng trình duyệt thật):**

1. **Guard CHƯA TỪNG ghi số đo** (`lastPlaybackCheck` luôn null trong mọi
   probe trước) dù wrapper chạy (`_rbdPlayGen` tăng). Nguyên nhân gốc:
   `tools/animation.html` có script inline (dòng ~632) cũng bọc
   `Viewer.prototype.play` và thay clip bằng bản ADAPT mới (`adaptClipToRig`
   + `addKneeBendTracks` trả clip mới, không mutate clip gốc); script inline
   chạy TRƯỚC `init()` của app.js nên wrapper guard (ngoài) nhận clip GỐC,
   còn `playing.clip` là bản ADAPT — mọi so sánh `p.clip !== clip` trong
   guard return sớm mãi mãi. Sửa: helper `rigbiendangSameClip(a, b)` (so
   theo id khi khác object) + thay 6 chỗ so sánh identity trong guard;
   cộng thêm kích hoạt theo KHUNG HÌNH qua `viewer.onTick` (sau 6 khung hình
   hoặc `p.time > 0,05s` thì đo attempt 1; giữ timer 400ms làm dự phòng)
   vì timer trên headless VM bị throttle ~19x (setTimeout 500ms mất 9524ms;
   rAF ~1fps). Trên máy thật / điện thoại 6 khung ≈ 0,1s. `tick()` gọi
   `onTick` TRƯỚC khi áp track của khung đó nên tư thế đo và `p.time`
   thuộc cùng một khung.
2. **Dương tính giả: chuyển động đúng của clip bị tưởng là biến dạng.**
   `extendBoneMap` (animation.html ~575) gộp key human (armL/legL/…) +
   key quad (frontLegL/hindLegL/…) trỏ CÙNG 1 xương (packs.js
   `CLIP_BONE_KEY_CANDIDATES`: "sharing the bone is safe"); clip Basic
   States track bằng key human, còn mục (b) của guard so theo TÊN key nên
   tưởng frontLegL/hindLegL… là "untracked" và gắn cờ chuyển động của clip
   là biến dạng — đo thật: basic_run attempt 1 = 24.3°, attempt 2 = 40.9°
   (đúng đường cong swing 40° của clip: u≈0.11 → ≈25°, u≈0.33 → ≈35–40°);
   basic_combo 29.4° → 69.9°, rồi leo thang sang engine Auto AI. Sửa:
   mục (b) so theo XƯƠNG (object) — `trackedBones` = tập object đã được
   track dưới bất kỳ key nào; mỗi xương chỉ kiểm 1 lần. Kiểm chứng sau
   sửa (probe-guard-attempts, 2026-11-30 ~16:40 UTC): run/combo/attack
   attempt 1 đều maxDev **0**, joints [], status sạch ngay, không sửa,
   không leo thang, trình duyệt sống sót cả phiên.

### Bảng góc khớp từng clip (đo lại sau sửa — probe4 + probe-guard-attempts + probe5b-guard)

> Số cuối (sau sửa dương tính giả) đều là guard attempt 1, khớp lệch lớn
> nhất, ngưỡng 15°. Số probe4 (trước sửa alias) là **dương tính giả** —
> chuyển động đúng của clip bị tưởng là biến dạng (xem §3 guard, mục 2);
> giữ lại đây để đối chiếu, không dùng làm kết quả cuối.

| Clip | Model | guardMaxDev (sau sửa) | guardMaxDev (probe4, trước sửa alias) | Khớp lệch lớn nhất (đo tay) | Sửa lúc phát |
|---|---|---|---|---|---|
| basic_attack | nv2_Rigged | **0°** | 0° | 25.4° (tư thế clip vs rest) | Không cần (sạch) |
| basic_idle | nv2_Rigged | — (probe4: 0°) | 0° | 2.4° | Không cần |
| basic_run | nv2_Rigged | **0°** | 24.3° (giả) | 40.9° | Không cần sau sửa |
| basic_jump | nv2_Rigged | — (probe4: 0°) | 0° | 26° | Không cần |
| basic_walk | nv2_Rigged | — (probe4: 0°) | 0° | 26° | Không cần |
| basic_combo | nv2_Rigged | **0°** | 29.4° (giả) | 65° | Không cần sau sửa |
| basic_wave / bow / slash / thrust / jab / cross | nv2_Rigged | — (probe4: 0° hết) | 0° | 3.9°–51.1° | Không cần |
| basic_attack / idle / run | Mixamo FBX 1,8 m | **0° / 0° / 0°** | — | 25.4° / 2.4° / 40.9° | Không cần |
| CMU 01_01.bvh | nv2_Rigged + nv3_Rigged | **73.5° (LeftArm, kind 'track') + RightArm 15.4°** — giống hệt nhau trên 2 rig | — | 110.2° / 106.1° (mocap vs rest) | Chưa sửa (cần điều phối mocap kiểm: lệch track thật, nằm ở dữ liệu clip/retarget) |

### Bảng từng loại biến dạng (bấm nút 1 lần — probe5 + Tier A)

| Loại gây ra | Cách gây | Kế hoạch chẩn đúng? | Vòng tới PASS | Kết quả |
|---|---|---|---|---|
| pose-bake (2 khớp cùng chiều) | RightArm +70°, LeftUpLeg +50° (quay x) trên animation | Chưa đo được nút bấm trên animation (kẹt VM, xem §6) | — | Gây biến dạng PASS (trước sửa max 70°); nút bấm CHƯA xong trên VM |
| joint-misplaced (1 khớp) | RightArm lệch 1 khớp trên basicrig (qua setJointPose) | **ĐÚNG** — plan "Khớp sai vị trí", sửa "Đã căn 1 khớp: RightArm" | 3 vòng (engine chạy hết 3 vòng vì còn cổng FAIL khác) | Khớp đã sửa; còn FAIL do Neck + Squat (thiếu callback) |
| skin-weight | Zero skinWeight 10% đỉnh → unweighted | Chưa chạy (probe5a kẹt VM) | — | Chờ kiểm bằng trình duyệt thật |
| neck-fail | Tự nhiên trên nv2 (Neck FAIL hình học, counts [0,0,0]) | **ĐÚNG** — engine ghi unfixable "thiếu callback runNeckAutofix" (Tier A) | — | Không sửa được (cần thêm geometry, không phải tư thế) |
| mapping-fail | Mapping nv2 83% PASS; Mixamo chưa đo qua nút | — | — | Chờ kiểm bằng trình duyệt thật |
| pose-fail (Squat) | Tự nhiên trên nv2R (13/14) | **ĐÚNG** — engine ghi unfixable "thiếu callback fixPose" (Tier A) | — | Không sửa được trên Tier A (cần chủ quản lộ fixPose) |

## 4. Ba trang Tier A — basicrig / basicAI / basicaccurig

Nút đã mount sẵn từ vòng trước (Test Rig 75, Mapping 83%, Neck FAIL hình học,
Poses 13/14 — Squat fail). **Gắn engine trong vòng này** (chỉ sửa khối
`<script type="module">` nội tuyến đã có trong mỗi file HTML, không sửa file
JS của trang):

- Thêm `import { attachAutoAi } from '../js/autogen-ai-fix.js'`.
- Tạo ô `#rigbiendang-plan` + `engineCtx` từ adapters (getter đo lại sau mỗi
  lần nhập: getPose/getRestPose/resetPose/setJointPose/runNeckCheck/runMapping/
  runTestRig/rebind/getForm/getPositions/getHeight/get boneNames) +
  `attachAutoAi(mount, engineCtx)` trong try/catch (lỗi thì nút vẫn chạy fix
  thường + ghi rõ vào plan). `window.__rigbiendangPage.autoAi` = true/false.
- Báo cáo sau sửa ghi gates PASS/FAIL thật (qua `formatAutoFixReport`).
  Chưa có nút Hủy cho lần chạy tay trên Tier A (signal null) — xem lỗi mở.

### Tích Auto Gen trên Tier A

| Trang | Trạng thái | Chi tiết |
|---|---|---|
| basicrig | **ĐÃ NỐI** 2026-11-30 | `js/basicrig.js` `runAutoGen()`: đầu Auto Gen, nếu tích bật thì `await window.__rigbiendangPage.mount.run()` (bản engine sau attach), log kết quả vào br-log, kiểm tra `Prog.isCancelled()` sau bước. (js/basicrig.js không ai sửa từ 01:17 UTC — đủ điều kiện.) |
| basicAI | **PENDING — không chạm** | Builder khác đang hoạt động (test-basicai.json ghi 15:22 UTC 2026-11-30; js/basicai.js mtime 09:25 UTC). Hướng dẫn chính xác: đầu `runAIRig(opts)` (dòng ~635) thêm đoạn giống basicrig — nếu `window.__rigbiendangPage?.mount?.autoGenEnabled` thì `await window.__rigbiendangPage.mount.run()` + log, kiểm tra hủy sau bước. |
| basicaccurig | **PENDING — cấm sửa** | Thêm tương tự đầu `runAutoRig(opts)` (dòng ~589) khi được phép. |

### Mở trên Tier A

- Engine step neck-autofix / fixPose sẽ báo "thiếu callback" (adapters chưa
  đưa `runNeckAutofix`/`fixPose` — cần chủ quản lộ từ hook trang).
- Không có nút Hủy cho lần chạy tay (cần thêm AbortController + nút Hủy như
  trang animation, hoặc nối signal của Prog).

## 5. Các trang còn lại (43+ trang — xem bảng)

Trang web có 63 file `tools/*.html`. Nút Rigbiendang có mặt ở 9 trang
(`#rigbiendang-box`): animation, basicrig, basicAI, basicaccurig,
advanced-animation, meshy-pipeline, testrig-3dlabtools, rig-algorithms,
blender-addons (+ `mocap-ai-fixer.html` có nhắc `rigbiendang-box` 1 lần nhưng
không mount). 5 trang pending cần chủ quản lộ state để mount (xem dưới);
các trang còn lại (FBX/GLB/converter/validator/inspector…) chưa có nút —
ngoài phạm vi vòng này.

| Trang | Nút | Mount | Tích Auto Gen | Ghi chú |
|---|---|---|---|---|
| tools/animation.html | Có | Có (app.js + engine) | Có (master deform step) | Trang chính của vòng này |
| tools/basicrig.html | Có | Có | **Đã nối** (runAutoGen) | Test Rig 75, Mapping 83%, Neck FAIL hình học, Poses 13/14 — **bấm nút thật đã kiểm: engine xong trong 135s, plan chẩn đúng, sửa được khớp lệch** (probe-tiera 13/0) |
| tools/basicAI.html | Có | Có | Pending (builder khác) | Xem §4 — boot/mount/autoAi/import đã kiểm 2026-11-30 (probe-tiera) |
| tools/basicaccurig.html | Có | Có | Pending (cấm sửa) | Xem §4 — boot/mount/autoAi/import đã kiểm 2026-11-30 (probe-tiera) |
| tools/advanced-animation.html | Có (box) | **Pending** | Chưa | Cần chủ quản lộ `window.__advanim` |
| tools/meshy-pipeline.html | Có (box) | **Pending** | Chưa | Cần chủ quản lộ `window.__meshypipe` |
| tools/testrig-3dlabtools.html | Có (box) | **Pending** | Chưa | Cần chủ quản lộ `window.__testrig3d` |
| tools/rig-algorithms.html | Có (box) | **Pending** | Chưa | Cần chủ quản lộ `window.__rigalgoState` |
| tools/blender-addons.html | Có (box) | **Pending** | Chưa | Cần `getRestPose` — `viewer.restPose` chưa lộ |
| (54 trang còn lại) | Chưa có | — | — | Ngoài phạm vi vòng này |

## 6. Kiểm chứng (trình duyệt thật, headless Chrome trên VM)

- **Guard chuỗi clip (animation, nv2_Rigged):** probe4 PASS 4 / FAIL 2
  (boot + nhập + gây pose-bake + nút hiện; 2 FAIL là tiêu chí guard ≤15°
  trước sửa alias — run 24.3° / combo 29.4° dương tính giả, đã sửa + kiểm
  lại 0° cả 3 clip run/combo/attack). 12 clip Basic States đo đủ guardMaxDev
  (probe4). Mixamo FBX chain 0° cả 3 clip (probe5b-guard, 10 PASS / 2 FAIL
  — 2 FAIL là artefact regex probe). CMU 01_01.bvh phát được trên nv2+nv3,
  guard đo lệch track 73.5° LeftArm (xem §3).
- **Nút bấm engine trên animation: CHƯA hoàn thành được trên VM** (xem §8.8):
  4 lần tab chết đúng lúc engine chạy; trace cho thấy kẹt ở `measureNow`
  đầu (1 lần đo Test Rig 192s trên VM vs ~3s máy thường); 1 lần bấm cần
  7+ lần đo ≈ 22 phút, tab chết ở ~196s. **Trên basicrig (trang nhẹ hơn):
  engine chạy xong trong 135s** — plan chẩn đúng, sửa được khớp lệch,
  báo trung thực phần chưa sửa được (probe-tiera, 13 PASS / 0 FAIL).
- **Tier A:** 3 trang boot mount + `autoAi: true` + ô plan; nhập nv2_Rigged
  restKeys=21; mapping 83%, neck FAIL hình học; basicrig 390px không tràn
  (scrollW=innerW=390). Ảnh: `~/workspace/rigbiendang-test/pages/verify/`.
- **Viewport animation:** chỉ 1280px + 800×500 (chưa đủ ma trận 390/768/
  1280/1919 — xem §8.9).
- Node test (chạy lại 2026-11-30, sau sửa guard + i18n):
  test-rigbiendang **121/0**, test-animation-errors **31/0**,
  test-autogen-suite **107/0**, test-idle **16/0**, test-i18n **45/3**
  (3 lỗi còn lại thuộc cleaner-app / lod-app / texture-app — điều phối
  khác, không thuộc vòng này).
- Full suite: xem §7.
- **PUSH MANIFEST — BẮT BUỘC: `js/rigbiendang.js` + `js/autogen-ai-fix.js`
  CHƯA TỪNG được đẩy (404 trên remote) — thiếu 1 trong 2 là cả trang
  animation.html chết trên live, không chỉ mất nút. Xem §10 trước khi đẩy.**

## 7. Full suite

Chạy `~/workspace/animation-redesign-test/run-full-suite.sh` (đọc CHỈ dòng
summary cuối mỗi test file — tránh phantom FAIL như "68/100 FAIL" trong
detail của check PASS). Lần chạy hoàn chỉnh 2026-11-30 ~17:25–18:05 UTC
(39,5 phút; chậm vì 3 suite chạy song song + VM tải nặng), EXIT 0:

> **==== TOTAL: 8.159 PASS / 9 FAIL, 102 suites ====**
> FAILED SUITES: `test/test-autorig-measure.js` `test/test-i18n.js`

- 9 FAIL = 6 (autorig-measure) + 3 (i18n). **Không có FAIL nào thuộc vòng
  Rigbiendang.**
- `test/test-i18n.js`: **45/3** — 3 lỗi còn lại là hard VI literals ở
  `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` (điều phối khác;
  lỗi `js/app.js` của vòng này đã hết sau khi chuyển 47 chuỗi sang `t()`).
- `test/test-autorig-measure.js`: suite ghi 129/6, nhưng **số này là
  artefact do file bị sửa giữa lúc suite đang chạy** — file
  `test-autorig-measure.js` có mtime 17:44 UTC, đúng giữa lúc suite chạy
  (bắt đầu 17:25), do điều phối AutoRig GenAI đang sửa; chạy lẻ lại sau
  suite cho `==== 179 PASS / 0 FAIL ====` (2 lần chạy lẻ đều 179/0, số đo
  landmark giống hệt nhau). Thuộc điều phối AutoRig GenAI, không thuộc vòng
  này — đã báo coordinator đó. Nếu chạy lại suite sau khi file ổn định,
  tổng kỳ vọng là 8.165 PASS / 3 FAIL (chỉ còn 3 lỗi i18n của điều phối
  khác).
- `test/test-round5-schema.js`: 0/0 (file schema, không có test đếm được).
- Các test của vòng này trong suite: test-rigbiendang **121/0**,
  test-animation-errors **31/0**, test-autogen-suite **107/0**,
  test-idle **16/0**, test-i18n **45/3** (như trên).
- Trước vòng này tổng suite là 4.421 PASS / 0 FAIL (50 suites, theo
  AGENTS.md) — nay 8.159/9 trên 102 suites vì nhiều vòng khác đã thêm test
  mới song song; không so trực tiếp được với 4.421 cũ.

## 8. Lỗi còn mở + hướng xử lý

1. **Tier A Auto Gen (basicAI, basicaccurig)** — pending như §4 (chủ quản
   thêm 1 dòng gọi `mount.run()` đầu `runAIRig`/`runAutoRig`).
2. **5 trang pending mount** (advanced-animation, meshy-pipeline,
   testrig-3dlabtools, rig-algorithms, blender-addons) — chủ quản lộ state
   theo tên hook trong bảng §5 rồi mount như 3 trang Tier A.
3. **Nút Hủy lần chạy tay trên Tier A** — thêm AbortController + nút Hủy như
   trang animation (`#btn-rigbiendang-cancel`), đưa `signal` vào engineCtx.
4. **Neck FAIL hình học + Poses 13/14 (Squat fail)** — Neck FAIL không phải
   lỗi tư thế (cần neck-autofix thêm geometry); Squat fail do thighs 60° +
   calves 60° (cần `fixPose` refit — rig import sẵn không sửa được, engine
   đã báo `unfixable` trung thực).
5. **Vấn đề click Playwright** — KHÔNG phải lỗi trang (xem §9): dùng
   evaluate-click / mouse-click theo rect; `setInputFiles` không dùng được
   cho input hidden (dùng DataTransfer qua evaluate, hoặc bỏ `hidden`
   trước khi set file trong probe).
6. **Trình duyệt chết giữa chừng trên VM** — 4 lần chết đúng lúc engine
   chạy trên animation (không phải pkill — watchdog bác bỏ); xem §8.8.
7. **Timer/rAF bị throttle trên headless VM** — setTimeout 500ms → 9,5s,
   rAF ~1fps; guard đã sửa theo khung hình (§3). Trên máy thật/điện thoại
   không bị như vậy (cần kiểm chứng bằng phone test của user).
8. **GIỚI HẠN VM — đường bấm nút engine trên animation chưa hoàn thành
   được ở đây (lỗi mở lớn nhất vòng này):** 1 lần đo Test Rig tốn 192s
   trên VM (bar tự báo "Xong trong 3 ph 09 s") so với ~3s trên máy thường
   — chậm ~64× do 1,5 CPU chia sẻ + ~27 trình duyệt khác + SwiftShader
   render liên tục; 1 lần bấm nút cần 7+ lần đo ≈ 22 phút, tab chết ở
   ~196s dưới tải kéo dài (4 lần, 0 pageerror, heap phẳng). Đây là giới
   hạn môi trường, không phải lỗi engine: trên trình duyệt thật, Auto Rig
   + đo Test Rig xong trong ~5 giây (kiểm live 2026-11-30); trên basicrig
   (trang nhẹ hơn) engine đã chạy xong trong 135s. **Cần kiểm bằng trình
   duyệt thật / điện thoại của user:** bấm nút trên animation với pose-bake
   (RightArm +70°, LeftUpLeg +50°), Auto Gen có tích + Hủy, probe5a
   (joint-misplaced / skin-weight / Squat). Bằng chứng:
   `~/workspace/rigbiendang-test/animation/probe-press2-trace.jsonl`,
   `probe-testrig-timing.json`, REPORT-DRAFT.md §3.
9. **Ma trận viewport chưa đủ:** animation mới có 1280px + 800×500;
   390/768/1919px trên animation + 768/1919px trên Tier A chưa chạy.
   Auto Gen master (bước deform + Hủy) chưa đo live. 5 trang pending mount
   (§5) và Tier A Auto Gen basicAI/basicaccurig (§4) vẫn chờ như cũ.

## 9. Chẩn đoán vấn đề click (đã đo thật 2026-11-30)

- `page.click` / `locator.boundingBox` timeout ở `#btn-rigbiendang` và nút
  clip dù nút visible/enabled: nút nằm DƯỚI viewport (rect y=1371,
  viewport 800) nên `elementFromPoint` tại tâm nút trả null; Playwright
  scroll-into-view + kiểm tra actionability treo trong headless (đúng bài học
  AGENTS.md: locator timeout không chứng minh lỗi thật). Bấm qua DOM evaluate
  và mouse-click theo rect đều chạy; `page.click` trên nút trong viewport
  cũng từng timeout tương tự ở các vòng trước.
- `setInputFiles` timeout ở `#mocap-file-input` hidden: Playwright không set
  file lên input hidden — dùng DataTransfer qua evaluate thì nhập được
  (đã chứng minh ở probe diag-guard: CMU 01_01.bvh nhập + phát được).
- Kết luận: **không sửa trang vì vấn đề click**; sửa probe dùng evaluate +
  mouse-click, ghi rõ trong báo cáo.

## 10. PUSH MANIFEST — BẮT BUỘC (đo lại trên đĩa 2026-12-01 ~01:05 +07)

> **Cảnh báo:** `js/rigbiendang.js` và `js/autogen-ai-fix.js` đang **404 trên
> GitHub remote — chưa từng được đẩy**. Repo local chỉ có 1 commit khởi tạo
> (`ca87cdb`); `git status` cho thấy MỌI file đều untracked (chưa có file nào
> của vòng này — kể cả 2 module trên — nằm trên remote). Khi tới lượt đẩy,
> BẮT BUỘC đưa cả 2 file vào manifest — nếu không nút Rigbiendang không bao
> giờ hiện trên live, và tệ hơn: cả trang animation chết.

### 10.1. Chuỗi import tĩnh nguy hiểm nhất (đo đúng số dòng lúc viết docs)

```
tools/animation.html:449
  <script type="module" src="../js/app.js">
    → js/app.js:32 (STATIC)
      import { ..., runRigbiendangStep, ... } from './autogen-master.js';
      → js/autogen-master.js:14 (STATIC)
        import { autoFix } from './autogen-ai-fix.js';
        → js/autogen-ai-fix.js:63 (STATIC)
          } from './rigbiendang.js';
```

- `js/app.js` còn dynamic import `rigbiendang.js` (dòng 2962) và
  `autogen-ai-fix.js` (dòng 3415, 3678) — dynamic import CÓ bắt lỗi (`try /
  catch` quanh `await import`), nên thiếu module ở đó chỉ mất nút/engine.
- **Static import thì KHÔNG bắt lỗi được:** thiếu 1 trong 2 module mới là
  CẢ module graph của `animation.html` chết trên live — trang không chạy
  (không chỉ mất nút Rigbiendang). `js/autogen-master.js` cũng là mắt xích
  tĩnh (app.js:32) nên cũng phải có trên remote.
- `js/rigbiendang.js`: 700 dòng, 30.093 B. `js/autogen-ai-fix.js`: 885 dòng,
  43.099 B. Cả 2 đều là file text (đẩy được bình thường, không phải binary).

### 10.2. 8 trang Tier A/B import tĩnh `rigbiendang.js` trong script nội tuyến

| Trang | Dòng import `mountRigbiendangButton` | Import tĩnh `attachAutoAi` |
|---|---|---|
| tools/basicrig.html | 530 | 531 |
| tools/basicAI.html | 283 | 284 |
| tools/basicaccurig.html | 598 | 599 |
| tools/advanced-animation.html | 222 | — |
| tools/meshy-pipeline.html | 709 | — |
| tools/rig-algorithms.html | 194 | — |
| tools/testrig-3dlabtools.html | 114 | — |
| tools/blender-addons.html | **773** (không phải 744 như builder sửa nhập báo — file đã dịch chuyển; số 773 đo lại 2026-12-01) | — |

Hậu quả nếu thiếu `rigbiendang.js`: **toàn bộ script `type="module"` nội
tuyến của trang đó chết** (import tĩnh fail → module không chạy) — mất
không chỉ nút Rigbiendang mà cả logic trang trong cùng script. Thiếu
`autogen-ai-fix.js`: 3 trang Tier A chết script tương tự (import tĩnh
`attachAutoAi` ở basicrig:531, basicAI:284, basicaccurig:599).
`tools/animation.html` tự nó KHÔNG import trực tiếp `rigbiendang.js` — nó
kéo qua `js/app.js` (dòng 449) theo chuỗi §10.1.

### 10.3. Hai module là dependency chung của nhiều điều phối khác

| File (điều phối khác — KHÔNG sửa) | Dòng | Loại | Hậu quả nếu thiếu module |
|---|---|---|---|
| js/fbx-pose-editor-app.js | 26 (`DEFORM_DEG, detectDeformation` từ rigbiendang.js) | static | Trang FBX pose editor chết script |
| js/fbx-auto-gen-ai-app.js | 55 (từ autogen-ai-fix.js) + 59 (từ rigbiendang.js) | static | Trang FBX Auto Gen AI chết script |
| js/fbx-auto-gen-ai-animation-app.js | 44 (autogen-ai-fix.js) + 45 (rigbiendang.js) | static | Trang FBX Auto Gen AI animation chết script |
| js/mocap-ai-fixer-page.js | 8 (`detectDeformation` từ rigbiendang.js) | static | Trang mocap-ai-fixer chết script |
| tools/video-mocap-studio.html | 187 (rigbiendang.js) + 188 (autogen-ai-fix.js) | static | Script trang video-mocap-studio chết |
| js/video-mocap-batch.js | 632 (rigbiendang.js) + 645 (autogen-ai-fix.js) | **dynamic** | Chỉ mất tính năng cross-check deformation (đã bắt lỗi), trang không chết |

Nghĩa là: khi parent đẩy việc của các điều phối đó mà thiếu 2 module này
thì trang của họ cũng chết trên live. **Đẩy 2 module càng sớm càng tốt,
đừng đợi tới lượt đẩy riêng của vòng Rigbiendang.**

### 10.4. Manifest đầy đủ cho lượt đẩy vòng Rigbiendang

**Bắt buộc (thiếu là chết trang):**

- `js/rigbiendang.js` — module lõi (chưa từng đẩy).
- `js/autogen-ai-fix.js` — engine Auto AI (chưa từng đẩy).
- `js/autogen-master.js` — mắt xích tĩnh app.js:32 (của builder trước,
  cũng untracked — kiểm tra xem đã đẩy ở đợt khác chưa, nếu chưa thì đưa
  vào đây).

**File đã sửa trong vòng này (đẩy cùng để live có nút + engine đã sửa):**

- `js/app.js` — guard fix (sameClip + alias xương) + i18n `t()` Rigbiendang.
- `js/basicrig.js` — nối Rigbiendang vào đầu `runAutoGen()`.
- `tools/basicrig.html`, `tools/basicAI.html`, `tools/basicaccurig.html` —
  gắn `attachAutoAi` (chỉ khối script nội tuyến).
- `docs/RIGBIENDANG.md` — tài liệu này.
- `test/test-rigbiendang.js` — test Node 121/0 của 2 module (785 dòng).

**Lưu ý riêng:**

- `js/i18n.js` (43 key `rbd*` + `genericError` của vòng này) đang được đẩy
  RIÊNG trong đợt 8 file của parent 2026-12-01 ~01:00 — khi đẩy vòng
  Rigbiendang phải kiểm tra head mới trước, KHÔNG đẩy đè bản cũ.
- `tools/blender-addons.html` (box dòng 54, import dòng 773) cũng nằm trong
  đợt 8 file đó — vòng này KHÔNG sửa file đó, chỉ đọc để đo dòng import.
- Quy tắc cũ giữ nguyên: không sửa file điều phối khác, không thêm chuỗi
  VI cứng mới, không đẩy GitHub (chỉ parent đẩy sau khi duyệt + kiểm tra
  remote head).
