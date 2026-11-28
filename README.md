# Demo-Game3D

Clone tự viết theo flow đã quan sát của 3DLabTools (không phải mã nguồn gốc
của 3DLabTools). Chạy hoàn toàn trên trình duyệt, file chỉ ở trên máy của
bạn — mở qua GitHub Pages từ điện thoại, không cần localhost.

## Mở

- Trang chính (tất cả 29 tool): `index.html`
- Trình xem 3D: `tools/3d-viewer.html`
- Animation Tool (7 phase): `tools/animation.html`
- Phân tích mô hình: `tools/analyzer.html`
- Mesh Cleaner: `tools/mesh-cleaner.html`

## Cấu trúc

- `index.html` — trang Tools chính (13 tool + 16 tên Danh mục).
- `tools/` — 29 trang tool (9 Sẵn sàng, 20 Sắp ra mắt / placeholder).
- `js/` — module dùng chung: `viewer.js` (viewport Three.js), `state.js`
  (state machine 5 bước), `rig.js`, `mapping.js`, `packs.js` (dữ liệu pack +
  clip procedural), `retarget.js`, `testrig.js`, `i18n.js`, `import.js`,
  `export.js`, `app.js` (Animation), `viewer-app.js`, `analyzer-app.js`,
  `cleaner-app.js`.
- `css/main.css` — layout 3 cột, responsive 360px.
- `data/packs.json` — dữ liệu 2 gói hoạt ảnh (5 + 40 clip).
- `docs/PHASES.md` — toàn bộ 7 phase, danh sách tool, bảng đối chiếu test
  nv2 thật, hạn chế trung thực.
- `test/` — `test-phases.js` (53 assert), `test-nv2.js` (16 assert trên 3
  file nv2 thật, chỉ đọc — không copy GLB vào repo), `test-nv2.json` (kết
  quả).

## Kiểm chứng

```sh
node --check js/state.js js/rig.js js/mapping.js js/packs.js js/retarget.js js/testrig.js js/i18n.js js/viewer.js js/import.js js/export.js js/app.js js/viewer-app.js js/analyzer-app.js js/cleaner-app.js
node test/test-phases.js
node test/test-nv2.js
```

Không có file binary trong repo (không GLB/FBX). Không đẩy GitHub khi chưa
có duyệt của user.
