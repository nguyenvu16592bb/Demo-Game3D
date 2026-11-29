# Thiết kế lại layout trang Animation — Round 6

Chỉ sửa 2 file: `tools/animation.html` + `css/main.css`. Không động vào `js/*`
hay bất kỳ trang tool nào khác. Không đổi id/class/hook JS, không đổi key i18n,
không đổi màu/font/nút — chỉ sửa bố cục (vị trí, kích thước, cuộn, thứ tự).

## 1. Vấn đề user báo

Nhiều cửa sổ bị khuất; "TRẠNG THÁI HIỆN TẠI" chìm xuống dưới cùng. Quan sát
trang thật (desktop 1919×998, chưa tải nhân vật): cột Gói rộng ~1300px, viewport
chỉ còn ~310px, playback + Generate/Apply/Export + "Các bước quy trình" +
"TRẠNG THÁI HIỆN TẠI" đều không thấy; phải cuộn ~3–3,5 màn hình mới thấy hết
tab Rig. Ngoài ra còn thanh cuộn ngang ngay cả ở 1919px.

## 2. Nguyên nhân gốc (đã đọc code)

- `tools/animation.html` có **4 con** trong `.layout` (`nav.side`,
  `aside.packs`, `main.workspace`, `aside.state`) nhưng `css/main.css` chỉ
  định nghĩa **3 cột** `grid-template-columns: 240px 1fr 320px` → `aside.state`
  rớt xuống hàng 2, cột 1 (rộng 240px) ở đáy trang.
- `.layout` chỉ có `min-height`, không có giới hạn chiều cao; các cột
  `overflow-y: auto` không có max-height nên không cuộn riêng được → cả trang
  cuộn chung, nội dung dài ~3,5 màn hình.
- Trang Animation là trang duy nhất trong repo có 4 con trong `.layout`
  (đã kiểm tra toàn bộ `tools/*.html`: các tool khác có 3 con — `div/main/aside`
  hoặc `nav/main/aside`; 3d-viewer, landscape, physics, pipeline,
  testrig-3dlabtools không dùng `.layout`).

## 3. Bố cục mới

### Desktop (> 900px) — app shell full-viewport, 4 cột

- `body.anim-page`: `height: 100dvh`, `display: flex; flex-direction: column;
  overflow: hidden` → không cuộn cả trang. Header giữ nguyên, `flex: none`.
- `.layout.anim-layout`: `flex: 1; min-height: 0`, grid đúng 4 cột
  `240px (nav) | 300px (packs) | minmax(0, 1fr) (workspace) | 340px (state)`.
- Mỗi cột `min-height: 0; min-width: 0; overflow-y: auto; overflow-x: hidden`
  → cuộn riêng trong cột của mình.
- `#viewport`: bỏ height 420px cố định → `flex: 1 1 320px; min-height: 320px`,
  co giãn theo chiều cao còn lại của cột workspace.
- "Các bước quy trình": bọc trong div mới `class="workflow-sticky"` (giữ nguyên
  mọi id bên trong: `#steps`, `#next-label`, `#btn-workflow`),
  `position: sticky; bottom: 0` + nền `var(--panel)` → luôn thấy ở đáy cột
  workspace, không cần cuộn. Khi cuộn cột workspace, playback/actions trượt
  lên phía trên còn workflow vẫn ghim ở đáy (playback vẫn tới được bằng cách
  cuộn — nó trượt qua vùng giữa cột trước khi chui xuống dưới thẻ workflow).

### Mobile (≤ 900px) — 1 cột, cuộn trang bình thường

- Thứ tự: nav ngang ở trên → workspace (viewport, clip, playback, action,
  workflow) → **state** → packs ở cuối. `TRẠNG THÁI HIỆN TẠI` không còn bị
  chôn sau toàn bộ cột Gói. Dùng flex column + `order` (nav 1, workspace 2,
  state 3, packs 4); DOM giữ nguyên thứ tự cũ.
- Workflow `sticky; bottom: 0` theo viewport → ghim ở đáy màn hình khi đang
  xem phần workspace, tự trôi đi khi cuộn xuống state/packs.
- Không tràn ngang ở 390px: `body/layout overflow-x: hidden`, mọi con
  `min-width: 0`; viewport mobile cao 320px.

### Phạm vi ảnh hưởng

- Mọi quy tắc mới đều nằm dưới `body.anim-page` / `.layout.anim-layout`
  (thêm class `anim-page` vào `<body>` và `anim-layout` vào div `.layout`
  của animation.html). Không sửa quy tắc chung nào.
- Đã kiểm tra không vỡ: analyzer.html (3 cột 290/655/320, không cuộn ngang),
  retopology.html (3 cột 240/705/320, không cuộn ngang). Các tool 3 cột khác
  dùng chung `.layout` nhưng không khớp selector mới nên không bị ảnh hưởng;
  3d-viewer/landscape/physics/pipeline/testrig-3dlabtools không dùng `.layout`.

## 4. Kiểm chứng (Chromium headless thật, không đoán)

Đo bằng Chromium headless 1255 + CDP trên bản copy của repo (copy giữ nguyên
HTML/CSS, chỉ trỏ importmap three.js sang file local vì Chrome trong VM không
ra được CDN — repo không bị động vào). Đã đo với nội dung thật đã load
(app.js chạy: 2 pack, 5 clip card).

| Kích thước | Kết quả |
|---|---|
| Desktop 1919×998 | Không cuộn ngang, không cuộn trang (`scrollH = clientH = 998`). 4 cột đúng 240/300/1039/340. `TRẠNG THÁI HIỆN TẠI` thấy ngay (y=85). Workflow ghim đáy cột (cách đáy 12px), vẫn ghim sau khi cuộn cột workspace tới đáy. Viewport 1015×339. Packs/workspace/state cuộn riêng trong cột. |
| Desktop 1280×800 | Không cuộn ngang, không cuộn trang. 4 cột đúng 240/300/400/340. `TRẠNG THÁI HIỆN TẠI` thấy ngay. Workflow ghim đáy (cách đáy 12px). Viewport 361×320 (mức sàn). Workspace cuộn riêng (scrollH 2273 > 731). |
| Mobile 390×844 | Không tràn ngang (`scrollW = clientW = 390`). Thứ tự: nav (y=214) → workspace (y=292) → state (y=2523) → packs (y=2818). Cuộn ~1 màn hình là thấy `TRẠNG THÁI HIỆN TẠI` (pageY 2513 → state ở y=26). Workflow ghim đáy màn hình (cách đáy 0) khi đang xem workspace, tự trôi đi khi cuộn xuống state. Viewport 366×320. |

- Ảnh chụp màn hình đã xem bằng mắt: desktop thấy đủ 4 cột, viewport render
  lưới + trục + toolbar, clip cards, playback/actions, thẻ "Các bước quy trình"
  ghim đáy; mobile cuộn tới state thấy đủ Details/Rig/Validation + TỔNG QUAN
  rồi mới tới GÓI HOẠT ẢNH.
- Toàn bộ test suite cũ: **2,551 PASS / 0 FAIL** (26 suite, chạy 1 lượt).
- `node --check` không áp dụng (không có file JS mới/sửa).

## 5. Cách kiểm tra lại trên trang thật sau khi đẩy

1. Mở `https://nguyenvu16592bb.github.io/Demo-Game3D/tools/animation.html`
   (cần bật GitHub Pages trước — repo hiện chưa bật).
2. Desktop 1280: không cuộn trang mà vẫn thấy đủ header, nav trái, GÓI HOẠT
   ẢNH, viewport, TRẠNG THÁI HIỆN TẠI và "Các bước quy trình" ở đáy cột giữa.
   Đếm số màn hình cuộn để thấy TRẠNG THÁI: phải là 0.
3. Điện thoại 390: trang chỉ cuộn dọc, không tràn ngang; cuộn ~1 màn hình
   qua phần workspace là thấy TRẠNG THÁI HIỆN TẠI, GÓI HOẠT ẢNH nằm sau cùng.
   Trong lúc cuộn phần workspace, "Các bước quy trình" ghim ở đáy màn hình.
4. Tải nhân vật nv2 lên rồi kiểm tra lại: cột packs/workspace dài ra nhưng vẫn
   cuộn riêng trong cột, workflow vẫn ghim đáy.

## 6. Giới hạn trung thực

- Chỉ kiểm tra bằng Chromium headless trên VM, chưa thử trên điện thoại thật
  hay trình duyệt thật. Cần user test lại sau khi đẩy + bật Pages.
- Thẻ workflow ghim đáy sẽ che phần dưới của cột workspace khi cuộn (playback
  trượt xuống dưới thẻ khi cuộn qua) — đây là đánh đổi cố ý theo yêu cầu
  "workflow luôn thấy được".
- Ở 1280px cột workspace chỉ còn 400px nên clip cards xếp 1 cột; ở 1919px
  xếp 4 cột như trước.
- Lỗi 404 favicon.ico trong console là có sẵn từ trước, không liên quan.
