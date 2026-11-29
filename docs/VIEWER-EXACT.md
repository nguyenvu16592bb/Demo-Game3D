# Trình xem 3D "exact" — re-implementation theo file đã lưu

- Ngày: 2026-11-29. Ban đầu build thành file mới (`tools/3d-viewer-exact.html`,
  `css/viewer-exact.css`, `js/viewer-exact.js`, `test/test-viewer-exact.js`,
  `docs/VIEWER-EXACT.md` + `test/test-viewer-exact.json` do harness ghi ra).
- **2026-11-29 ~08:11 +07 — user chọn "Thay trang xem cũ bằng bản exact":** bản exact
  ĐÃ THAY THẾ `tools/3d-viewer.html` (nội dung = bản exact, tự link `3d-viewer.html`);
  `tools/3d-viewer-exact.html` và `js/viewer-app.js` đã xóa. `js/viewer.js` GIỮ LẠI
  (engine dùng chung cho Animation/Analyzer/Cleaner/LOD/Texture/Retopology).
  Harness `test/test-viewer-exact.js` nay đọc `tools/3d-viewer.html`. KHÔNG đẩy GitHub yet.
  Vòng 4 (i18n M5) sẽ làm dịch EN trên trang Viewer mới này thay vì trang cũ.

## File RAR chứa gì

User gửi `Tr_nh_xem_3D_tr_c_tuy_n.rar` (trang 3D Viewer của 3DLabTools lưu
dạng complete webpage). Đã giải nén, chỉ đọc, tại `~/workspace/viewer-ref/`:

- `viewer-saved.html` (237 KB): shell Next.js — toàn bộ UI render bằng JS
  phía client, nhưng toàn bộ text hiển thị của trang (213 dòng) vẫn có trong
  file: header, nav, panel Cảnh, trạng thái trống, toolbar, dải Hoạt ảnh,
  panel Mô hình. Toàn bộ nhãn trong trang mới đều lấy từ danh sách này.
- `viewer-saved_files/` (42 file): JS chunk Next.js + 4 file CSS + logo
  `logo-3dlabtools-v5-32.webp`. Chỉ dùng để đọc token màu từ
  `24a30dfadca527dd.css` (`:root` dark theme) và `646f51b99b955bc6.css`
  (111 KB, Tailwind). **Không copy bất kỳ đoạn JS chunk, file CSS, ảnh hay
  markup nào vào repo. Không copy logo webp** — logo trong trang mới là
  chữ "3DLabTools" dạng text thường. Không đưa file nào trong `viewer-ref`
  vào repo.

## Token thiết kế đã đọc (viết lại bằng giá trị của mình)

Dark theme, `color-scheme: dark`: nền `#0b1020`, workspace `#080b0f`,
surface `#151b30` / `#0f141a` / `#1b232c`, chữ `#f4f7ff`, chữ mờ `#a6b1cb`,
chữ nhạt `#8e9bb9`, viền `#2d3857`, accent cyan `#29c9e7` (hover `#4fd4ee`),
phụ tím `#9749f0`, success `#00bf74`, warning `#e5b647`, danger `#e45d5d`.
Panel rộng 300px, header 64px, bo góc panel 12px / control 8px / compact 6px.
Font: system-ui stack (site gốc dùng Inter Vietnam; trang mới dùng
`ui-sans-serif, system-ui, …` để không phụ thuộc font ngoài).
Class CSS riêng tiền tố `vx-`; không dùng class hay rule nào của file gốc.

## Đối chiếu nhãn / control với file đã lưu

Khớp toàn bộ (test `test-viewer-exact.js` assert từng nhãn, 241 assert):

| Khu vực | Khớp |
|---|---|
| Header | 3DLabTools (text), "Trình xem 3D", "Công cụ này làm gì" + dialog 7 tính năng, trạng thái "Chưa tải mô hình", Import Model, "Mô hình của tôi", Lưu, Tải lên, Tài khoản |
| Nav trái | Trình xem, Phân tích, Làm sạch, Retopology, LOD, Texture, Hoạt ảnh, Cảnh quan (link tới các trang đã có trong repo) |
| Panel Cảnh | Camera cài sẵn 7 hướng; Tự xoay / Lưới / Trục / Bóng đổ; Phối cảnh / Chiếu trực giao; FOV slider 20–120° mặc định 50°; "Vừa khít mô hình" / "Vừa khít vùng chọn"; Nâng cao (Gần 0.01, Xa 1000, Thu phóng 1.00, Lề 1.15×); Đổ bóng Mượt/Phẳng/Khung dây; Nền Tối/Sáng/Trong suốt; Độ phơi sáng 1.0 (0.2–3); Đèn chính (3.0) + Nâng cao (phụ/viền/môi trường/nhiệt độ màu); Chú thích (+) |
| Viewport trống | "Chưa tải mô hình", mô tả, "Nhập mô hình", "Mở từ Tài nguyên", "GLB · glTF · FBX · Tệp cục bộ nằm lại trong trình duyệt của bạn", "Cài đặt cảnh" |
| Toolbar | Quay quanh, Góc nhìn thứ nhất, Góc nhìn thứ ba, Chụp ảnh màn hình, Toàn màn hình; gợi ý "Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển" |
| Dải Hoạt ảnh | "Hoạt ảnh", số clip (0 khi trống), "Không có hoạt ảnh" / "Mô hình này không có đoạn hoạt ảnh nào."; khi có clip: danh sách clip + Phát/Tạm dừng + timeline + Lặp lại + tốc độ 0.25–2× |
| Panel Mô hình | "Chưa tải mô hình.", "Chọn một đối tượng để kiểm tra", cây phân cấp, "Thuộc tính mô hình", "Căn giữa mô hình", "Đặt xuống mặt đất", "Kích thước", "Không có kích thước", "Đơn vị" mét (m), "Tải xuống" |

## Chức năng (Three.js r160 qua CDN, code mới)

- Import GLB/glTF/FBX local-only (file input + drag-drop; file không rời trình duyệt).
- Cây phân cấp scene + chọn object (BoxHelper + thuộc tính: tên, loại, vị trí, xoay, tỉ lệ, tris/đỉnh).
- Căn giữa / Đặt xuống mặt đất; kích thước theo mét (đổi đơn vị m/cm/mm); Tải xuống GLB gốc.
- Camera preset 7 hướng, orbit, Vừa khít mô hình / vùng chọn, FOV 20–120°, Lưới/Trục/Bóng đổ, Phối cảnh/Chiếu trực giao, đổ bóng Mượt/Phẳng/Khung dây, nền Tối/Sáng/Trong suốt, exposure 0.2–3, đèn chính 3.0 (+ phụ/viền/môi trường/nhiệt độ màu ở Nâng cao).
- Chú thích: bấm "+" rồi bấm vào mô hình để đặt marker đánh số, liệt kê + xóa + bấm để focus.
- Hoạt ảnh: AnimationMixer, danh sách clip, Phát/Tạm dừng, timeline scrub, Lặp lại, tốc độ.
- Chụp ảnh màn hình (render đồng bộ rồi toBlob → PNG), Toàn màn hình.
- Góc nhìn thứ nhất (kéo để nhìn quanh, cuộn tiến/lùi) / thứ ba (quay quanh mô hình).
- "Mô hình của tôi" → báo "Please log in again" (không làm login, như vòng 1). Lưu / Tải lên / Tài khoản → toast thành thật là cần đăng nhập, không giả vờ hoạt động.
- Mọi control cần model đều `disabled` khi chưa tải mô hình (đúng trạng thái trống trong file đã lưu).

## Khác với trang đã lưu (ghi rõ, không giả vờ giống)

- Preset môi trường ở "Cài đặt cảnh" (Studio, Vườn Nhật, Hoàng hôn, Bờ biển, Bình minh trên Núi, Căn phòng, Phòng Trắng) chỉ đổi màu nền phẳng + độ phơi sáng — **không phải environment map thật** (site thật đổi ánh sáng/phản xạ môi trường; chưa đo được hiệu ứng).
- Logo là chữ text, không phải ảnh webp của site.
- Không có tính năng tài khoản/lưu đám mây ("Mô hình của tôi" yêu cầu đăng nhập — dừng ở đó như vòng 1).
- Các hàm thuần trong `js/viewer-exact.js` chạy được dưới Node cho test; phần trình duyệt dùng dynamic `import('three')` nên `node --check` và import trong test không cần Three.js thật.

## Kiểm chứng

- `node --check js/viewer-exact.js`: sạch. `node --check` toàn bộ `js/` + `test/`: sạch.
- `node test/test-viewer-exact.js`: **241 PASS / 0 FAIL** (chạy 2 lần giống nhau).
  Assert: toàn bộ nhãn/control trên; mọi file local tham chiếu đều tồn tại;
  không tham chiếu `viewer-ref`, không logo webp, không tên chunk gốc;
  unit test clamp FOV/exposure/đèn, vector 7 camera preset, fit distance,
  ortho frustum, format thời lượng/kích thước, đếm clip, accept file,
  annotation, env preset, kelvin→hex.
- File nv2 thật (read-only, `~/workspace/nhanvat23/`): cả 3 file GLB
  (`nhanvat2_1`, `nhanvat2_Rigged`, `nhanvat2_NeckFix`) đều 0 clip hoạt ảnh —
  dải Hoạt ảnh hiển thị đúng "Không có hoạt ảnh".
- Harness cũ chạy lại sau khi thêm file mới (không sửa file cũ):
  test-phases 70 PASS, test-round3 105 PASS, test-animation-recheck 86 PASS,
  test-nv2 19 PASS — tất cả 0 FAIL.

## Giới hạn còn lại

- Chưa test trên trình duyệt thật / điện thoại thật (chỉ Node harness + đọc code).
  Cần mở qua GitHub Pages sau khi đẩy: import GLB/FBX thật, camera preset,
  FOV, ortho, chú thích, phát hoạt ảnh, chụp màn hình, fullscreen, góc nhìn
  thứ nhất/thứ ba, "Mô hình của tôi".
- Preset môi trường chỉ là màu nền phẳng (xem mục "Khác" ở trên).
- Chưa có Measure / Share-Embed (không thấy trong file đã lưu khi chưa có model —
  giống quyết định vòng 1: không bịa thêm).
