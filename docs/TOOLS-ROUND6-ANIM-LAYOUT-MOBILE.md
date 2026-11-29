# Layout mobile v2 — trang Animation (tab dọc / 2 cột ngang)

## Vấn đề (đo thật trên bản v1, commit `ad3fa95f`)

Layout v1 (đẩy 2026-11-29) xếp 4 vùng thành 1 cột dọc trên điện thoại, trang
cuộn dài — user báo vẫn thiếu dòng, phải cuộn nhiều mới thấy hết. Đo bằng
headless Chromium + CDP trên bản v1:

| Cỡ | Chiều cao trang | Số màn hình cuộn | Vấn đề |
|---|---|---|---|
| Dọc 390×844 | 1.590px | **1,88** | Header 272px; panel TRẠNG THÁI ở y=951, dưới mép màn hình |
| Ngang 844×390 | 2.014px | **5,16** | GÓI HOẠT ẢNH ở y=1251, cuối cùng |
| Desktop 1280×800 / 1919×998 | — | 1,00 | đã tốt |

## Thiết kế v2

- **Dọc (≤900px, portrait): app shell không cuộn trang.** Header gọn thành
  1 hàng cuộn ngang (57px thay vì 272px). Thanh tab dưới cùng chuyển giữa
  4 vùng — Xem / Gói hoạt ảnh / Trạng thái / Menu — mỗi lần hiện đúng 1 vùng
  đầy màn hình, vùng đó cuộn riêng bên trong. Workflow "Các bước quy trình"
  ghim đáy trong tab Xem (sticky).
- **Ngang (chiều cao ≤500px, landscape): tab + 2 cột.** Cùng hệ tab, nhưng
  nội dung là 2 cột: panel bên (280px: Gói / Trạng thái / Menu) + viewport
  (540px) ngồi cạnh nhau. Dùng fallback tab + 2 cột thay vì 4 cột thật:
  4 cột sẽ để viewport ~350px, Gói ~200px, Trạng thái ~230px, còn nav phải
  viết dọc 9 link × ~34px > 346px chiều cao nội dung — không đọc được.
- **Desktop (rộng VÀ cao): giữ nguyên** 4 cột 240/300/1fr/340, app shell
  100dvh, mỗi cột cuộn riêng.
- Tab nhớ lựa chọn trong `sessionStorage`; tắt JS vẫn hiện tab Xem mặc định
  (body có sẵn `data-mtab="view"`, CSS tự hiện workspace).

## File đổi (text-only, không push)

- `tools/animation.html` — 3 chỗ: `<body data-mtab="view">`, thêm
  `<nav class="mobile-tabbar">` 4 nút sau `.layout`, thêm
  `<script src="../js/anim-mobile-tabs.js">`. Mọi id/hook JS giữ nguyên,
  kể cả nút `#btn-neck-autofix`.
- `css/main.css` — 1 block `.mobile-tabbar { display: none; }` (desktop),
  thay khối `@media (max-width: 900px)` v1 bằng 2 khối mới (mobile shell +
  landscape 2 cột). CSS chung + layout desktop không động.
- `js/anim-mobile-tabs.js` (mới, ~50 dòng) — chỉ bật/tắt
  `body[data-mtab]` + class `.active` + `sessionStorage`. Không động
  `js/app.js` (builder khác đang sửa file đó).
- `js/i18n.js` — thêm 4 key VI + EN: `mtabView` Xem/View,
  `mtabPacks` Gói hoạt ảnh/Animation packs, `mtabState` Trạng thái/Status,
  `mtabNav` Menu/Menu. Chỉ thêm key, không sửa key cũ.
- `test/test-anim-layout-mobile.js` (+ `.json`) — 27 test.

## Số đo sau sửa (headless Chromium + CDP, bản repo đã chép)

| Cỡ | Số màn hình cuộn | Tràn ngang | Ghi chú |
|---|---|---|---|
| Dọc 390×844 | **1,00** | không | Header 57px; tab bar 57px đáy; đúng 1 panel/tab; workflow ghim đáy khi cuộn workspace tới cuối |
| Ngang 844×390 | **1,00** | không | Header 45px; tab Xem: viewport 820×200; tab Gói/Trạng thái/Menu: panel 280px + viewport 540×200 |
| Desktop 1280×800 | **1,00** | không | Tab bar ẩn; 4 cột hiện đủ; viewport 361×320 |
| Desktop 1919×998 | **1,00** | không | Tab bar ẩn; 4 cột hiện đủ; viewport 1000×320 |

Ảnh chụp màn hình đã xem bằng mắt (`/tmp/anim2-*.png` bản nháp và
`/tmp/animfinal-*.png` bản repo đã chép): tab bar rõ, panel đầy đủ, desktop
không đổi.

## Lỗi gặp khi kiểm chứng (đã sửa)

1. **Lần đo đầu đo nhầm server cũ:** server 8323 hóa ra là của builder i18n
   (`/tmp/i18n-test`), port bị trùng nên server 8323 của bản nháp không chạy
   được mà curl vẫn trả 200 từ server kia — số đo lần đầu là layout v1 cũ.
   Sửa: chạy server nháp ở port 8324, đo lại từ đầu.
2. **Tab Gói/Trạng thái/Menu ở landscape giấu luôn workspace:** khối
   landscape chỉ đặt `grid-column: 2` mà quên `display: flex` — khối mobile
   gốc ẩn cả 4 panel, chỉ panel được chọn mới hiện lại. Sửa: gộp
   `{ display: flex; grid-column: 2; }` cho workspace ở 3 tab bên. Test mới
   assert luôn trường hợp này.

## Kiểm chứng

- `node --check` sạch: `js/anim-mobile-tabs.js`, `js/i18n.js`, `js/app.js`.
- Test mới `test-anim-layout-mobile.js`: **27 PASS / 0 FAIL ×2** (markup,
  CSS, i18n 2 ngôn ngữ, app.js không dính logic tab, chạy thật logic tab
  trong vm với document/sessionStorage giả: mặc định Xem, bấm chuyển tab,
  nhớ tab, tab sai về lại Xem).
- Toàn bộ suite: **2.706 PASS / 0 FAIL** (2.679 cũ + 27 mới).
- i18n suite: 48/0 (882 key từ điển).

## Giới hạn / đánh đổi (trung thực)

- Header mobile là hàng cuộn ngang: nút "Nhập nhân vật" nằm ngoài mép phải
  ở 390px, phải kéo ngang header mới thấy (đánh đổi để header chỉ 57px).
- Thẻ workflow ghim đáy che phần dưới cột workspace khi cuộn (đánh đổi cố ý
  từ v1, giữ lại để "workflow luôn thấy được"); cuộn tiếp là thấy nội dung.
- Chưa thử trên điện thoại thật — mới đo bằng Chromium headless trên máy
  này; user cần thử lại trên điện thoại sau khi đẩy.
- Cửa sổ desktop ngắn (cao ≤500px, vd 1600×450) cũng nhận layout mobile
  (tab + 2 cột) thay vì 4 cột desktop — vẫn đầy đủ chức năng, chỉ khác bố cục.
