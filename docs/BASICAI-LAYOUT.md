# BASICAI-LAYOUT.md — Thiết kế lại layout tools/basicAI.html (2026-12-01)

Trang Basic AI Studio hiện đủ mọi thứ, không bị khuất — redesign layout, KHÔNG đổi
chức năng, KHÔNG đổi id/handler/chữ/nút.

## Vấn đề trước đây (đo bằng trình duyệt thật, xem `~/workspace/basicai-layout-test/before/AUDIT.md`)

| # | Cỡ | Lỗi | Số đo trước |
|---|----|-----|-------------|
| L1 | ≥901px (1280/1919) | Grid đảo ngược: `#rigbiendang-box` là con trực tiếp của grid `.bai-main` nên auto-placement xếp box vào hàng 1 cột 1, `.bai-stage` rơi vào cột 460px bên phải, `.bai-steps` xuống hàng 2 | @1280: stage x=808 w=460 h=690; steps x=12 y=786 w=784 h=6690. @1919: stage x=1447 w=460; steps w=1423 |
| L2 | ≥901px | Vùng trống dưới `#rigbiendang-box` (hệ quả L1) | 784×577px @1280; 1423×577px @1919 (y=209–786) |
| L3 | 390px | Header cao 180px, 3 hàng, chiếm ~20% viewport | @390: 180px; @768: 162px; @1280/1919: 72px (bình thường) |
| L4 | mọi cỡ | Trang dài 7.322–8.975px; Bước 4 cao ~4.900–5.218px (81 clip mở hết), Bước 5/Export ở y≈7.100–8.500, phải cuộn ~7.000px mới tới nút Xuất | scrollHeight: 8.975px @390; 7.687px @768; 7.488px @1280; 7.322px @1919 |
| L5 | mọi cỡ | Checkbox "Auto Gen" và nhãn "Tích vào Auto Gen" nằm khác dòng trong `#rigbiendang-box` | Quan sát từ ảnh (box h=125, không chồng/cắt theo số đo) |

Đã kiểm và KHÔNG lỗi ngay từ đầu (giữ nguyên): tràn ngang 0px; chồng nút/input 0
(120 button / 117 input-select quét bằng elementFromPoint); chữ/nút bị cắt 0;
stage sticky không che steps (chồng 0 px²); `#bai-progress` khi ép hiện vừa khung
cả 4 cỡ; 81/81 clip render, không nút clip nào chồng lên nút sau list (sửa D2 Wave 2
vẫn có hiệu quả).

Nghi phạm bị bác bỏ: viewport cao cố định 520px KHÔNG cắt nội dung — `#bai-viewport`
chỉ chứa 1 `<canvas>` lấp đầy đúng khung (458×518 trong 460×520 @1280;
scrollH == clientH ở mọi cỡ). Vấn đề thật là viewport hẹp 460px ở desktop do L1.

## Sửa bằng gì

File mới: `css/basicai-layout.css` (đọc sau `css/basicai.css` trong
`tools/basicAI.html`, dòng 9 — đó là thay đổi duy nhất trong file HTML).

- **L1+L2** — `#rigbiendang-box { grid-column: 1 / -1; }` + đặt explicit
  `grid-column`/`grid-row` cho `.bai-stage` (cột 1, hàng 2) và `.bai-steps`
  (cột 2, hàng 2) ở ≥901px. Box chiếm trọn hàng 1, stage về cột trái rộng,
  steps về cột phải 460px.
- **L3** — ≤900px: header padding chặt, `.bai-title` flex 1 1 200px (home +
  title cùng hàng 1), `#bai-status` xuống hàng 2 (flex 1 1 100%).
- **L4** — ≥901px: `.bai-steps` cuộn độc lập trong khung riêng
  (`position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow-y: auto;
  overscroll-behavior: contain; scrollbar-gutter: stable`), stage giữ sticky
  nên viewport/log/progress luôn thấy được. List 81 clip KHÔNG bị bọc lại vào
  `<details>` hay hộp cuộn 260px — đó chính là bug D2 đã sửa, list vẫn mở hết
  như cũ. Mobile (≤900px) giữ luồng thường.
- **L5** — `.rigbiendang-autogen { display: flex; align-items: center; gap: 6px; }`
  (dùng `#rigbiendang-box` để thắng `display: block` trong `<style>` inline của
  trang). Chỉ CSS — nội dung do `js/rigbiendang.js` mount không đổi.
- **Viewport: cố tình giữ nguyên 520px/380px** — audit đã chứng minh không cắt;
  đổi sang aspect-ratio/vh chỉ thêm rủi ro cho resize của three.js mà không có
  lợi ích đo được.

Không động vào: `js/basicai.js` (FREEZE), `css/basicai.css`, `css/main.css`,
`js/app.js`, `js/mapping.js`, `js/viewer.js`, file của coordinator khác.

## Kết quả sau sửa (đo bằng trình duyệt thật, `~/workspace/basicai-layout-test/after/`)

| Cỡ | Tràn ngang | Header | Stage | Steps | Viewport / canvas |
|----|-----------|--------|-------|-------|-------------------|
| 390 | 0px | 116px (trước 180) | x=12 y=268 w=366 h=550 | x=12 y=830 w=366 | 366×380 / canvas 364×378 |
| 768 | 0px | 100px (trước 162) | x=12 y=252 w=744 h=506 | x=12 y=770 w=744 | 744×380 / canvas 742×378 |
| 1280 | 0px | 72px | x=12 y=224 w=784 h=646 | x=808 y=224 w=460 h=876 | 784×520 / canvas 782×518 |
| 1919 | 0px | 72px | x=12 y=224 w=1423 h=646 | x=1447 y=224 w=460 h=876 | 1423×520 / canvas 1421×518 |

- L1 xong: stage trái rộng + steps phải 460px ở 1280/1919 (đo x/w).
- L2 xong: rigBox chiếm trọn hàng 1 (w=1256 @1280 / 1895 @1919), hết vùng trống;
  chiều cao trang desktop còn 1.112px (trước ~7.488px) nhờ cột steps cuộn riêng.
- L3 xong: header 390px 180 → 116px, 768px 162 → 100px, không cắt/chồng.
- L4 xong: Bước 5 tới được bằng cách cuộn cột phải ở desktop (cột steps cao
  876px = khung viewport); mobile vẫn cuộn trang thường (scrollHeight 8.906px
  @390, 7.620px @768 — list 81 clip vẫn mở hết như trước).
- L5 xong (kiểm bằng mắt): checkbox và nhãn "Tích vào Auto Gen" cùng 1 dòng ở
  cả 4 cỡ. Lưu ý: probe đo `sameLine: false` (rect.top của input và text lệch
  vài px do căn baseline) — ảnh chụp cho thấy đã cùng dòng, đó là sai số của
  phép đo, không phải lỗi còn lại.
- Tràn ngang 0px, nút chồng 0, chữ/nút bị cắt 0 ở cả 4 cỡ sau sửa; 81 clip,
  canvas có ở cả 4 cỡ.

Ảnh đã tự xem bằng mắt: `after/after-1280-top.png`, `after-1919-top.png`,
`after-768-top.png`, `after-390-top.png` (đầu trang) + `after-390/768/1280/1919.png`
(full-page). Số đo đầy đủ: `after/probe-report-after.json` (script probe:
`~/workspace/basicai-layout-test/probe.mjs`).

Nhập file thật sau sửa (builder 1, trước khi sửa CSS — layout sau nhập không đổi):
`nhanvat2_Rigged.glb` (3.198.116 B) nhập thành công, "37.637 đỉnh, 50.000 tris,
cao 1.00 m, giữ nguyên 21 xương gốc".

## Test

- `test/test-basicai.js`: **80 PASS / 0 FAIL** (tự chạy lại 2026-12-01;
  profile table basic35 84/100 13/14, standard64 83/100 13/14, advanced133
  90/100 13/14; soidown phát hiện thú 4 chân đúng; neck auto-fix +1024 verts).
- Toàn bộ suite (`~/workspace/animation-redesign-test/run-full-suite.sh`,
  baseline 8.341 PASS / 3 FAIL, 105 suite — các coordinator song song đã thêm
  suite, tổng hiện 155 file test): **KHÔNG LẤY ĐƯỢC TỔNG ĐẦY ĐỦ trong phiên này —
  VM restart 4 lần, giết 4 lần chạy** (lần 1 không kịp ghi log, lần 2 dừng sau
  18 file, lần 3 sống ~4 phút, lần 4 sống ~5 phút). Nguyên nhân sâu: nhiều file
  test chậm theo đồng hồ treo (vd `test-autogen.js` một mình mất 2m50s wall
  mà chỉ 13s CPU — toàn thời gian chờ timer), nên 137 file còn lại cần hàng giờ,
  không xong nổi trong các cửa sổ sống ~4–21 phút. Log tiến độ (ghi từng file
  khi xong, chạy tiếp từ file chưa xong): `~/workspace/basicai-layout-test/full-suite.log`.
  **Kết quả từng phần đã có: 18/155 suite — 764 PASS / 17 FAIL, và cả 17 FAIL
  đều nằm trong 1 file duy nhất `test/test-advanced-animation-glbcases.js`**
  (17 PASS / 17 FAIL; 17 suite còn lại 0 fail). File glbcases mới tạo 04:08
  ngày 2026-12-01, các kỳ vọng thuộc về nhóm khác đang làm dở (xem phân tích
  ở trên) — KHÔNG phải do vòng này. Vòng này chỉ sửa CSS + 1 dòng `<link>`,
  không chạm logic nào các test đó kiểm; suite của chính trang này
  (test-basicai) là 80/0.
- **Giới hạn còn lại (tiếp):** muốn tổng full suite đầy đủ thì chạy lại
  `run-full-suite.sh` (hoặc vòng resume trong log) vào lúc VM ổn định hơn.

## Giới hạn còn lại

- Ảnh viewport có model KHÔNG lấy được (giới hạn VM, không phải lỗi trang):
  chụp sau khi nhập GLB làm chết GPU process headless (WebGL ReadPixels stall).
  Bằng chứng nhập file vẫn đầy đủ bằng số đo (xem AUDIT.md).
- CDN jsdelivr bị chặn trong headless Chromium của VM (curl thì 200) — số đo
  lấy bằng route-intercept sang three 0.160.0 local (đúng version importmap).
  Nếu mạng người dùng chặn CDN thì toàn bộ JS của trang chết — rủi ro ngoài
  layout (lần chạy không-JS: 0 clip, không canvas, 24 console error).
- Mobile vẫn cuộn trang dài ~8.900px để tới Bước 5 (list 81 clip mở hết là
  quyết định D2 có chủ ý — thu gọn list sẽ quay lại bug D2).
- KHÔNG đẩy GitHub (chờ lệnh user). Head remote lúc làm: `237fba8c`.
