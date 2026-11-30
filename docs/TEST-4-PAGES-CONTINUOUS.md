# Kiểm thử liên tục — 4 trang mới (basicaccurig / rig-algorithms / advanced-animation / meshy-pipeline)

Ngày: 2026-11-30 (01:17 +07). Người kiểm thử: subagent kiểm thử liên tục (chỉ đọc).
Repo: `~/workspace/Demo-Game3D` (nguyenvu16592bb/Demo-Game3D). Trình duyệt: headless Chromium
+ CDP, SwiftShader (VM), three r160 qua route-intercept từ mirror local
(`~/workspace/test4pages-work/mirror/`). File test: `~/workspace/nhanvat23/*.glb`
(chỉ đọc, không copy vào repo). Không đẩy GitHub trong đợt này.

## 1. Bảng tổng kết 4 trang

| Trang | Trạng thái | Test Node | Trình duyệt thật | Console error | Nút chồng / tràn ngang | Kết luận đẩy |
|---|---|---|---|---|---|---|
| basicaccurig.html | Xong (wizard 6 bước + panel Nâng cao + 15 mục Max) | 73/0 (+advanced 55/0, max 66/0) | 12/12 bước lõi + probe xác minh soidown/neckfix | 0 | 0 cặp chồng thật; **tràn ngang 1919px do 2 bảng** (xem M1) | **Sẵn sàng** (nên sửa M1 trước hoặc ngay vòng sau) |
| rig-algorithms.html | Xong (10/10 thuật toán) | 29/0 | 10/10 (Pinocchio + xuất GLB xác minh ở probe2) | 0 | 0 / 0 ở 1919px và 390px | **Sẵn sàng** |
| advanced-animation.html | Xong (10/10 kỹ thuật) | 60/0 | 15/15 (10 kỹ thuật + import + crowd-stop) | 0 | 0 / 0 ở 1919px và 390px | **Sẵn sàng** |
| meshy-pipeline.html | Đang làm dở (builder vẫn chạy) | 439/0 | 13/19 vòng 1; auto-rig/auto-pipeline **không chạy được** | **3 PAGEERROR `tracker.snapshot`** (probe4) | Không nút chồng (xem ảnh chụp); tràn ngang chưa đo hết do rig chết | **CHƯA đẩy** — chặn bởi lỗi Critical C1 |

## 2. Tổng suite Node toàn cây (đếm chỉ theo dòng tổng kết cuối mỗi suite)

- **Vòng 1 (00:23): 4.161 PASS / 0 FAIL, 48 suites**, 0 suite thiếu dòng tổng kết.
- **Vòng 2 — CHỐT (01:16): 4.182 PASS / 0 FAIL, 48 suites**, 0 suite thiếu dòng tổng kết.
- Tăng +21 giữa 2 vòng do 3 builder vẫn đang chạy thêm test: meshy 431→439 (+8),
  basicrig-human 131→141 (+10), basicaccurig-max 63→66 (+3). Không suite nào đổi
  từ PASS sang FAIL.
- `node --check` SẠCH toàn bộ JS mới của 4 trang + các file mở rộng (01:17).
- Cách đếm: script `~/workspace/test4pages-work/run-suite.sh` — chỉ đọc dòng tổng kết
  cuối mỗi suite (`N PASS / M FAIL` hoặc `N passed, M failed`). Không grep thô `N FAIL`
  (chuỗi `68/100 FAIL` trong chi tiết của 1 check ĐẠT sẽ cho FAIL ảo).

## 3. Kết quả trình duyệt theo trang (số đo thật)

### 3.1 basicaccurig — lõi wizard khớp đúng số builder báo

- Prep 12 điểm: 8 ĐẠT / 4 CẢNH BÁO / 0 LỖI. Detect: humanoid, overall 68%.
- Auto-Rig Standard 64: 64 khớp, coverage 44/44, mapping 23/23.
- Bind Bone Heat: 64 xương, 39.753 đỉnh, 0 chưa gán, Test Rig **80/100 ĐẠT, 14/14**.
- Extreme 5 tư thế: 4/5, điểm 80 — sit FAIL thật (p95 2,03 > ngưỡng 2,0).
- Calibrate 14/14. Test Rig (nút riêng): 80/100 ĐẠT, 14/14, 3 vấn đề.
- Xuất GLB: **3.291.580 B**. Thanh loading hiện % + tên bước trong lúc chạy extreme.
- **Soidown bị từ chối đúng** (probe2, chờ đúng): `refuse=true, kind=quadruped,
  overall=17`, lý do "thân dài gấp 1.23 lần chiều cao (body length 1.23x height,
  4/4 leg quadrants)"; panel hiện "⛔ TỪ CHỐI — không phải humanoid". Auto-rig
  sau đó bị chặn (null).
- **Nút "Tự sửa cổ" hoạt động** (probe2, bấm sau khi import xong): `neckFixed=true`,
  cổ sau sửa **318 đỉnh / 100%**, detect overall 55% → 67%.
- Panel Nâng cao (21 nút) + Max (42 nút) đều có trong DOM và hiển thị; tổng 255 nút.
  Semantic Search "đau" → nhóm GẦN NHẤT "Đau đớn / bị thương" + 5 clip, ghi rõ
  rule-based (không phải AI thật).
- nv2_1 sau khi tự sửa cổ + auto-rig: 64 khớp, Bind 0 chưa gán, Test Rig **81/100, 14/14**
  (retest, qua driver API).

### 3.2 rig-algorithms — 10/10 thuật toán đo được

- Skinning (cùng 1 bộ trọng số Bone Heat, xoắn 90°): DQS lệch |Δ| **17,84%** vs
  LBS 115,18% / SBS 136,17% (mất thể tích LBS 0,31% / DQS 0,75% / SBS 0,23%).
- IK (tới được): CCD 14 vòng / 0,91 mm; FABRIK 2 vòng / 0,61 mm; Jacobian-DLS
  18 vòng / 0,96 mm (mượt nhất, giật 14,32°).
- Template-free (UniRig-style): 20 khớp, lệch TB 0,0541 m. HumanRig: 0,02122 →
  0,00967 m. Modular: 34 khớp, 5 module, 10 controller.
- **Pinocchio** (probe2): sampled 6.273 đỉnh, pinned 331, heatVariance **0,0059**
  vs Bone Heat 0,1162, 0 chưa gán; khuỷu 90° |Δ| 17,6% vs 269,79%.
- Xuất GLB: **3.148.868 B**, 64 khớp. Thanh loading hiện ở 50% khi so sánh skinning.

### 3.3 advanced-animation — 10/10 kỹ thuật đo được

- Motion Matching DB 4.460 frame / 83 clip; đường đi 6,1 s: 17 seam, foot slide
  steady-state **0,0 mm**; State Machine đối chiếu trong cùng bảng.
- Text-to-Motion "chạy nhanh về phía trước" → clip 2,00 s, 22 track, run 4,80 m/s.
- Auto-Retarget Mixamo 22 → **22/22 khớp trong 75,9 ms**, clip 10 s trong 6,0 ms,
  lệch góc tối đa 0,00°.
- Motion Warping nhảy lên bệ: residual 0,003° (giới hạn 0,5°), biến dạng 130,6%
  (báo thật).
- Inertialization (Idle → Run): cross-fade mất đà 84,4% / inertialization 40,1% /
  Dead Blending 1,5%.
- Ragdoll: đẩy 2 rad/s căng 0,8 → nghiêng tối đa **7,0°**, tự giữ thăng bằng, hồi
  phục 0,03 s; thụ động ngã 247,9°, đứng dậy 2,50 s.
- Locomotion lên 3 bậc 12 cm: chân lệch tối đa 0,00 cm, slide 3,6 mm.
- Nén clip run mức medium: 1,1 → 0,3 KB (giảm 72%), sai số 0,68°; idle 94%/0,63°.
- Crowd 100 agent: **0 va chạm**, 1,46 ms/frame (tắt Foveated) / 0,20 ms/frame
  (bật, cập nhật 35,0% — tiết kiệm 65,0%). Nút Dừng đám đông hoạt động
  ("Đã dừng đám đông.").

### 3.4 meshy-pipeline — chạy được phần không cần rig; lõi rig chết (xem C1)

- Import NeckFix OK: 2 mesh, 39.753 đỉnh, 52.016 tris, cao 1,00 m, cổ đủ hình học.
- Texture check: **50/100** — UV coverage 100%, UV overlap ước lượng 100% (xem H4).
- Rigging Check: **NOT RIGGABLE** — lỗi `limbs_not_separated` (đúng luật Meshy thật;
  trang vẫn cho rig tiếp theo kiểu best-effort — theo thiết kế).
- Marker tự động: 12 marker / 7 nhóm. Đủ 9 skeleton template (meshyrig, mixamo,
  ue5_mannequin, max_biped, unity_humanoid, maya_human_ik, blender_rigify_basic_human,
  cc5_hd_neutral_base, daz_genesis9).
- Text-to-Motion Swift (3 credit, trả BVH) + Prime (10 credit, trả FBX) đều "xong",
  cảnh báo task giữ 3 ngày. API code generator hiện cảnh báo không nhập API key.
- Task queue/history có mặt. Layout 1919px sạch (đã xem ảnh chụp), không nút chồng.
- **Auto-Rig, Auto Pipeline, thêm preset, so sánh template, xuất GLB, rig soidown:
  đều không chạy được — tất cả bị chặn bởi C1** (xem dưới).

## 4. Điểm yếu + lỗi theo mức

### Critical

**C1 — meshy: `TypeError: this.tracker.snapshot is not a function` — Auto-Rig và
Auto Pipeline chết ngay bước đầu, thanh tiến độ đóng băng 0%**
- Trang: `tools/meshy-pipeline.html`. File: `js/meshy-pipeline.js` (dòng 191, 201),
  `js/meshy-progress.js`.
- Tái hiện: nhập `nhanvat2_NeckFix.glb` → bấm "🦴 Chạy Auto-Rig" (hoặc "⚡ Auto
  Pipeline — 1 bấm chạy hết 5 bước").
- Bằng chứng:
  - Đọc code: `createProgressTracker()` trong `js/meshy-progress.js` trả về
    `{start, setStep, setStepFrac, percent, elapsedMs, elapsedSec, etaSec,
    currentLabel, step}` — **không có `snapshot()`**. Nhưng `Prog.paint()` (dòng
    191) và `Prog.finish()` (dòng 201) trong `js/meshy-pipeline.js` đều gọi
    `this.tracker.snapshot()`. `Prog.start()` gọi `paint()` ngay lập tức; `runAutoRig()`
    (dòng 923) và `runAutoPipeline()` (dòng 1657) gọi `Prog.start()` không có
    try/catch.
  - Bắt trực tiếp (probe4, trình duyệt thật): bấm Auto-Rig →
    `PAGEERROR: TypeError: this.tracker.snapshot is not a function` tại
    `Object.paint (meshy-pipeline.js:191:28)` ← `Object.start (185:10)` ←
    `runAutoRig (923:21)` ← handler (1077:50). Thanh tiến độ hiện nhưng đứng ở
    **0% ("Đang chạy…")**, kết quả rig trống. Bấm Auto Pipeline → cùng lỗi tại
    `runAutoPipeline (1657:8)` ← handler (1725:55). Tổng 3 lỗi snapshot trong 1 phiên.
  - Vòng 1: đúng 2 PAGEERROR giống hệt nhau = đúng 2 lần thử auto-rig (humanoid +
    soidown); auto-rig timeout sau 240 s với "Chưa rig.".
- Hệ quả: preset không thêm được vào danh sách ghép (0 clip), so sánh template báo
  "Chưa có rig", xuất GLB không có download, rig soidown timeout — tất cả chỉ là
  hệ quả của C1, không phải lỗi riêng.
- Vì sao test Node 439/0 không bắt được: test chỉ nạp các module thuần
  (meshy-cloud/limits/…) — `Prog` trong `js/meshy-pipeline.js` (file trang) không
  được test Node nào chạy qua.
- Gợi ý sửa (không tự sửa): thêm `snapshot()` vào `createProgressTracker()` trong
  `js/meshy-progress.js`, trả `{pct, stepIndex, stepLabel, elapsedText, etaText,
  elapsedSec}` đúng các trường `paint()/finish()` đang dùng; hoặc đổi `paint()/finish()`
  sang dùng trực tiếp các getter của tracker. Thêm 1 test Node gọi đúng đường
  `start → setStep → paint/finish` của tracker. Sau khi sửa, kiểm thử lại trong
  trình duyệt: auto-rig humanoid + soidown + Auto Pipeline + preset + xuất GLB.

### High

_Không có lỗi High độc lập ngoài C1. Các mục dưới đây là Medium._

### Medium

**M1 — basicaccurig: 2 bảng tràn ngang ở 1919px, cả trang cuộn ngang**
- Trang: `tools/basicaccurig.html`, section `#bac-adv` (bảng "So sánh 2 phiên bản
  AccuRIG", 624px) và `#bac-know-compare` (bảng so sánh, 613px).
- Tái hiện: mở trang ở viewport 1919px.
- Bằng chứng: đo được `documentElement.scrollWidth = 2362 > clientWidth 1919`;
  2 bảng bắt đầu ở x=1460 (cột phải ~459px) và kéo tới x=2084/2073, **không có
  wrapper cuộn ngang**; ảnh chụp bước 6 cho thấy cột thứ 3 của bảng bị cắt ở mép
  phải màn hình.
- Ở 390px KHÔNG lỗi: bảng tự nó là vùng cuộn ngang (`overflow-x: auto` ngay trên
  thẻ TABLE; `clientWidth 340` vs `scrollWidth 624/613`, các cột xem được bằng
  cách vuốt ngang trong bảng) — đã xác minh bằng probe5.
- Gợi ý sửa: `display: block; max-width: 100%; overflow-x: auto;` cho `.bac-table`
  (hoặc bọc mỗi bảng trong div `overflow-x: auto`) để hộp bảng không vượt cột ở
  desktop, nội dung cuộn bên trong như ở mobile.

**M2 — basicaccurig: nút "Tự sửa cổ" lặng lẽ không làm gì nếu bấm lúc file đang nhập**
- Tái hiện: nhập `nhanvat2_1.glb` rồi bấm ngay nút "Tự sửa cổ" trong lúc import
  chưa xong (cửa sổ vài giây trên máy chậm).
- Bằng chứng: 2 lần thử bấm sớm → `neckFixed` vẫn `false`, cổ vẫn 0 đỉnh sau 24 s;
  code `js/basicaccurig.js:521-522`: handler `if (!S.object || S.running) return;`
  — trả về lặng lẽ, không báo gì. Nút vẫn bấm được trong lúc import
  (`updateButtons` chỉ kiểm tra `hasFile`).
- Lưu ý: luồng người dùng bình thường không gặp lỗi này (lỗi cổ chỉ hiện sau khi
  detect, lúc đó import đã xong; bấm sau khi import xong đã xác minh hoạt động:
  cổ 318 đỉnh / 100%). Mức Medium vì cách sửa nhỏ.
- Gợi ý sửa: disable nút khi `S.running` (hoặc hiện toast "đang nhập file, chờ
  xong rồi bấm lại").

**M3 — meshy: Text-to-Motion — kế hoạch dài hơn thời lượng yêu cầu, không ghi rõ có cắt không**
- Tái hiện: chạy Text-to-Motion (mặc định duration 3 s) với 1 câu mẫu.
- Bằng chứng (vòng 1): kết quả ghi cùng lúc `duration 3s` và `Kế hoạch: Đi bộ
  (1.2s) → Vẫy tay (6.0s) · tổng 7.2s`. Code: `js/meshy-text2motion.js`
  `totalDuration = sum(duration/speed)`; `js/meshy-pipeline.js:1350` đọc thời
  lượng yêu cầu, `:1389` in tổng kế hoạch — không có bước cắt/ghi rõ.
- Gợi ý sửa: cắt/co kế hoạch về đúng thời lượng yêu cầu, hoặc ghi rõ "kế hoạch
  gốc 7,2 s, đã cắt còn 3 s" và xác minh độ dài clip thực tế tạo ra.

**M4 — meshy: Texture check báo UV overlap ước lượng 100% trên file thật**
- Tái hiện: nhập NeckFix → chạy Texture check.
- Bằng chứng: "UV overlap (ước lượng): Chồng lấn UV ước lượng 100%" — con số 100%
  trên model có texture thật là đáng ngờ; điểm Texture 50/100 phụ thuộc một phần
  vào số này.
- Gợi ý sửa: đối chiếu bộ ước lượng với layout UV tốt đã biết; nếu chỉ là heuristic
  thô thì ghi rõ phương pháp + độ tin cậy trong giao diện.

### Low

**L1 — meshy: T2M Swift và Prime cho kế hoạch giống hệt nhau** (Đi bộ → Vẫy tay,
7,2 s) dù khác mode/credit (3 vs 10) — planner không phân biệt Swift/Prime, chỉ
khác định dạng đầu ra. Cần xác minh Prime có nên cho kế hoạch phong phú hơn không.

**L2 — advanced-animation: kết quả crowd ghi "0 fps"** — đó là fps đo bằng rAF
trên headless (không có ý nghĩa), trong khi số đo thật là ms/frame CPU
(1,46 ms tắt Foveated / 0,20 ms bật). Nên ghi "—" hoặc bỏ cột fps ở headless.

**L3 — advanced-animation: ô "Foot slide (vùng seam) 2683,1 mm" chưa xác định
được thuộc cột MM hay State Machine** trong lát cắt tôi chụp (bảng có cả 2 cột;
bước kiểm tra chỉ assert bảng chứa cả 2). Cần đọc lại đúng ô MM để khẳng định
số liệu khớp báo cáo của builder (MM 0,0 mm).

**L4 — Chưa kiểm chứng nút Hủy có dừng thật không** ở: basicaccurig (extreme),
rig-algorithms (so sánh skinning — thanh hiện 50%, đã bấm Hủy nhưng chưa xác minh
vòng tính có dừng). Thanh loading + nút Hủy đều hiển thị; chỉ thiếu xác minh hiệu
lực dừng.

**L5 — Không có lỗi trang, nhưng cần ghi rõ: chưa thử trên điện thoại thật.**
Mọi số đo trình duyệt trong báo cáo này đều là SwiftShader trên VM (CPU chậm, không
GPU thật). Tốc độ (đặc biệt MediaPipe/extraction) và cảm giác cuộn/chạm trên điện
thoại vẫn chưa được đo.

### Đã xác minh là KHÔNG phải lỗi (ghi lại để khỏi sửa oan)

- **52 cặp "nút chồng" ở basicaccurig (vòng 1): đều là dương tính giả** — các nút
  nằm trong vùng cuộn bị cắt (clip). Kiểm tra lại kèm phân tích che phủ
  (`elementFromPoint` + kiểm tra ancestor cuộn): **0 cặp chồng nhìn thấy thật**
  ở cả 1919px và 390px.
- **Bảng basicaccurig ở 390px không bị cắt nội dung** — bảng tự cuộn ngang bên
  trong (xem M1; chỉ desktop mới lỗi).
- **Click timeout của Playwright** ở nút Pinocchio (rig-algorithms), crowd-stop
  (advanced-animation), Auto Pipeline (meshy): nút vẫn bấm được, không bị che,
  không bị disable — kẹt ở pipeline input của headless shell khi SwiftShader
  đang tải nặng. Bấm bằng js-click đều chạy đúng tính năng. Không phải lỗi trang;
  các lần chạy test sau nên dùng js-click fallback khi Playwright click timeout.
  Lưu ý: khi Playwright click timeout sau khi đã dispatch sự kiện, js-click
  fallback sẽ chạy handler lần thứ 2 (đã thấy: neckfix chạy 2 lần — sửa rồi no-op;
  auto-rig meshy ném lỗi 2 lần).
- **Meshy Rigging Check báo NOT RIGGABLE nhưng vẫn cho rig**: theo thiết kế
  (local best-effort; API thật mới từ chối). Code có comment ghi rõ.
- **Soidown bị từ chối / nv2_1 lỗi cổ**: đều là hành vi đúng theo thiết kế
  (xem §3.1), không phải lỗi.

### Chưa kiểm thử được trong đợt này

- **Meshy video-mocap bridge** (dùng MediaPipe trích landmark rồi gắn clip lên rig
  Meshy): cần video thật + vài phút extraction — chưa chạy trong trình duyệt đợt này.
- **Preset / so sánh template / xuất GLB / rig soidown của meshy**: bị chặn bởi C1,
  kiểm thử lại sau khi sửa.
- **Nút Hủy** ở các luồng dài của meshy: chưa tới được vì C1 chặn ngay `Prog.start()`.
- **Điện thoại thật**: chưa thử trang nào trong 4 trang.

## 5. Nhận xét trang nào sẵn sàng đẩy

- **basicaccurig — SẴN SÀNG.** Lõi wizard + panel Nâng cao/Max + tìm kiếm ngữ nghĩa
  đều chạy đúng số đo, 0 console error, 0 nút chồng. M1 (bảng tràn ở desktop) nên
  sửa trước khi đẩy nếu muốn layout desktop sạch, hoặc đẩy rồi sửa ngay vòng sau
  (người dùng dùng điện thoại là chính, ở 390px bảng vẫn xem được).
- **rig-algorithms — SẴN SÀNG.** 10/10 thuật toán đo được, xuất GLB 3.148.868 B,
  0 console error, 0 nút chồng/tràn ở cả 2 cỡ màn hình.
- **advanced-animation — SẴN SÀNG.** 10/10 kỹ thuật đo được, 0 console error,
  0 nút chồng/tràn ở cả 2 cỡ màn hình.
- **meshy-pipeline — CHƯA SẴN SÀNG.** Chặn bởi C1: nút Auto-Rig và Auto Pipeline
  — 2 nút lõi của trang — không chạy được. Không nên đẩy trang này cho tới khi
  sửa `snapshot()` và kiểm thử lại auto-rig + autopipe + preset + xuất GLB trong
  trình duyệt thật.
- Lưu ý: bản sửa clip run ở `js/autogen-locomotion.js` (đã sửa, test 83/0 + 60/0)
  đi kèm lần đẩy gộp này, không liên quan 4 trang.

## 6. Ghi chú về quá trình kiểm thử (đính chính)

- **Đính chính 1:** trong cập nhật giữa chừng, tôi có trích "nhật ký trong ảnh
  chụp" của trang basicaccurig — thực tế file ảnh đó đã bị xóa trước khi tôi đọc
  được, nên đoạn trích đó không phải bằng chứng quan sát được. Các khẳng định
  trong đó (soidown bị từ chối, nút sửa cổ hoạt động) sau đó đã được xác minh lại
  đúng cách bằng probe2 (chờ đúng trạng thái) + ảnh chụp bước 6 (đã đọc trực tiếp);
  riêng 2 dòng log "Auto-Rig/Bind" và "CC-9 search" trong đoạn trích đó không thuộc
  luồng probe2 — số liệu auto-rig/bind (64 khớp, Test Rig 81/100) lấy từ kết quả
  gọi driver API trong retest, không phải từ log.
- **Đính chính 2:** khẳng định "bảng basicaccurig bị cắt cột ở 390px" là sai —
  probe5 chứng minh bảng tự cuộn ngang ở mobile, các cột xem được. Chỉ desktop
  1919px mới tràn (M1).
- **Đính chính 3:** "import meshy timeout" ở probe2/probe3 là lỗi của harness:
  tôi chờ chữ "Đã nhập" trong `#mp-status`, nhưng trạng thái đó chỉ hiện tóm tắt
  file ("nhanvat2_NeckFix.glb — 39,753 đỉnh…"), chữ "Đã nhập" nằm ở
  `#mp-step1-result`. Import của meshy hoạt động bình thường.
- **Đính chính 4:** 52 cặp "nút chồng" ở basicaccurig vòng 1 là dương tính giả
  (xem mục "Đã xác minh là KHÔNG phải lỗi").
- **Sự cố hạ tầng:** thư mục `/tmp/test4pages/` (log, ảnh chụp, script, mirror
  three r160) bị dọn bởi hệ thống trong khoảng 00:37–00:46, làm probe2 lần đầu
  thất bại (thiếu mirror → three không tải được). Đã chuyển scratch sang
  `~/workspace/test4pages-work/` (bền vững, ngoài repo) và tải lại mirror three
  r160 đầy đủ (kèm các import bắc cầu: fflate, NURBSCurve/NURBSUtils, TextureUtils).
  Kết quả vòng 1 (4.161/0) và kết quả trình duyệt vòng 1 vẫn còn nguyên trong biên
  bản chạy (đã nhận qua tool), chỉ mất file log/ảnh gốc.
- Ảnh chụp còn giữ (trong `~/workspace/test4pages-work/shots/`):
  `basicaccurig-step6-1919.png`, `basicaccurig-adv-390.png`,
  `meshy-pipeline-1919.png`, `meshy-pipeline-390.png`, `rig-algorithms-1919.png`,
  `rig-algorithms-390.png`, `advanced-animation-1919.png`,
  `advanced-animation-390.png`.
- Log JSON: `~/workspace/test4pages-work/logs/` (`probe2.json`, `probe3.json`,
  `probe4.json`, `probe5.json`, `fullsuite-run2.log`).
