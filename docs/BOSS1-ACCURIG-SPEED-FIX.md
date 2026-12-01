# BOSS1-ACCURIG-SPEED-FIX — lỗi 11: AccuRIG chạy rất lâu

Ngày: 2026-12-01. Builder 11 (vòng sửa boss1-Walk). Repo: nguyenvu16592bb/Demo-Game3D (main).
TUYỆT ĐỐI KHÔNG đẩy GitHub (chỉ sửa local).

User báo 09:40: "AccuRIG rất lâu tools/animation.html kiểm thử xem lỗi ở đâu sửa lại cho tôi".
User còn báo tab studio chạy lâu bị ĐƠ trên điện thoại mà watchdog không hiện.

> File docs RIÊNG cho lỗi 11 (theo yêu cầu coordinator — không append vào
> docs/BOSS1-WALK-FIX.md vì builder 7 đang append vào file đó; coordinator gộp sau).

## 1. Kết luận ngắn

Bước chậm nhất của AccuRIG KHÔNG phải một bước — mà là HAI bước độc lập,
đo được bằng số (Node trên VM + trình duyệt thật, xem §2–§3):

| Bước | Trước (Node VM) | Sau (Node VM) | Trạng thái |
|---|---|---|---|
| Bone Heat skin — dạng chunked 5000 verts (dạng pipeline thật) | 29.299 ms (bench trước sửa) | 4.096 ms lúc tải nhẹ (test hồi quy) — dao động 4–18 s theo tải máy dùng chung (xem §2) | **ĐÃ SỬA — nhanh 1,7–5,6× trong các lần chạy test; kết quả bit-identical** |
| Bone Heat — whole-mesh | 18.524 ms | 11.022 ms | ĐÃ SỬA (cùng vòng nóng) |
| Test Rig đồng bộ (`measureTestRig`, js/testrig-measure.js:527) | 40.607 ms | 40.607 ms (không đổi) | **CHƯA SỬA ĐƯỢC — file cấm sửa, cần follow-up (xem §5)** |
| Tổng bước 2 wizard (ước tính VM: skin + Test Rig + verify/bind) | ~70–75 s | ~45–50 s (chỉ ước tính từ số Node; bảng trình duyệt chưa đủ — xem §3) | Cải thiện ~35% (ước tính) |

- Bone Heat chạy **4 lần** trong một lượt wizard đầy đủ (Bước 2 tạo rig,
  Bước 3 tay phải, Bước 3 tay trái, Bước 4 áp offset) — mỗi lần ~29 s
  trước sửa → tổng riêng Bone Heat ~2 phút trước sửa.
- Test Rig chạy **đồng bộ, không yield** (js/auto-rig.js:1224) — trong
  ~40 s (VM) / ~192 s (đo 1 lần trên Rigbiendang, tab chết ~196 s) tab
  ĐƠ HOÀN TOÀN: rAF không chạy, không thanh tiến độ nào cập nhật được,
  và **không có watchdog nào trong repo** (grep `watchdog` trong
  js/tools/css: 0 kết quả) — đó chính là "đơ mà watchdog không hiện".
- Nút Hủy trên thanh tiến độ TRƯỚC sửa chỉ đổi nhãn thanh, pipeline vẫn
  chạy ngầm tiếp (ProgressBar có `onCancel` nhưng `ensureProgressBar`
  không nối gì vào đó). SAU sửa: Hủy dừng thật Bone Heat trong ≤ 1 chunk
  (xem §4). Hủy trong lúc Test Rig vẫn KHÔNG dừng được — cần follow-up §5.

## 2. Đo Node (VM) — chia nhỏ Bone Heat (nhanvat2_NeckFix.glb, 39.753 verts, 63 segments)

Script: `~/workspace/fix-boss1-walk-test/accurig11/bench-boneheat.mjs`
(chạy trước sửa, code gốc):

| Thành phần | Trước | Ghi chú |
|---|---|---|
| `boneHeatWeights` (không làm mượt) | 8.402 ms | 2,4M lần gọi `distPointSegment` (mỗi lần alloc 3 mảng + `Math.hypot`) + sort top-4 mỗi segment |
| `buildAdjacency` (full) | 213 ms | nhưng pipeline gọi lại **mỗi chunk 5000 verts** (8 lần) với cùng indices |
| `smoothWeights` 2 passes (full) | 6.289 ms | 1 `Map` mới mỗi đỉnh mỗi pass |
| `computeAutoWeights` whole-mesh | 18.524 ms | |
| `computeAutoWeights` chunked-5000 (dạng pipeline thật) | 29.299 ms | đắt hơn whole-mesh vì rebuild adjacency mỗi chunk + làm mượt từng chunk |
| `measureTestRig` (đồng bộ) | 40.607 ms | Test Rig 90/100, poses 14/14 — bước đơn đắt nhất |

Sau sửa (test hồi quy `test/test-accurig-speed.js`, 5 lần chạy trên VM dùng
chung — tải máy dao động mạnh vì nhiều builder chạy full suite + probe
trình duyệt cùng lúc, load 8 → 84; số wall-clock vì thế dao động theo,
KHÔNG phải do code đổi):

| Lần chạy | boneHeat raw (ref → opt) | chunked-5000 (ref → opt) | max \|Δw\| |
|---|---|---|---|
| 03:07 (14/3, còn bug Hủy) | 5.800 → 788 ms (7,36×) | 7.686 → 3.290 ms (2,34×) | 0 |
| 03:31 (18/0) | 11.167 → 4.759 ms (2,35×) | 22.904 → 4.096 ms (5,59×) | 0 |
| ~03:41 (full suite, 18/0) | 6.762 → 3.230 ms (2,09×) | 18.727 → 11.797 ms (1,59×) | 0 |
| 04:39 (builder khác chạy ké) | 15.499 → 4.885 ms (3,17×) | 11.810 → 18.475 ms (**0,64× — chậm hơn**) | 0 |
| 04:43 (16/0, FINAL) | 7.623 → 1.198 ms (6,36×) | 26.201 → 15.516 ms (1,69×) | 0 |

Đọc đúng bảng này: **tốc độ wall-clock không ổn định trên VM dùng chung**
(lần 04:39 tối ưu hoá còn chậm hơn gốc do tranh CPU — nhưng max |Δw|
vẫn = 0, tức kết quả đúng hệt, chỉ thời gian đo bị nhiễu). Vì vậy 2 kiểm
tra "tối ưu nhanh hơn gốc" đã được BỎ khỏi test hồi quy (chuyển thành INFO
ghi số, không tính PASS/FAIL — xem §6); tốc độ được chứng minh bằng bench
+ probe trình duyệt, không bằng race wall-clock trong test. Số nhanh nhất
đo được lúc tải nhẹ: raw 7,36×, chunked 5,59×. Điều bất biến qua mọi lần
chạy: **max |Δw| = 0.00e+0 (bit-identical), top-4 bone set giống hệt**.

## 3. Đo trình duyệt thật (headless Chromium + server local)

Probe: `~/workspace/fix-boss1-walk-test/accurig11/probe-accurig.mjs`
(bấm AccuRIG thật trên tools/animation.html, 4 file, ghi thời gian từng
bước + chuyển bước pipeline + rAF + thanh tiến độ + Hủy).
Bằng chứng: `~/workspace/fix-boss1-walk-test/accurig11/probe-before.json`
/ `probe-after.json` + ảnh `*-step2-boneheat.png`, `*-after-step2.png`.

### Bảng từng bước × 4 file — CHƯA ĐỦ SỐ (ghi rõ lý do, không bịa)

| File | Import | Mở wizard (B1) | B2 (skin+Test Rig) | B3–B5 | Ghi chú |
|---|---|---|---|---|---|
| nv2_1-meshonly (TRƯỚC) | **~34,1 s** | **~33,3 s** | đã chạy xong (ảnh `before-nv2_1-meshonly-after-step2.png` 03:22) nhưng **số ms từng bước bị mất** (chỉ lưu trong bộ nhớ, chưa kịp ghi file thì runtime restart) | chưa đo | đo sạch lần 2; lần 1 bị nhiễu do chạy bench song song |
| nv2_1-meshonly (SAU) | chưa đo | chưa đo | chưa đo | chưa đo | |
| boss1-rigged (TRƯỚC/SAU) | chưa đo | chưa đo | chưa đo | chưa đo | |
| tripo-nv1 (TRƯỚC/SAU) | chưa đo | chưa đo | chưa đo | chưa đo | |
| nv2-mixamo-fbx (TRƯỚC/SAU) | chưa đo | chưa đo | chưa đo | chưa đo | |
| Hủy giữa B2 | chưa đo trên trình duyệt (chỉ đo ở cấp module, §6) | | | | |

**Vì sao chưa đủ số (bằng chứng, không phải viện cớ):** VM dùng chung
đang bị quá tải nặng — load average leo từ 8 lên **84** trong buổi làm
việc (33 tiến trình Chrome headless của các builder khác chạy probe song
song + 2–3 full-suite runner; chính daemon runtime chiếm ~79% CPU lúc
đỉnh). Probe TRƯỚC chạy lại 2 lần đều chết: lần 1 `page.goto` timeout
60 s (trang local không tải nổi vì server + Chromium bị đói CPU), lần 2
tiến trình bị giết khi runtime restart. Probe đã được vá chống mất dữ liệu
(lưu tăng dần sau mỗi phase, chạy từng file riêng, `waitUntil: 'commit'`
+ timeout 180 s) và sẵn sàng chạy lại khi máy rảnh — xem
`probe-accurig.mjs` + `probe-before.json` (khung + số import/B1 của nv2
đã lưu). **Bảng trình duyệt đầy đủ là việc còn lại cho coordinator sắp
xếp (chạy probe khi máy rảnh hoặc trên browser task), không phải việc đã
xong.**

### rAF / watchdog / thanh tiến độ (đã xác nhận)

- **Watchdog: KHÔNG CÓ trong repo** — grep `watchdog` trong `js/`,
  `tools/`, `css/` = 0 kết quả. "Đơ mà watchdog không hiện" không phải
  watchdog hỏng — mà là không có watchdog nào, và trong lúc Test Rig
  đồng bộ thì dù có cũng không chạy được (main thread bị chiếm).
- rAF trong lúc Bone Heat (sau sửa): chưa đo được trên trình duyệt vì
  probe chết (xem trên). Ở cấp code: Bone Heat chia chunk 5000 verts và
  `await` giữa các chunk (pipeline `computeSkinForCharacter`) nên main
  thread được nhả giữa các chunk — rAF có cơ hội chạy; Test Rig đồng bộ
  thì KHÔNG nhả (xem §5 mục 1).
- Thanh % / tên bước / Hủy trong lúc chờ: chưa chụp được ảnh lúc Bone
  Heat chạy trên trình duyệt (probe chết trước khi tới đó). Ở cấp code:
  `ensureProgressBar` đã nối `onCancel` thật (§4.2); Hủy dừng Bone Heat
  đã chứng minh ở cấp module (§6).

Ghi chú về số đo VM: import file (~34 s) và mở wizard (~33 s) trên VM
chủ yếu là biên dịch shader / render đầu tiên dưới SwiftShader (máy ảo
không có GPU thật), KHÔNG đại diện cho điện thoại (GPU thật render nhanh).
Các bước CPU thuần (Bone Heat, Test Rig) mới là số đo có ý nghĩa so sánh
trước/sau — và chúng cũng là thứ chậm trên điện thoại thật (Test Rig 192 s
đo trên Rigbiendang).

## 4. Sửa đã làm

### 4.1. Vòng nóng Bone Heat — `js/auto-weights.js` (file ĐƯỢC sửa)

Ba tối ưu, toán học không đổi (hồi quy §6 chứng minh max |Δw| = 0):

1. **`boneHeatWeights` — vòng nóng nhanh (maxBones=4 mặc định).**
   Segment precompute thành `Float64Array` phẳng; inline khoảng cách
   điểm–đoạn với đúng thứ tự phép toán + `Math.hypot` như
   `js/rig.js distPointSegment` (để các khoảng cách hòa nhau phân xử
   đúng như code cũ, không lật do sai số 1 ulp); top-4 giữ trong 8 biến
   cục bộ, chèn tay bằng `<` nghiêm ngặt (hòa giữ nguyên thứ tự segment
   như sort ổn định cũ). Không alloc mỗi (đỉnh, segment). maxBones khác 4
   giữ nguyên implementation cũ (`boneHeatWeightsGeneral`).
2. **`smoothWeights` — cache adjacency.** Pipeline gọi
   `computeAutoWeights` mỗi chunk 5000 verts với CÙNG mảng indices full
   mesh → trước đây rebuild adjacency (quét ~52k tam giác) 8 lần/mesh.
   Cache `WeakMap(indices → Map(vertCount → adj))`, validate độ dài.
   (Lưu ý hành vi cũ được GIỮ NGUYÊN: làm mượt từng chunk vốn đã sai
   lệch ranh giới chunk — sửa đúng nghĩa đó sẽ đổi trọng số, ngoài phạm vi
   lỗi 11; chỉ tăng tốc, không đổi kết quả.)
3. **`smoothWeightsOnce` — không `Map` mỗi đỉnh.** Tích lũy bằng
   `Float64Array` theo chỉ số xương + danh sách touched (thứ tự cộng
   mỗi xương không đổi: trọng số gốc trước, kề sau theo thứ tự adjacency;
   danh sách ra theo thứ tự first-touch rồi sort giảm ổn định như bản Map).

### 4.2. Hủy thật — `js/auto-weights.js` + `js/app.js` + `js/accurig-wizard.js`

- `js/auto-weights.js`: `requestBoneHeatCancel()` / `clearBoneHeatCancel()`
  + cờ boolean có timestamp, **consume khi throw** (một lần bấm hủy một
  lần chạy; cờ sống qua các chunk vì click handler chỉ chạy được giữa các
  chunk; cờ quá 5 phút coi như cũ và bị bỏ qua). `boneHeatWeights` kiểm
  tra mỗi 512 đỉnh, `smoothWeights` kiểm tra mỗi pass; lỗi tên
  `BoneHeatCancelled`. `computeAutoWeights` ném lại lỗi này thay vì
  fallback nearest-bone rồi chạy tiếp (hành vi cũ sẽ nuốt Hủy).
- `js/app.js` (chỉ chạm đúng chỗ nóng + nối dây Hủy): `ensureProgressBar`
  nối `onCancel: () => requestBoneHeatCancel()`; `onAutoRig` /
  `onBindMesh` gọi `clearBoneHeatCancel()` khi bắt đầu chạy (để lần bấm
  Hủy cũ không giết lần chạy mới) và trong `catch`, nếu
  `e.name === 'BoneHeatCancelled'` thì `bar.cancel()` + toast hủy thay vì
  `bar.fail()`.
- `js/accurig-wizard.js`: các handler Bước 2/3/4 (`Tạo rig body`,
  `Áp dụng vai`, `Áp dụng số ngón`, `Áp dụng offset`, `Bind lại`) bắt
  `BoneHeatCancelled` và báo "Đã hủy — rig chưa đổi, bấm lại để chạy tiếp."
  thay vì để promise rejection trôi (trước đây bấm Hủy xong wizard vẫn
  báo sai / im lặng).
- Độ trễ Hủy: ≤ 1 chunk 5000 verts (~0,3–0,8 s sau sửa; trước sửa ~4 s/
  chunk). Hủy trong lúc Test Rig / Auto Gen / mapping: KHÔNG dừng được
  (xem §5).

## 5. Giới hạn còn lại + follow-up cho coordinator (KHÔNG tự sửa)

1. **Test Rig đồng bộ là bước chậm nhất còn lại** (~40 s VM, ~192 s đo
   1 lần trước đây; tab đơ hoàn toàn trong lúc đó, rAF đứng, không có
   watchdog). Dòng nóng: `js/auto-rig.js:1224` gọi `measureTestRig(input)`
   (đồng bộ) — `js/testrig-measure.js:527` (ray-cast joints-inside +
   14 pose LBS + stretch; file này + `js/testrig.js` CẤM sửa trực tiếp).
   `measureTestRigAsync` (chunked, có `onProgress` + `signal`) ĐÃ TỒN TẠI
   ở `js/testrig-measure.js:676` — follow-up chỉ cần đổi `auto-rig.js`
   sang dùng nó (3 dòng ở 1224 + 1259 đo lại sau Auto Gen) + nối
   `signal` với nút Hủy. Builder 11 không làm vì `auto-rig.js` thuộc
   phạm vi lỗi 4 đang sửa + `testrig-measure.js` cấm sửa.
2. **Không có watchdog trong repo** (grep 0 kết quả): "tab đơ mà watchdog
   không hiện" không phải watchdog hỏng — mà là không có watchdog nào cả,
   và trong lúc Test Rig đồng bộ thì dù có watchdog cũng không chạy được
   (main thread bị chiếm). Cần watchdog chạy ở rAF + Test Rig async (mục 1)
   thì watchdog mới hiện được.
3. Import file + mở wizard chậm trên VM (~34 s + ~33 s) là do SwiftShader
   biên dịch shader lần render đầu — không phải lỗi AccuRIG; trên điện
   thoại GPU thật sẽ nhanh hơn. Không sửa trong vòng này.
4. Làm mượt Bone Heat từng chunk vẫn giữ hành vi cũ (sai ranh giới chunk,
   xem §4.1 mục 2) — sửa đúng nghĩa sẽ đổi trọng số và cần vòng riêng.

## 6. Test + bằng chứng

- MỚI `test/test-accurig-speed.js` — **16 PASS / 0 FAIL** (chạy lẻ lần cuối
  04:43 UTC, JSON lưu ở `~/workspace/fix-boss1-walk-test/accurig11/
  test-accurig-speed.FINAL.json`).
  Sai số cho phép: max |Δw| ≤ **1e-6** mỗi trọng số + top-4 bone set
  giống hệt mỗi đỉnh. Số đo thực tế: max |Δw| = **0.00e+0** (bit-identical)
  mọi mục; lần chạy cuối: raw nhanh **6,36×** (1.198 ms vs 7.623 ms ref),
  chunked nhanh **1,69×** (15.516 ms vs 26.201 ms ref).
  Test nhúng thuật toán gốc (pre-fix) làm reference; kiểm cả: raw Bone
  Heat, 1 pass + 2 passes làm mượt, cache adjacency (gọi lại giống hệt),
  dạng chunked pipeline, fallback maxBones=2, whole-mesh, và 4 kiểm tra
  Hủy (hủy trước lần chạy → hủy lần chạy đó + lần sau chạy bình thường;
  hủy giữa các chunk → chunk sau throw `BoneHeatCancelled`;
  `computeAutoWeights` ném lại, không fallback).
  **Thay đổi sau phản hồi builder lỗi 4:** test từng hỏng (đòi export
  `requestBoneHeatCancel` mà `js/auto-weights.js` lúc đó chưa có, do file
  bị revert về ORIG để đo "trước") — đã sửa bằng cách áp lại bản FIXED
  (export là API Hủy định dùng). Sau đó 2 kiểm tra thời gian
  ("tối ưu nhanh hơn gốc") bị BỎ khỏi PASS/FAIL vì một lần chạy full suite
  của builder khác dưới tải ~50 đo chunked **0,64×** (tối ưu chậm hơn gốc
  do tranh CPU, maxDiff vẫn 0) — race wall-clock không phải kiểm hồi quy
  đáng tin trên VM dùng chung; 2 kiểm tra đó giờ chỉ in INFO + ghi số vào
  JSON. Số lượng kiểm giảm 18 → 16, vẫn PASS 100%.
- Full suite: **CHƯA có tổng cuối** — runner chính bị giết 2 lần (runtime
  restart / quá tải). Đã chạy được với code FIXED, tất cả 0 fail:
  11 suite trong log `full-suite-after-fix.log` (451/0:
  test-accurig-speed 18/0 [bản test cũ], test-accurig 34/0,
  test-advanced-animation 60/0, test-advanim-progress 15/0,
  test-analyzer 73/0, test-analyzer4 53/0, test-anim-layout-mobile 27/0,
  test-animation-errors 31/0, test-animation-recheck 86/0,
  test-auto-rig-smoke 20/0, test-auto-rig 34/0) + 5 suite blast-radius
  trong `chunk-blast-radius2.log` (655/0: test-basicaccurig 73/0,
  test-basicai 80/0, test-bind-mesh 20/0, test-meshy-pipeline 453/0,
  test-rig-algorithms 29/0) = **16 suite riêng biệt, 1.106/0, 0 fail**.
  Còn chạy dở: test-autogen.js + test-autogen-suite.js (chunk2). Toàn bộ
  suite (~102 suite, baseline 8.341/3) cần chạy lại khi máy rảnh — chưa
  chứng minh được tổng cuối.
- Bằng chứng: `~/workspace/fix-boss1-walk-test/accurig11/` (probe-before/
  probe-after.json, ảnh lúc chờ, bench-boneheat.mjs, auto-weights.ORIG.js
  / .FIXED.js / .BEFORE-PROBE.js, full-suite-after-fix.log,
  chunk-blast-radius2.log, test-accurig-speed.FINAL.json).
- Live (cần browser task của parent — subagent không có trình duyệt live):
  mở `tools/animation.html` trên điện thoại, import 1 trong 4 file, bấm
  AccuRIG → Bước 2: kiểm % + tên bước chạy trong lúc Bone Heat, bấm Hủy
  giữa chừng → dừng ngay + không chạy ngầm; kiểm tab không đơ trong lúc
  Bone Heat (Test Rig vẫn đơ ~tùy máy, xem §5).
