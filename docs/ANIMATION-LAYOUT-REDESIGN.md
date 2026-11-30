# Thiết kế lại màn hình tools/animation.html — 2026-11-30

## File đổi (chỉ trang này, KHÔNG sửa js/app.js, js/i18n.js, css/main.css, index.html)

- `tools/animation.html` — thêm `<link>` tới css mới + thêm `data-rail`/`title`
  cho 9 link nav (để làm cột icon ở 1280px). Không đổi id, handler, nút nào.
- `css/animation-layout.css` (MỚI) — toàn bộ CSS bố cục mới, chỉ override
  rule `body.anim-page`. `css/main.css` là file dùng chung mọi tool nên
  KHÔNG sửa.
- `docs/ANIMATION-LAYOUT-REDESIGN.md` — file này.

## 4 lỗi thật tìm ra khi đo trang cũ (probe trình duyệt thật, trước khi sửa)

| # | Lỗi | Số đo |
|---|---|---|
| 1 | 1280px: cột cố định 240+300+340=880px chỉ còn ~400px cho viewer | viewer 376×320, clip cards xếp 1 cột cao 862px |
| 2 | 1919px: panel "Các bước quy trình" `position: sticky` che vĩnh viễn đáy cột workspace, giấu hàng Phát/Dừng | btn-play <> btn-workflow chồng 77×8px |
| 3 | 390/768px: header là 1 hàng cuộn ngang (scrollWidth 1208 so với viewport 390) — nút "Nhập nhân vật" bị khuất, phải vuốt ngang header mới thấy | headerScrollW=1208 |
| 4 | 390px: toolbar trong viewport wrap 3 hàng, che ~1/3 khung xem (cả đầu nhân vật) | toolbar ~120px trên viewport 320px |

## Cách sửa

- **Desktop ≥1400px:** giữ 4 cột như cũ (240/300/1fr/340), viewer cao hơn:
  `flex: 1 1 440px; min-height: 440px` (cũ 320px; ở 1919 viewer 1015×440,
  aspect 2.31 thay vì 3.17).
- **901–1399px:** nav thu thành cột icon 60px (monogram `data-rail` qua
  `::before`: 3D/PT/MC/RT/LOD/TX/HA/LS/←, label đầy đủ giữ trong DOM +
  tooltip `title`). Ở 1280 workspace = 1280−60−280−320 ≈ 620px (cũ 400px),
  viewer 596×400, aspect 1.49. Toolbar thu gọn (font 12px), ẩn nhãn
  "Navigation: Orbit" (không phải nút).
- **≤900px (portrait):** header `flex-wrap: wrap` thay vì cuộn ngang — mọi
  nút header hiện hết trong 2–3 hàng; `#what-box.open` thành hàng riêng
  trong header thay vì `position: fixed top: 56px`; toolbar 1 hàng cuộn
  ngang (~38px, 12% viewport) thay vì 3 hàng.
- **Workflow panel:** `position: static` trong luồng (cuối cột workspace)
  — không che hàng phát nữa.
- **Giữ nguyên:** hệ thống tab mobile v2 (portrait 1 panel + tab bar dưới;
  landscape ngắn tab + 2 cột), mọi id/handler/nút, logic JS.

## Kiểm chứng trình duyệt thật (headless Chromium): 32/32 PASS, 0 console error

| Cỡ | Tràn ngang | Header | Nút chồng (chỉ nút thật sự hiện) | Viewer | Workflow che Phát? |
|---|---|---|---|---|---|
| 390px | 390=390 | hiện hết, cao 191px | 0/16 nút | 366×320, toolbar 38px (12%) | không |
| 768px | 768=768 | hiện hết, cao 105px | 0/24 nút | 744×320, toolbar 38px (12%) | không |
| 1280px | 1280=1280 | hiện hết | 0/30 nút | 596×400, toolbar 70px (18%) | không |
| 1919px | 1919=1919 | hiện hết | 0/33 nút | 1015×440, toolbar 36px (8%) | không |

- Tab mobile 390px: bấm "Gói hoạt ảnh" → hiện panel packs; "Trạng thái" →
  hiện panel state; "Xem" → quay lại viewer.
- Landscape 844×390: grid 2 cột (280px + 564px), tab bar + workspace đều
  hiện, không tràn.
- Import thật nhanvat2_NeckFix.glb ở 1280px: trạng thái đổi khỏi
  "Character not loaded" → "nhanvat2_NeckFix.glb · 0 joints · 0 skinned
  mesh", 39.753 đỉnh / 52.016 tris, cao 1,00 m, canvas 594×398.
- Test Node toàn cây: **4.421 PASS / 0 FAIL, 50 suite** (giữ nguyên).

## Kiểm tra ảnh mockup — nói thật

Ảnh user gửi là mockup do Gemini tạo, KHÔNG phải chụp trang thật. Đã grep
từng chuỗi trong `tools/animation.html`, `css/main.css`, `js/app.js`,
`js/i18n.js`:

- **KHÔNG tồn tại trong code (0 kết quả, không sửa gì):** "Skeletor",
  "Nicap nhân vật", "Bone x0/x1/x2", "Parameter 0.00" (không có chuỗi
  "Parameter" nào trong code).
- **Có thật trong code, đúng hành vi:** "Character not loaded" là trạng
  thái đúng trước khi nhập nhân vật (i18n key `notLoaded`); trong mockup
  nó hiện cùng lúc với nhân vật trong viewer là mâu thuẫn do AI vẽ —
  trang thật đổi trạng thái ngay khi nhập xong (đã kiểm chứng ở trên).
- Bản làm lại lấy đúng ý đồ trong mockup (4 vùng: nav | thư viện | viewer
  | trạng thái) với chữ và chức năng thật trong code.

## Còn chưa hoàn hảo

- Toolbar ở 1280px wrap 2 hàng (70px, 18% chiều cao viewer) vì 7 nút
  không vừa 1 hàng trong viewer 596px — vẫn hiện đủ nút, chỉ che thêm
  dải trên của khung xem.
- Header ở 390px cao 191px (3 hàng) — xem hết được nhưng chiếm chỗ;
  viewer còn lại ~320px.
- Cột workspace vẫn cuộn dọc trong trang (nội dung dài: clip cards +
  playback + actions + cleanup + workflow) — bản chất trang nhiều nội
  dung; đã kiểm chứng cuộn tới đâu cũng không bị che.
- Chỉ kiểm chứng bằng headless Chromium, chưa thử trên điện thoại thật.
