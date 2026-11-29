# Auto Gen — Video → Animation (nút 1 bấm cho video-mocap)

> **Ngày:** 2026-11-29 · **Repo:** nguyenvu16592bb/Demo-Game3D · **Chưa đẩy GitHub**
> **File mới:** `js/videomocap-autogen.js`, `test/test-videomocap-autogen.js` (+`.json`),
> `docs/TOOLS-ROUND6-VIDEOMOCAP-AUTOGEN.md` (file này)
> **File sửa (tối thiểu):** `tools/animation.html` (1 nút + 1 nút phụ + 1 dòng trạng thái +
> 1 thanh tiến độ), `js/app.js` (1 import + handler + nối dây + biên nhận trong panel M6),
> `js/i18n.js` (key VI+EN cho nút + các bước + thanh tiến độ).
> **Không sửa:** file BasicRig đang làm dở, file Auto Rig vừa đẩy (chỉ đọc/tái dùng).

## Vấn đề

Video-mocap đã có đủ từng bước rời (trích landmark MediaPipe, làm sạch,
rig, cleanup kiểu Rokoko, kiểm tra giống video M6, Auto Gen rig, đo biến dạng)
nhưng user phải làm từng bước tay: trích → xem giống video → retarget →
khóa chân → cắt… Nút này làm hết trong 1 bấm.

## Nút mới

**"Auto Gen — Video → Animation"** (`#btn-videomocap-autogen`, panel video-mocap
trong `tools/animation.html`). Hiện khi:

- user vừa chọn xong video mocap (video đang chờ trích), hoặc
- đã có clip mocap có landmark (chạy lại pipeline trên landmark đã trích,
  không trích lại video).

Bên cạnh có nút **"Trích thường (cách cũ)"** (`#btn-videomocap-extract-now`,
chỉ hiện khi có video đang chờ) — giữ nguyên flow trích cũ với cài đặt tay
(fps/model/smooth/trim trên UI). Chọn video giờ **chỉ stage file** (hiện dòng
"Đã chọn N video: tên (dur s) — bấm Auto Gen…"), không trích ngay như trước.

## Pipeline 9 bước (1 bấm, báo tiến độ + số đo từng bước)

| # | Bước | Tái dùng | Số đo báo ra |
|---|------|----------|--------------|
| 1 | Kiểm tra video | `probeVideoFile` (metadata) | độ dài, fps tự chọn |
| 2 | Trích landmark MediaPipe | `js/mediapipe-capture.js` | số khung, % + ETA thật, model/delegate |
| 3 | Làm sạch | `js/mediapipe-map.js` | khung ngoại lệ đã loại, độ tin cậy |
| 4 | Gắn lên rig | `js/mapping.js` | rig mới (Standard 64) hay dùng rig hiện tại; sửa cổ nếu cần |
| 5 | Cleanup kiểu Rokoko | `js/cleanup-filters.js` | filter nào bật + số giá trị đổi |
| 6 | Tự cắt + loop | `js/clip-edit.js` + `loopCrossfade` | giây cắt 2 đầu, sai số mối nối trước → sau |
| 7 | Kiểm tra biến dạng | `js/testrig-measure.js` | p95/max stretch; FAIL → Auto Gen ≤ 3 vòng |
| 8 | Kiểm tra giống video | cơ chế M6 `js/video-similarity.js` | điểm /100, báo thật, không làm tròn lên |
| 9 | Lưu clip | mục "Mocap của tôi" | tên theo tên video + biên nhận đầy đủ |

### Bước 1 — cài đặt tự chọn

`chooseAutoSettings(durationSec)` (pure, có test): video ngắn (≤ 8s) → 15 fps,
vừa (≤ 20s) → 10 fps, dài (> 20s) → 5 fps; model luôn `'auto'` (trích thử lite
trước, lên full khi GPU nhanh — `chooseModelByProbeMs` trong
`js/videomocap-utils.js`). Không viết lại logic chọn model.

### Bước 4 — rig

- Đã có rig → dùng rig hiện tại.
- Chưa có rig → tự tạo **Standard 64** (đặt lại select profile về `standard64`
  rồi gọi `onGenerateRig` có sẵn); nếu lỗi cổ thì tự sửa cổ bằng
  `js/neck-autofix.js` trước, không dừng chờ user.
- Nhân vật 4 chân / không sửa được cổ → lỗi rõ ràng, dừng pipeline.

### Bước 6 — tự cắt + loop

- Năng lượng chuyển động = thay đổi góc **lớn nhất** giữa 2 khung liên tiếp
  trên mọi track xoay (độ). Ngưỡng mặc định 1,0°/khung: trên jitter sau
  One Euro (~0,1–0,5°), dưới mọi cử động thật (≥ 3°).
- Cắt đầu/cuối đứng yên theo ngưỡng đó; không cắt clip còn < 1s; clip đứng
  yên hoàn toàn thì giữ nguyên.
- Loop liền mạch bằng crossfade 0,5s cuối → tư thế đầu (blend theo đường
  ngắn nhất qua wrap ±180°, nên track qua 180° không bị blend ngược).
- Sai số mối nối = chênh lệch góc lớn nhất (đã wrap) giữa khung đầu/cuối.

### Bước 7 — biến dạng + vòng sửa

Đo p95/max stretch bằng `measureClipPeak` trên rig/skin hiện tại. Nếu FAIL
thì chạy `fixRigWithMocap` (autoGenRig ≤ 3 vòng, giữ vòng nào giống video
nhất) rồi đo lại; biên nhận ghi điểm trước → sau mỗi vòng. Vòng sửa đổi rig
thật (apply như `onAutoGen`), nên điểm giống video ở bước 8 đo trên rig mới.

### Bước 8 — giống video (đo trên clip CUỐI)

Clip đã cắt thì `landmarkFrames` vẫn ở hệ thời gian gốc của video, còn track
clip đã re-base về 0 — `simClipFor` (app.js) cắt + dời landmark theo đúng
khoảng đã trim trước khi gọi `scoreVideoSimilarity`, nếu không điểm sẽ sai
thấp giả. Điểm báo đúng như đo được (FAIL vẫn hiện FAIL).

### Bước 9 — lưu + biên nhận + xuất

Clip mới tên `Video <tên-video> — Auto Gen`, lưu vào "Mocap của tôi" (clip
gốc nếu dùng lại landmark thì giữ nguyên, không ghi đè). Panel M6 dưới thẻ
clip hiện biên nhận: số khung trích được, độ tin cậy, model/delegate, filter
đã dùng, điểm giống video, p95/max biến dạng, số giây đã cắt, sai số mối nối,
số vòng sửa rig (nếu có) + 2 nút xuất: **Xuất GLB clip này**
(`onExportSingleClip`, GLB nhân vật + clip) và **Xuất BVH clip này**
(`onExportMocapBVH`, BVH text theo preset đã chọn).

## Thanh tiến độ (1 thanh chung 0–100%)

Nút phải cho user biết bao giờ xong — toàn bộ pipeline hiện **một thanh
tiến độ chung rõ ràng** trong panel video-mocap (`#videomocap-autogen-progress`):

- **Thanh bar 0–100%** (`#videomocap-autogen-bar`, `role="progressbar"`).
- **Tên bước hiện tại:** "Bước n/9: \<tên bước\>" (`#videomocap-autogen-step`).
- **% tổng** (`#videomocap-autogen-pct`) — chiều rộng bar.
- **% của bước đang chạy** (`#videomocap-autogen-steppct`) — % đo được thật
  trong bước trích; các bước đồng bộ hiện "đang chạy…" rồi nhảy 0% → 100%
  khi xong (không bịa % giữa chừng).
- **Thời gian:** "Đã chạy …" luôn hiện; "Còn ~… (trích landmark)" chỉ hiện
  khi extractor đo được ETA — đó là ETA duy nhất trong cả pipeline, vì
  trích là bước dài duy nhất (phút); các bước sau (giây) chỉ hiện thời gian
  đã chạy, **không bịa ETA**.
- Dòng trạng thái chi tiết (`#videomocap-autogen-status`) vẫn hiện số đo từng
  bước như trước; dòng chi tiết trích (`#mocap-camera-status`) vẫn hiện %,
  tốc độ khung/s, ETA, model/delegate như flow trích cũ.
- **ETA đầu có thể vọt cao rồi hội tụ:** ETA còn lại trong lúc trích là ETA
  do chính extractor đo (tốc độ khung/s từ đầu chạy, gồm cả lúc tải model
  9,4 MB) — đo thật trên trình duyệt 10s video côn: lúc 39s ETA hiện
  "~59 phút", rồi hội tụ dần về "~6 phút" → "~39s" → "~16s" khi trích ổn
  định. Thanh bar chỉ hiển thị lại số đó, không tự làm mượt hay bịa số khác;
  % tổng và % bước thì chính xác trong suốt quá trình.

### Chia % theo bước (hợp đồng, `AUTOGEN_STEPS` trong js/videomocap-autogen.js)

| Bước | Khoảng % | % bước đo được? |
|------|----------|-----------------|
| 1 Kiểm tra video | 0–2% | không (metadata, tức thì) |
| 2 Trích landmark | 2–50% | **có** — frac đo được + ETA của extractor |
| 3 Làm sạch | 50–58% | không (đồng bộ) |
| 4 Gắn rig | 58–64% | không (đồng bộ) |
| 5 Cleanup | 64–72% | không (đồng bộ) |
| 6 Cắt + loop | 72–80% | không (đồng bộ) |
| 7 Kiểm tra biến dạng | 80–88% | không (đồng bộ; số vòng sửa báo sau khi xong) |
| 8 Kiểm tra giống video | 88–95% | không (đồng bộ) |
| 9 Lưu clip | 95–100% | không |

Orchestrator phát 2 sự kiện mỗi bước (`beginStep`/`endStep` qua `onStep`):
bắt đầu bước → bar về % đầu khoảng, bước 0%; xong bước → bar về % cuối
khoảng, bước 100%, kèm số đo thật. Cả 2 sự kiện đều kiểm tra hủy trước và
`await tick()` để bar kịp vẽ trước khi bước đồng bộ chặn main thread.
`% tổng không bao giờ đi lùi, bắt đầu 0% kết thúc 100%, stepIndex chạy 1→9,
elapsedMs không đi lùi` — tất cả đều có test.

### Hủy (mở rộng ra toàn pipeline)

Nút **Hủy trích xuất** (`#btn-mocap-video-cancel`, đã có từ flow trích) hiện
trong suốt quá trình chạy và hủy được ở **mọi bước**, không chỉ bước trích:

- **Đang trích:** abort signal → extractor dừng giữa chừng, giữ frame đã
  trích được (xem dưới).
- **Các bước sau:** hủy được kiểm tra **giữa các bước** (orchestrator kiểm tra
  `signal.aborted` ở đầu mỗi bước). Trong một bước đồng bộ dài (vòng sửa
  rig, đo giống video) nút bấm được ghi nhận và dừng ngay khi bước đó xong —
  không treo, không kẹt.
- **Giữ lại clip nháp nếu đã trích xong:** lỗi `CANCELLED` mang theo
  `partialFrames` + `extraction` (frame đã trích, dù hủy ở bước 2 hay bước
  7); handler lưu thành clip nháp `Video <tên> — Auto Gen (nháp)` trong
  "Mocap của tôi" (toast "Đã lưu clip nháp…"), user chạy lại Auto Gen trên
  clip nháp đó mà không cần trích lại video. Hủy trước khi có frame nào
  (bước 1) thì không lưu gì.
- Sau hủy: thanh bar dừng ở % lúc hủy, dòng trạng thái "Đã hủy Auto Gen —
  không lưu clip." (hoặc toast nháp), trang vẫn phản hồi bình thường.

## Kiểm chứng

### Test Node — `test/test-videomocap-autogen.js` — 52 PASS / 0 FAIL

- Chọn cài đặt tự động: video 30s → 5 fps, 15s → 10 fps, 5s → 15 fps.
- Tự cắt trên track giả (đứng yên 1s 2 đầu → cắt đúng ±0,2s); clip đứng yên
  hoàn toàn thì giữ nguyên.
- Loop crossfade: mối nối 30° → ~0°, giữ nguyên độ dài, đánh dấu `loop`.
- Cleanup filter đổi được track (47 giá trị đổi trên track nhiễu giả).
- Orchestrator với dep giả: 9 bước đúng thứ tự, biên nhận đủ trường, điểm
  giống thấp báo thật (12/100 FAIL, không làm tròn lên); dùng lại landmark
  thì bỏ qua bước trích; biến dạng FAIL → chạy vòng sửa + đo lại.
- Thanh tiến độ: 9 khoảng nối tiếp 0→1; % tổng không đi lùi, 0%→100%;
  stepIndex 1→9; elapsed không đi lùi; bước trích báo frac 0,5 + ETA 120s;
  bước đồng bộ không có ETA giả.
- Hủy: hủy sau khi trích xong → `CANCELLED` kèm đủ 40 frame + extraction
  (đủ để lưu nháp); hủy giữa lúc trích → giữ 12 frame partial của extractor.
- Dữ liệu thật (staff landmarks 240 khung, chỉ đọc): clip build được
  (22 track, 240 khung); trim 0,00s/0,00s (diễn viên cử động từ khung đầu);
  mối nối 119,98° → 0,00° sau crossfade 0,5s.

### Trình duyệt thật (headless Chromium + CDP, mirror three/MediaPipe local)

- Xem `/tmp/videomocap-driver.mjs` (+ `/tmp/videomocap-driver-c.mjs`) và
  `/tmp/videomocap-shots/report.json` (mirror tại `/tmp/videomocap-test2`,
  serve 127.0.0.1:8326/8327). 0 console error trong cả 3 kịch bản.
- Kịch bản A — `nhanvat2_NeckFix.glb` + rig tạo trước → bấm Auto Gen →
  **clip lưu sau 7m37s**: `Video 4e8b33… — Auto Gen`, 9,60s, 22 track,
  97 khung, tin cậy 96%, lite (GPU), 51 khung tĩnh bỏ qua; biên nhận:
  **giống video 0/100 (FAIL)** — sai số trung bình 15,45%, p95 41,15%,
  khung tệ nhất 4,00s, khớp lệch nhất handR (giới hạn mesh chibi-vs-người,
  đã biết từ M6); **biến dạng p95 1,565× / tối đa 7,567×** (đạt, không chạy
  vòng sửa); **cắt 0,4s, mối nối 0°**; nút Xuất GLB/BVH hiện trong panel.
- Kịch bản B — `nhanvat2_1.glb`, chưa có rig (NOT_USABLE, lỗi cổ) → Auto Gen
  **tự sửa cổ + tạo Standard 64 rồi chạy tiếp, clip lưu sau 5m28s** với
  cùng biên nhận (97 khung, 96%, giống video 0/100 FAIL 15,45%/41,15%,
  biến dạng p95 1,516× / tối đa 7,965×, cắt 0,4s, mối nối 0°).
- Kịch bản C — bấm Hủy ở bar 10% (t=54s, bước 2/9) → **dừng sạch**: bar
  dừng ở 11%, không có clip hoàn chỉnh, **clip nháp được lưu**
  (`Video 4e8b33… — Auto Gen (nháp)`, 1,80s, 22 track, 10 fps, có đủ nút
  Trích lại / Kiểm tra giống video để chạy lại Auto Gen mà không trích lại
  video), trang vẫn phản hồi (1+1=2). Lỗi wording tìm được trong test này:
  dòng trạng thái sau khi lưu nháp đã ghi "không lưu clip" dù nháp đã lưu —
  **đã sửa**: giờ hiện đúng thông báo "Đã lưu clip nháp…" (sửa sau khi chạy
  test C, chưa chạy lại trình duyệt cho đúng 1 dòng chữ này; logic lưu nháp
  thì đã kiểm chứng).
- Thanh bar: đơn điệu tăng 0% → 100% ở cả A và B (65 + 51 sự kiện ghi lại);
  nhãn bước chạy 1/9 → 9/9; % bước trong lúc trích bám frac thật (3% →
  96%); thời gian hiện "Đã chạy … · Còn ~… (trích landmark)" trong lúc
  trích, chỉ "Đã chạy …" ở các bước sau.
- Không chồng nút: bounding box ở 1919px (Auto Gen y=1250, Trích thường
  y=1298, nút video y=946 — không giao nhau) và 390px (Auto Gen y=1203,
  Trích thường y=1251, thanh bar y=1323 — xếp chồng dọc, không giao nhau;
  scrollW = clientW = 390, không tràn ngang). Ảnh chụp thanh bar ở 1919px
  và 390px (tab Gói hoạt ảnh) có trong `/tmp/videomocap-shots/` — lưu ý ảnh
  chụp ở đầu cột Gói nên panel video-mocap (ở dưới) không lọt vào khung
  hình; việc bar thấy rõ + không đè nút được kiểm chứng bằng bounding box
  và số đo bar, không phải bằng mắt trên ảnh.

## Giới hạn trung thực

- MediaPipe cần mạng **lần đầu** để tải model 9,4 MB (sau đó cache trong
  Cache Storage; chế độ ẩn danh thì tải lại mỗi lần).
- Không có ngón tay (Pose Landmarker chỉ có 33 landmark), không có xoắn chi.
- Nhân vật chibi khác tỉ lệ người thật nên **điểm giống video có thể thấp**
  dù pipeline chạy đúng — đó là giới hạn mesh, không phải lỗi; điểm báo
  đúng như đo, không giấu.
- Trích vẫn chậm trên máy yếu (giới hạn Landmarker+GPU, không phải code);
  fps 5 + lite + bỏ khung tĩnh chỉ giảm số lần detect.
- Hủy chỉ có hiệu lực **giữa các bước** — một bước đồng bộ dài (vòng sửa
  rig, đo giống video) chạy xong mới dừng; không hủy được giữa chừng một
  bước đồng bộ.
- Chưa thử trên điện thoại thật — mọi số đo tốc độ là SwiftShader (GPU
  phần mềm) trên VM.
- Clip lưu trong phiên làm việc (tải lại trang là mất), như mọi clip mocap.
- FBX không xuất được trong trình duyệt — chỉ GLB (+ BVH text).
