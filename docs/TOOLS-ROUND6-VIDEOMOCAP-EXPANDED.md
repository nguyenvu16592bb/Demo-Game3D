# Mở rộng mocap từ video (MediaPipe) — M6 tối đa

Ngày: 2026-11-29. Trang: `tools/animation.html`, mục "Mocap của tôi" →
"Mocap từ video (MediaPipe)". Code: `js/mediapipe-capture.js`
(trình duyệt), `js/mediapipe-map.js` (landmark → clip, thuần),
`js/videomocap-utils.js` (helper thuần), `js/app.js` (UI + hàng đợi),
`tools/animation.html` + `js/i18n.js` (nhãn, 2 ngôn ngữ).
Test: `test/test-videomocap-expanded.js` (36 PASS ×2) + kiểm thử trình
duyệt thật `/tmp/repro-videomocap2.js` (mirror local, xem §5).

## 1. Vấn đề gốc (kiểm thử thật 2026-11-29)

Video staff thật 10 giây (Thập Bát Côn, 240 frame, 1280×720, 24 fps)
trích ĐƯỢC trong trình duyệt thật (headless Chromium + SwiftShader,
mirror local three.js + tasks-vision 1.2.3 + pose_landmarker_full) —
Landmarker GPU chạy, 0 exception, không lỗi `cannot load video file` —
nhưng CỰC CHẬM: **0% → 57% mất ~317 giây (~1 frame / 7 giây ở 15 fps,
video 10 giây cần ~17 phút)**, trong khi giao diện chỉ hiện mỗi con số
% trơ trọi: không ETA, không nút hủy, delegate GPU cứng không fallback
CPU, seek không timeout, lỗi chỉ báo chung chung `cannot load video
file`. Trên điện thoại người dùng nhìn % gần như đứng yên nên kết luận
"MediaPipe không load được video". Bản mở rộng này sửa đúng các điểm đó.

## 2. Độ tin cậy

- **Fallback delegate GPU → CPU.** Tạo Landmarker thử GPU trước,
  lỗi thì thử CPU (mỗi lần thử giới hạn 60 giây, không treo). Tên
  delegate thực tế dùng được hiện trong trạng thái và ghi trên thẻ clip.
- **Tải model có tiến độ + thử lại + cache.** Model `.task` tải bằng
  `fetch` có đọc `%` theo `content-length`, thử lại tối đa 3 lần (chờ
  1/2/3 giây), lưu vào Cache Storage (`mediapipe-pose-models`) — lần
  sau chạy lại không tải lại. Không có Cache Storage (chế độ riêng tư,
  context không bảo mật) thì tải lại mỗi lần, vẫn chạy được.
- **Kiểm tra giải mã sớm.** Video phải chứng minh đọc được metadata
  và seek được frame đầu TIÊN TRƯỚC KHI tải model ~9 MB — trước đây
  codec hỏng chỉ lộ ra sau khi tải xong, nhìn như lỗi MediaPipe.
- **Seek timeout + thử lại.** Mỗi lần seek giới hạn 10 giây, thử lại
  1 lần rồi bỏ qua frame đó và đếm vào `seekFailed` — không bao giờ
  treo cả quá trình vì một frame kẹt. Seek frame đầu lỗi thì dừng luôn
  (video không đọc được, không phải lỗi MediaPipe).
- **Lỗi phân loại, có mã.** `js/videomocap-utils.js` →
  `classifyVideoError`: `VIDEO_DECODE` (codec/container không hỗ trợ
  hoặc file hỏng — gợi ý xuất lại MP4 H.264), `MODEL_LOAD` (tải model
  lỗi sau 3 lần), `WASM_LOAD` (runtime tasks-vision lỗi), `WEBGL_UNAVAILABLE`
  (cả GPU lẫn CPU đều lỗi), `NO_POSE` (không thấy người), `SEEK_TIMEOUT`,
  `NETWORK`, `CANCELLED`, `UNKNOWN`. Giao diện hiện câu tiếng Việt/tiếng
  Anh tương ứng (`videomocap.err.*`), không còn câu chung chung.
- **Nút Hủy trích xuất.** Dừng vòng seek; các frame đã trích được (≥ 2)
  được lưu thành clip **nháp** (tên + "nháp") thay vì mất trắng; < 2
  frame thì chỉ báo đã hủy.

## 3. Tốc độ + lựa chọn (mặc định cho máy yếu)

| Cài đặt | Lựa chọn | Mặc định | Ghi chú |
|---|---|---|---|
| Tốc độ trích (fps) | 5 / 10 / 15 / 24 | **10** | 15 fps tốn ~50% số lần detect so với 10 fps mà chuyển động 10 fps đã bắt đủ; 24 fps chỉ đáng trên GPU khỏe |
| Model | Tự động / Lite / Full / Heavy | **Tự động** | Tự động: thử frame đầu bằng lite, đo thời gian detect — < 120 ms thì nâng lên full, ≥ 120 ms giữ lite (SwiftShader ~7.000 ms → lite). Lite ~5,5 MB, Full ~9 MB, Heavy ~29 MB (chỉ để chọn, không bao giờ mặc định) |
| Làm mượt | One Euro / Trung bình 3 khung / Không | **One Euro** | Xem §4 |
| Bỏ qua khung tĩnh | bật / tắt | **bật** | So sánh ảnh thu nhỏ 64×36: khung gần như không đổi thì dùng lại landmark khung trước, khỏi mất một lần detect (~7 giây trên máy yếu). Ngưỡng chênh lệch trung bình 2,0/255 |

Tiến độ hiện chi tiết thay vì chỉ %: `file · x/y khung ·
tốc độ khung/giây · còn ~Ns · model (delegate) · bỏ qua N khung tĩnh ·
lỗi seek N`, cộng thêm `%` khi đang tải model. ETA tính từ tốc độ
thực tế (`estimateEta`), chưa có frame nào xong thì không bịa ETA.

## 4. Chất lượng clip

- **One Euro** (Casiez et al., CHI 2012; `minCutoff 1,0 Hz`,
  `beta 0,02`, `dCutoff 1,0 Hz`): thích ứng theo tốc độ — chuyển động
  chậm được làm mượt mạnh, cú vung gậy nhanh đi qua gần như nguyên vẹn.
  Số đo thật trên 240 frame landmark video staff (xem
  `test/test-videomocap-expanded.json`): độ giật trung bình (độ/khung,
  khớp tay trái/phải): **thô 5,878 — trung bình trượt 5,29 — One Euro
  5,37**. One Euro ngang với trung bình trượt về độ mượt nhưng giữ được
  cú đánh nhanh hơn (test bước nhảy: One Euro đi qua nhanh hơn trung
  bình trượt có nhân quả 5,27 so với 3,33, hội tụ, không vượt quá).
- **Loại frame ngoại lệ** (`rejectOutlierFrames`, ngưỡng mặc định
  0,25 m): frame nào nhảy khỏi CẢ HAI khung kề trong khi 2 khung kề
  đồng ý với nhau thì bị loại trước khi dựng clip — bắt được cú nhảy
  1 frame của detector (+0,5 m), không loại chuyển động nhanh liên tục
  (vung gậy: mọi frame đều dịch, khung kề không đồng ý → giữ hết).
  Trên video staff thật: **0/240 frame bị loại** (detector ổn định).
  Frame bị loại được ghi trên clip (`outlierDropped`), không lặng lẽ.
- **Foot Lock** vẫn hoạt động: checkbox trong trình sửa clip tắt độ
  nhún dọc của hông khi phát (chân vẫn có thể trượt ngang — giữ chân
  cố định thật cần IK, clip 7-key không có IK; ghi rõ trong ghi chú).
- **Thẻ clip hiện biên nhận trích xuất**: confidence trung bình % ·
  số khung tĩnh đã bỏ qua · số ngoại lệ đã loại · model (delegate)
  thực tế dùng. Frame độ tin cậy thấp (< 0,5) vẫn giữ (không làm vỡ
  trục thời gian) và được đếm trong cảnh báo.

## 5. Quy trình

- **Nhập nhiều video cùng lúc**: input `multiple`, trích tuần tự từng
  file trong hàng đợi (`[1/3] tên…`), cuối cùng báo `Đã trích N video;
  không trích được: …` nếu có file lỗi — một file lỗi không dừng cả
  hàng đợi (trừ khi user bấm Hủy).
- **Trích lại với cài đặt khác**: nút trên thẻ clip video (chỉ khi
  còn giữ `File` gốc trong phiên). Trích lại dùng đúng cài đặt UI hiện
  tại (fps/model/làm mượt/trim), clip GIỮ NGUYÊN id + tên + videoURL
  nên chế độ xem song song M6 vẫn hoạt động; kết quả kiểm tra giống
  video + retarget cũ bị xóa vì đo trên bản trích cũ.
- **Kiểm tra giống video (M6)** chạy được trên clip trích lại (cần
  `landmarkFrames` — clip trích lại vẫn giữ landmark thô). Trim video
  (Từ giây / đến giây) vẫn hoạt động, clip tính từ 0 tại điểm bắt đầu.

## 6. Kiểm thử

- **Node** — `test/test-videomocap-expanded.js`: **36 PASS / 0 FAIL,
  chạy ×2**. Bao phủ: chọn model theo probe (50 ms → full, 120 ms →
  lite, NaN → lite), phân loại 9 loại lỗi, frame-diff/bỏ qua khung
  tĩnh, ETA (10/100 trong 7 giây → ~63 giây còn lại; chưa xong → ETA
  null, không bịa 0 giây), timeout seek (~50 ms), One Euro (hằng số
  giữ nguyên, bước nhảy nhanh hơn trung bình có nhân quả, độ giật
  giảm), loại ngoại lệ (glitch 1 frame bị loại, vung nhanh liên tục
  không bị loại, < 3 frame không xét), `landmarksToClip` với các tùy
  chọn mới (mặc định cũ không đổi), và dữ liệu thật video staff 240
  frame (loại 0 ngoại lệ; cả 3 chế độ làm mượt đều ra clip 240 frame /
  22 track; One Euro 5,37°/khung so với thô 5,88°).
- **Trình duyệt thật** — `/tmp/repro-videomocap2.js` (mirror local
  `/tmp/videomocap-test`, server 127.0.0.1:8322 — đồng bộ bằng
  `/tmp/sync-mirror.sh`; Chrome trên máy này không có mạng nên phải
  dùng mirror). Video staff thật 10 giây, fps=5, model lite, One Euro,
  bỏ qua khung tĩnh bật:
  - **Pha 1 (trích cả video): THÀNH CÔNG — 123 giây** cho 51/51 khung
    (so với ~17 phút ở 15 fps + model full trước khi mở rộng), 14
    khung tĩnh được bỏ qua, 0 lỗi seek, confidence trung bình 97%.
    Clip lưu kèm biên nhận trên thẻ: `confidence 97% · bỏ qua 14 khung
    tĩnh · loại 0 ngoại lệ · model lite (GPU)`. Tiến độ chi tiết hoạt
    động: `x/51 khung · 0,4 khung/s · còn ~Ns · lite (GPU)` — ETA đếm
    ngược thật (lúc đầu ước ~1.045 giây ở khung 1 rồi hội tụ về ~2
    giây ở cuối; ước lượng sớm nhiễu là bình thường vì tốc độ đo trên
    quá ít mẫu).
  - Model lite đã vào Cache Storage (`mediapipe-pose-models`) — lần
    chạy sau không tải lại.
  - Nút "Trích lại với cài đặt khác" và "Kiểm tra giống video" hiện
    trên thẻ clip.
  - **Pha 2 (trích lần 2 trong cùng phiên rồi Hủy): ĐÃ SỬA VÀ KIỂM
    CHỨNG LẠI (chạy lại repro sau khi sửa lỗi timestamp).** Lần trích
    thứ 2 chạy bình thường (không còn lỗi timestamp), nút Hủy hiện
    trong lúc chạy, bấm Hủy → lưu clip nháp từ các frame đã trích
    được: toast `Đã lưu clip nháp "Video … (nháp)" từ các frame trích
    được trước khi hủy`, 2 thẻ clip trong thư viện (bản đủ + bản nháp).
  - **Pha 3:** Foot Lock có trong trình sửa clip (`footLock: true`,
    nhãn `Foot Lock (giữ chân đứng yên)`), nút "Kiểm tra giống video"
    có trên thẻ clip, model lite đã vào Cache Storage.

## 7. Giới hạn còn lại (trung thực)

- Trích vẫn chậm trên máy yếu: tốc độ detect là giới hạn của
  Landmarker + GPU, không phải của code — fps 5 + model lite + bỏ qua
  khung tĩnh chỉ giảm số lần detect, không làm một lần detect nhanh hơn.
  Video 10 giây ở 5 fps trên SwiftShader vẫn mất nhiều phút.
- Lite kém chính xác hơn full một chút; heavy chính xác hơn full một
  chút nhưng tải ~29 MB và chậm ~3,3 lần — chỉ nên dùng khi cần.
- Tay/ngón tay vẫn không có: Pose Landmarker chỉ có 33 landmark cơ
  thể, không có ngón tay chi tiết.
- Cần video toàn thân + ánh sáng tốt + camera đứng yên + quay mặt về
  camera; người quay lưng hoặc ra khỏi khung sẽ mất pose ở các frame đó.
- Model cache dùng Cache Storage — chế độ riêng tư / context không bảo
  mật thì mỗi lần chạy tải lại model.
- Chưa thử trên điện thoại thật — số đo tốc độ trên là SwiftShader
  (GPU phần mềm); GPU thật trên điện thoại nhanh hơn nhiều nhưng chưa đo.

## 8. Lỗi tìm được khi kiểm thử và cách sửa

1. **Trích lần 2 trong cùng phiên chết ngay frame đầu (NGHIÊM TRỌNG,
   đã sửa).** Nguyên nhân: `detectForVideo` đòi timestamp tăng dần
   trong suốt vòng đời của một landmarker; landmarker được cache theo
   model, nhưng mỗi lần trích lại đếm `ts` từ 0 → lần 2 nhận timestamp
   1000 trong khi landmarker đã thấy tới 37001 (runtime tự nhân ms
   thành µs). Sửa: một bộ đếm chung cho cả module
   (`nextDetectTimestamp` trong `js/videomocap-utils.js`), dùng cho cả
   trích video lẫn quay camera, không bao giờ reset. Test hồi quy trong
   `test-videomocap-expanded.js` (§9): bộ đếm tăng nghiêm ngặt qua 2
   lần chạy mô phỏng. Kiểm thử trình duyệt lại sau khi sửa: lần trích
   thứ 2 chạy bình thường, nút Hủy hiện trong lúc chạy, bấm Hủy lưu
   được clip nháp (pha 2 của repro, 2 thẻ clip).
2. **Lỗi timestamp bị phân loại sai thành lỗi tải WASM (đã sửa).**
   Stack trace của MediaPipe chứa đường dẫn `pursuit/wasm/…` nên mẫu
   `/wasm/i` nhận nhầm thành `WASM_LOAD` và giao diện báo "không tải
   được runtime — kiểm tra mạng", sai hoàn toàn nguyên nhân. Sửa: mẫu
   WASM thu hẹp thành `vision_bundle|FilesetResolver|forVisionTasks|
   vision_wasm`; thêm mã `TIMESTAMP` (kiểm tra trước mẫu WASM) với
   thông báo "tải lại trang rồi trích lại". Test: thông báo timestamp
   thật (+ đường dẫn wasm trong trace) → `TIMESTAMP`, lỗi fetch
   `vision_wasm_internal.wasm` thật → `WASM_LOAD`.
3. **Foot Lock khó tìm (đã sửa).** Checkbox chỉ có trong panel kết quả
   M6 (sau khi chạy "Kiểm tra giống video"), trình sửa clip không có.
   Sửa: thêm cùng checkbox vào `buildMocapEditor` trong `js/app.js`
   (cùng hành vi bật/tắt `c.footLock` + vẽ lại thư viện). Repro pha 3
   kiểm tra đúng chỗ này.
