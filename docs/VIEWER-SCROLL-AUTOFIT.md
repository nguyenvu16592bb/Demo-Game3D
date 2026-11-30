# Sửa lỗi viewport: cuộn chuột mất hình + object quá to tự vừa màn hình

User báo 2026-11-30 ~18:25: (1) cuộn chuột trong viewport làm mất hình ảnh;
(2) object nào quá to vượt màn hình thì phải tự động sửa cho vừa.
Bằng chứng: `~/workspace/viewer-scroll-autofit-test/` (driver `driver-repro.mjs`,
driver `driver-verify.mjs`, ảnh trước/sau, `report-*.json`).

## 1. Nguyên nhân đo được (code cũ, commit 73343c6a)

Cả hai viewer đều dùng `OrbitControls` của three r160 mà KHÔNG đặt giới hạn
zoom. Mặc định của OrbitControls (`examples/jsm/controls/OrbitControls.js`
dòng 48–49): `minDistance = 0`, `maxDistance = Infinity`; hàm kẹp
`clampDistance` (dòng 650) chỉ kẹp theo hai giá trị đó nên bán kính zoom
không bị chặn ở đâu cả. Mỗi nấc chuột nhân bán kính với `0.95` (vào) hoặc
`1/0.95` (ra):

- **Cuộn vào:** sau ~40 nấc, camera ở cách tâm ~0,13× khoảng cách ban đầu
  (file FBX 1,8 m: 3,76 m → ~0,5 m) — chui VÀO TRONG mesh. Vật liệu mặc
  định chỉ vẽ mặt ngoài nên nhìn xuyên qua thân, hình "biến mất" thành một
  vệt xanh/nâu mờ. Ảnh: `before-animation-1280-…-in-w40.png`.
- **Cuộn ra:** sau ~60 nấc, camera ở cách tâm ~7× khoảng cách ban đầu
  (~26 m) — nhân vật chỉ còn ~40 px giữa khung hình trống, coi như mất.
  Ảnh: `before-animation-1280-…-out-w60.png`.
- **Đổi cỡ cửa sổ không căn lại:** `Viewer.resize()` chỉ cập nhật
  `renderer.setSize` + `aspect`, không kiểm tra khung hình; sau khi cuộn
  ra xa rồi thu cửa sổ xuống 390 px, nhân vật vẫn bé tí.
  Ảnh: `before-animation-1280-…-resized-390.png`.
- **Fit lúc nhập không tính tỉ lệ khung hình:** `Viewer.fitModel()` cũ đặt
  camera ở `maxDim × (1,2; 0,6; 1,6)` — chỉ theo chiều cao lớn nhất, không
  theo góc ngang. Trên màn hẹp (tỉ lệ < 1) góc ngang hẹp hơn góc dọc nên
  vật rộng bị tràn ngang dù chiều cao vừa. `viewer-exact.js` cũng vậy:
  `fitDistance(size, fov)` chỉ dùng FOV dọc; `resize()` chỉ căn lại
  frustum trực giao, không căn lại camera phối cảnh.

## 2. Cách sửa (chỉ chỉnh camera/góc nhìn — KHÔNG đổi scale thật của model)

Module toán thuần mới `js/viewer-fit.js` (không import three, test Node được):

- `fitDistanceForSphere(radius, vFovDeg, aspect, margin)` — khoảng cách để
  toàn bộ bounding SPHERE lọt trong frustum: `r / sin(min(vHalf, hHalf))`,
  với `hHalf = atan(tan(vHalf) × aspect)` nên màn hẹp tự lùi xa hơn.
- `zoomLimitsFor(radius, fitDistance)` — `min = 0,6 × radius` (camera luôn
  ở ngoài nửa trong của bounding sphere, không chui vào mesh),
  `max = 4 × fitDistance` (ở xa nhất nhân vật vẫn rộng ~9–10°, không
  thành chấm).
- `clampDistance(d, min, max)`, `needsRefit(distance, fitDistance)`,
  `angularDiameterDeg(radius, distance)`.

`js/viewer.js` (viewer dùng chung — animation, blender-addons, basicrig, …):

- `fitModel()` tính bounding sphere thật của model, đặt
  `controls.minDistance/maxDistance` theo `zoomLimitsFor`, căn near/far
  theo tỉ lệ model, giữ nguyên hướng ngắm hiện tại của user (không giật
  về một góc cố định), target = tâm sphere. Nút "Vừa khít mô hình" gọi
  đúng hàm này nên vẫn chạy, và giờ giữ góc ngắm của user.
- `ensureFramed()` — chỉ lùi ra khi khoảng cách hiện tại < khoảng cách fit
  (không bao giờ kéo vào); `resize()` gọi nó sau khi cập nhật aspect nên
  xoay/thu cửa sổ mà vật tràn thì tự lùi cho vừa.
- `tick()` kẹp `controls.target` trong phạm vi `2 × radius` quanh tâm model
  để pan không làm mất target.
- Không chạm `play()/stop()/resetPose()` (sửa biến dạng 2026-11-30) và
  không đổi `js/packs.js`.

`js/viewer-exact.js` (tools/3d-viewer.html):

- `fitModel()`/`applyCamera()` dùng khoảng cách fit theo sphere + aspect
  (thay cho `fitDistance` chỉ theo FOV dọc); đặt `minDistance/maxDistance`
  cho OrbitControls; `resize()` căn lại camera phối cảnh khi tràn.
- Cuộn chuột ở chế độ first-person (đi bộ 0,1 m/nấc, trước đây không giới
  hạn) giờ kẹp trong `[zoomMin, zoomMax]` quanh tâm model.
- Đổi FOV hoặc Fit margin cũng tính lại giới hạn + căn lại khung hình.
- Thêm hook đọc `window.__viewerExact` (camera/controls/state, chỉ đọc)
  để kiểm thử trình duyệt thật — cùng kiểu hook đã có
  `window.__demo3dViewer` (animation.html) và `window.__blenderaddons`.
- `fitDistance()` cũ giữ nguyên (test-viewer-exact.js vẫn pin nó).

## 2b. Chẩn đoán riêng trang blender-addons (không phải lỗi trang)

Hai hiện tượng lạ lúc đo "trước" trên blender-addons đều là LỖI ĐO, không
phải lỗi trang — đã chứng minh bằng probe `probe-blender.json`:

- Ảnh import "chỉ thấy đỉnh mũ + nửa dưới đen": canvas `#ba-viewport`
  nằm ở page y≈766 (chỉ lộ ~134 px trên viewport 900 px); CDP screenshot
  không có `captureBeyondViewport` chỉ trả đúng 134 dòng thật, phần còn
  lại là đen. Buffer canvas 1254×705 khớp đúng CSS (không lệch buffer).
- Wheel "không có tác dụng" (4 lần đo giống hệt nhau): chuột ở tâm canvas
  (viewport y≈1118) nằm NGOÀI viewport nên OrbitControls không nhận wheel.
- Khung hình lúc nhập trên trang này VỐN ỔN: `boneScreenPos` (tọa độ
  viewport) cho Head y=971 → canvas-relative 205, Foot y=1289 → 523
  trong canvas 705 px — thân nằm gọn giữa khung. Ảnh import sau khi cuộn
  canvas vào giữa màn hình cho thấy nhân vật đứng thẳng, đầy đủ, có
  skeleton overlay (`before-blender-…-import.png` bản đã sửa driver).
- Driver đã sửa: `scrollIntoView({block:'center'})` trước mỗi lần đo/cuộn
  + `captureBeyondViewport: true` + clip cộng `scrollX/scrollY` (CDP clip
  tính theo tọa độ trang khi bật captureBeyondViewport).
- Lưu ý ngoài phạm vi (không sửa vòng này — layout thuộc builder khác):
  trang dài 10.348 px, canvas chỉ lộ 134 px lúc mới mở; layout đẩy canvas
  xuống ~107 px sau khi nhập (y 659 → 766).
- blender-addons KHÔNG có nút "Vừa khít mô hình" (chỉ animation.html có
  `#tb-fit` và 3d-viewer có `#vx-btn-fit`); trên trang này auto-fit lúc
  nhập là cơ chế vừa khung duy nhất.

## 3. Kiểm chứng (trình duyệt thật, headless Chromium)

**animation.html, FBX 1,8 m, 1280×900** (`probe-verify3-animation.json`,
`probe-verify4-animation.json` — probe `probe-verify3.mjs` /
`probe-verify4.mjs`, evaluate-only, lưu sau mỗi mốc):

- Lúc nhập: dist **3,600 m**, `minDistance = 0,719`, `maxDistance = 14,400`,
  fov 45°, aspect 1,492, target [0, 0,9, 0]; 41 bones
  (`mixamorigHips`, `mixamorigLeftFoot`, … — tên bone KHÔNG có dấu `:`);
  Head NDC (0, 0,55), Foot_L (0,07, −0,51) → nhân vật cao 1,06/2,0 NDC
  (53% chiều cao khung, lọt trọn, có lề). Ảnh `verify-animation-import.png`
  (15:16): nhân vật đứng trọn khung.
- Cuộn vào 40 nấc: dist **0,719 m = đúng minD** — camera dừng ở giới hạn
  tối thiểu, KHÔNG chui vào trong mesh (trước sửa: 0,320 m, hình mất).
  Ở khoảng cách này nhân vật tất nhiên tràn khung (Head NDC y 3,54) —
  đó là zoom cận đúng nghĩa, không phải mất hình: camera ở vị trí xác
  định, cuộn ra là thấy lại.
- Cuộn ra 30 nấc từ lúc nhập: dist **14,400 m = đúng maxD** (đã lưu,
  `report-verify4-animation.json`); nhân vật còn 0,26/2,0 NDC (13% chiều
  cao khung, Head y 0,13 / Foot y −0,13 — vẫn rõ, không thành chấm).
  Trước sửa: 12,872 m và tiếp tục ra vô hạn, coloured 0,016.
- Đổi cửa sổ xuống 390×700 sau khi đã cuộn ra max: dist giữ 14,4 m,
  nhân vật vẫn lọt khung (charNdcH 0,26) — `ensureFramed()` chỉ lùi ra
  khi tràn, không bao giờ kéo vào tự động (thiết kế có chủ ý: tránh giật
  camera khi user cố tình cuộn ra xa). Nhấn "Vừa khít mô hình" thì dist
  về đúng **3,600 m**, charNdcH 1,06 — nút fit chạy đúng cả ở 390 px.
- 0 page error / 0 console error mới trong cả 2 phiên animation đã lưu.

**3d-viewer.html, FBX 1,8 m, 1280×900** (canvas hẹp, aspect 0,651 —
`verify-viewer3d-import.png`, 15:08; `report-verify4-viewer3d.json`):

- Lúc nhập: dist **4,741 m**, `minD = 0,719`, `maxD = 18,492`, fov 50°,
  target [0, 0,9, 0]. Ảnh cho thấy nhân vật 1,8 m lọt TRỌN khung hẹp:
  sừng trên + chân dưới đều có lề — trước sửa cùng file/cỡ: fit 2,22 m
  (chỉ theo FOV dọc) nên đầu + chân bị cắt.
- Cuộn vào 40 nấc: dist **0,719 m = đúng minD** (không chui vào mesh).
- Cuộn ra 30 nấc từ minD: dist **4,555 m** — gần đúng khoảng cách lúc
  nhập (4,741 m), nhân vật lại lọt khung. (Xem giải thích hệ số wheel
  dưới đây: 0,719 × 1,0635³⁰ = 4,558 ≈ 4,555 đo được.)
- Nút "Vừa khít mô hình": dist về đúng **4,741 m** (bằng lúc nhập);
  maxD sau fit là 18,963 (= 4 × 4,741) trong khi lúc nhập là 18,492
  (= 4 × 4,623) — đường fit lúc nhập và lúc bấm nút tính fit distance
  chênh nhau ~2,5% (không ảnh hưởng khung hình; chỉ là maxD hơi khác).

**Hệ số wheel (đã đọc code OrbitControls r160, khớp mọi số đo):**
`getZoomScale(delta) = 0,95^(|delta|/100)` (devicePixelRatio 1) nên mỗi
nấc Playwright `wheel(0, ±120)` nhân dist với 0,9403 (vào) / 1,0635 (ra):
5 nấc vào từ 3,6 m → 2,65 m (đo 2,646); 40 nấc vào từ 3,6 m → 0,31 m
→ kẹp minD 0,719 (đo 0,719); 30 nấc ra từ 3,6 m → 22,8 m → kẹp maxD
14,4 (đo 14,400); 30 nấc ra từ 0,719 m → 4,558 (đo 4,555).

**blender-addons.html, nv2_Rigged.glb, 1280×900** (`report-verify4-blender.json`
+ `probe-blender-wheel.json` — probe `probe-blender-wheel.mjs`):

- Lúc nhập: canvas 1254×705; Head relY 197, Feet relY 523, spread **326 px**
  (46% chiều cao canvas, căn giữa, tay trong khung) — nhân vật lọt trọn.
- Cuộn vào 5 nấc: spread **445 px** (Head 137, Foot 582) — khớp đúng mô
  hình OrbitControls 326 × 1,0635⁵ = 444 px. Cuộn ra 5 nấc: spread về
  đúng **326 px** (Head 197, Foot 523 — trùng hệt lúc nhập). Wheel chạy
  chính xác và đảo ngược được.
- Kẹp min/max ở 40 nấc trên trang này CHƯA đo trực tiếp: mỗi nấc wheel
  qua CDP mất ~30–40 s (canvas 1254×705 render bằng swiftshader dưới
  tải VM 25–48) nên 40 nấc cần ~20 phút và trình duyệt chết trước khi
  xong (2 lần). Nhưng cơ chế kẹp là cùng code Viewer dùng chung
  (js/viewer.js `fitModel` đặt minD/maxD) đã chứng minh trên animation
  (in40 = minD, out30 = maxD), và từng nấc wheel trên blender khớp đúng
  hệ số — nên kẹp sẽ giữ như nhau; ghi rõ đây là suy luận từ code chung
  + đo từng nấc, không phải đo 40 nấc trực tiếp.
- Trang này KHÔNG có nút "Vừa khít mô hình" (chỉ animation.html và
  3d-viewer có); auto-fit lúc nhập là cơ chế vừa khung duy nhất.

**animation.html 390×700 lúc nhập** (`report-verify4-anim390.json`):

- dist **3,600 m**, minD 0,719, maxD 14,4, aspect 1,145; Head NDC (0, 0,55),
  Foot (0,09, −0,51), charNdcH 1,06 — khung hình Y HỆT lúc nhập ở 1280 px
  (cùng dist 3,6 vì ở cả hai tỉ lệ, FOV dọc 45° vẫn là giới hạn — góc ngang
  chỉ hẹp hơn khi aspect < ~1,0). Nhân vật 1,8 m lọt trọn ở 390 px.

**animation.html lúc nhập ở 768 và 1919 px** (`report-verify5.json`,
probe `probe-verify5.mjs`):

- 768×900: dist 3,6, aspect 2,333, charNdcH 1,06 (Head 0,55 / Foot −0,51).
- 1919×1000: dist 3,6, aspect 2,313, charNdcH 1,06 (Head 0,55 / Foot −0,51).
- Cả 4 cỡ (390/768/1280/1919) đều cho cùng khung hình lúc nhập — canvas
  viewport của trang Hoạt ảnh là panel cao cố định nên FOV dọc luôn là
  giới hạn với model cao 1,8 m; fit distance không đổi là đúng.

**Tổng kết kiểm chứng sau sửa (trình duyệt thật):**

| Trang / file | Lúc nhập | Cuộn vào 40 | Cuộn ra 30 | Đổi cỡ 390 | Nút fit |
|---|---|---|---|---|---|
| animation + FBX 1,8 m | dist 3,6; charNdcH 1,06 | dist 0,719 = minD | dist 14,4 = maxD | vẫn thấy (0,26 NDC) | về 3,6 |
| 3d-viewer + FBX 1,8 m | dist 4,741; lọt khung hẹp | dist 0,719 = minD | dist 4,555 (≈ nhập) | — | về 4,741 |
| blender + nv2_Rigged | spread 326 px, lọt khung | 5 nấc: 445 px (đúng mô hình) | 5 nấc: về 326 px | — | (không có nút) |
| animation 390×700 + FBX 1,8 m | dist 3,6; charNdcH 1,06 | — | — | — | — |

Trước sửa (cùng file/cỡ, `report-repro-before.json`): cuộn vào 40 nấc
dist 0,320 (chui vào mesh, coloured 0,120); cuộn ra 60 nấc dist 12,872
(coloured 0,016, ~40 px); nhập ở 3d-viewer đầu + chân bị cắt (fit 2,22 m);
đổi cỡ 390 không căn lại (dist giữ 12,872, coloured 0,026).

Test Node (chạy lại 2026-11-30 ~16:5x): test-viewer-scroll-autofit **47/0**,
test-idle **16/0**, test-animation-errors **31/0**, test-autogen-suite
**107/0**, test-viewer-exact **243/0** — sửa resetPose 2026-11-30 còn nguyên.
0 page error / 0 console error mới trong các phiên đã lưu.

## 4. Giới hạn / còn mở

- Môi trường kiểm chứng trên VM rất nặng (load 25–48, RAM chỉ còn ~200 MB
  lúc cao điểm): trình duyệt headless chết 6+ lần giữa chừng, VM reboot
  1 lần (15:20), mỗi nấc wheel qua CDP mất tới ~15–40 s (canvas lớn +
  swiftshader). Vì vậy các mốc đo phải chạy bằng probe evaluate-only, lưu
  sau mỗi mốc, chia nhỏ từng phiên; các số dist (evaluate) là căn cứ chính,
  ảnh chỉ để kiểm bằng mắt.
- Wheel 150 ms/nấc trên renderer bận: các nấc vào bị gộp/rơi (driver-run 2:
  in-w20/in-w40 giống hệt import); probe dùng 300 ms/nấc thì wheel vào
  chạy đúng (dist 3,6 → 2,646 sau 5 nấc).
- `ensureFramed()` chỉ lùi ra khi tràn, không bao giờ kéo vào tự động:
  sau khi user cuộn ra maxD rồi thu cửa sổ xuống 390 px, nhân vật vẫn nhỏ
  (13% khung) nhưng lọt khung; muốn vừa lại thì bấm "Vừa khít mô hình".
  Đây là thiết kế có chủ ý (tránh giật camera), không phải lỗi.
- Nút fit lúc nhập và lúc bấm tính fit distance chênh nhau ~2,5% trên
  3d-viewer (maxD 18,492 lúc nhập vs 18,963 lúc bấm; dist fit đều 4,741) —
  không ảnh hưởng khung hình, chỉ là maxD hơi khác.
- Kẹp 40 nấc trên blender-addons chưa đo trực tiếp (mỗi nấc ~30–40 s,
  40 nấc cần ~20 phút, trình duyệt chết trước) — suy luận từ code Viewer
  dùng chung + đo 5 nấc khớp đúng hệ số; cần đo lại khi VM rảnh hơn.
- Chưa kiểm file nhanvat3_1.glb (1,0 m, mesh-only) bằng trình duyệt thật
  trong vòng này — chỉ kiểm FBX 1,8 m và nv2_Rigged.glb; logic fit theo
  bounding sphere nên file 1,0 m sẽ fit ở khoảng cách tỉ lệ (test Node
  47/0 bao phủ toán fit).
- Không đẩy GitHub (theo lệnh nhiệm vụ); chưa kiểm trên điện thoại thật.
