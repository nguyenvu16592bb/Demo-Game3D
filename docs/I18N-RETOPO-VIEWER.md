# Sửa lẫn lộn ngôn ngữ — Retopology + Trình xem 3D

User báo ở chế độ tiếng Việt, 2 trang hiển thị lẫn lộn tiếng Anh.
Kiểm chứng bằng render thật (headless Chromium + CDP, import file nv2 mẫu,
cả 2 ngôn ngữ) trước và sau khi sửa — xem `test/test-i18n-retopo-viewer.js`.

## Chuỗi đã sửa (VI → tiếng Việt, EN giữ nguyên)

| Vị trí | Trước (VI) | Sau (VI) |
|---|---|---|
| `retopoImport` (2 nút Import) | `Import Model` | `Nhập mô hình` |
| `retopoStep1` (bước 1) | `1. Import GLB/FBX` | `1. Nhập GLB/FBX` |
| `retopoPreviewWireframe` (mới, nút Wireframe) | — (HTML cứng `Wireframe`) | `Lưới dây` |
| `retopoPanelTitle` (mới, tiêu đề panel) | — (HTML cứng `RETOPOLOGY`) | `DỰNG LẠI LƯỚI` |
| `retopoWhat4` | `... / Wireframe, ...` | `... / Lưới dây, ...` |
| `retopoResultsTris` (nhãn kết quả) | `Tris: ...` | `Tam giác: ...` |
| `retopoResultsVerts` (nhãn kết quả) | `Verts: ...` | `Đỉnh: ...` |
| `retopoSourceLine1` (dòng nguồn) | `... mesh · ... tris · ... verts` | `... lưới · ... tam giác · ... đỉnh` |
| `retopoSourceLine2` (dòng nguồn) | `... {bones} bones ...` | `... {bones} xương ...` |
| `vxImport` (nút Import viewer) | `Import Model` | `Nhập mô hình` |
| `vxCameraHeading` (tiêu đề mục) | `Camera` | `Máy ảnh` |
| `vxCamPresetNote` | `Camera cài sẵn` | `Máy ảnh cài sẵn` |
| `vxCamFront/Back/Left/Right/Top/Bottom/Iso` (mới, 7 nút góc camera) | — (HTML cứng `Front/Back/...`) | `Trước/Sau/Trái/Phải/Trên/Dưới/Phối cảnh` |
| `vxModelStats` (nhãn) | `... Rigged: ...` | `... Đã rig: ...` |
| `vxLoginAgain` (mới, thay hằng số `LOGIN_MSG`) | — (toast cứng `Please log in again`) | `Vui lòng đăng nhập lại` |

## Thay đổi kỹ thuật

- `js/i18n.js`: sửa 11 giá trị VI, thêm 15 key mới (cả VI lẫn EN),
  `applyI18n` thêm hỗ trợ `[data-i18n-aria]` (dịch `aria-label`).
- `tools/retopology.html`: gắn `data-i18n` cho nút Wireframe + tiêu đề panel,
  text mặc định trong HTML đổi sang tiếng Việt (kể cả trước khi JS chạy).
- `tools/3d-viewer.html`: gắn `data-i18n` cho 7 nút góc camera,
  `data-i18n-aria` cho 5 `aria-label` (nav, 2 panel, select điều hướng, dải hoạt ảnh).
- `js/viewer-exact.js`: bỏ hằng số `LOGIN_MSG`, 2 nút Mô hình của tôi / Tài nguyên
  dùng `t(lang, 'vxLoginAgain')`.
- `test/test-viewer-exact.js`: cập nhật LABELS sang text VI mới + kiểm tra
  `data-i18n`/`data-i18n-aria` (test cũ ghim đúng các chuỗi tiếng Anh đã sửa).
- Test mới `test/test-i18n-retopo-viewer.js`: **68 PASS / 0 FAIL ×2**.

## Quy tắc thuật ngữ

- Giữ nguyên danh từ riêng và định dạng file: GLB, glTF, FBX, OBJ, STL,
  QuadriFlow, OpenVDB, Demo-Game3D, 3DLabTools, Matcap, UV, FOV.
- Tên công cụ giữ nguyên ở cả 2 ngôn ngữ: LOD, Retopology, Texture.
- Thuật ngữ đo lường giữ nguyên trong câu giải thích: `point-to-triangle`,
  `Hausdorff-ish`, `edge-collapse`, `Skin/bones/animation` (danh sách thuật ngữ
  rig trong ghi chú Alpha), `quad` (đã dùng `Số quad mục tiêu`).
- Tên loại object three.js trong cây phân cấp (`Mesh`, `SkinnedMesh`) là dữ liệu
  từ file model, không phải text UI — giữ nguyên.

## Ngoại lệ cố ý (KHÔNG sửa)

- `retopoReadyStatus = 'Ready to optimize.'` ở CẢ VI lẫn EN: trang thật hiển thị
  đúng chuỗi tiếng Anh này ngay cả trên trang `/vi/` (xem docs/TOOLS-ROUND4-M5.md);
  3 test (`test-retopology.js`, `test-skinned.js`, `test-round3.js`) + hằng số
  `js/skinned.js` ghim chuỗi này.
- Tag `<span class="tag">Viewer</span>` / `Alpha` trong menu trái: quy ước tag của
  trang thật, dùng chung trên mọi trang (analyzer, animation, converter,
  mesh-cleaner, texture, retopology) — sửa riêng 2 trang sẽ lệch các trang còn lại.
- Thông báo lỗi loader trong `js/import.js` (`Only .glb / .fbx are accepted...`):
  chỉ hiện khi file lỗi định dạng (toast đã dịch phần mở đầu, chi tiết lỗi giữ
  tiếng Anh kỹ thuật); không có test nào ghim, nhưng đổi sẽ khiến EN mode thấy
  tiếng Việt — để nguyên, ghi nhận ở đây.

## Kết quả kiểm tra render (sau khi sửa)

- Retopology VI: import nv2_1.glb → `nhanvat2_1.glb — 50.000 tris`; tối ưu
  50.000 → 2.000 tris, kết quả toàn tiếng Việt; EN: 0 chuỗi tiếng Việt sót.
- Viewer VI: `nhanvat2_1.glb — 1 lưới, 50.000 tam giác, 37.613 đỉnh, 0 xương.`,
  `Định dạng: GLB · Kích thước file: 2381.2 KB · Đã rig: Không`,
  `Rộng 0.749 m × Cao 1.000 m × Sâu 0.458 m`; EN: 0 chuỗi tiếng Việt sót
  (kể cả `aria-label`, trước đây còn `Công cụ / Cảnh / Chế độ điều hướng /
  Hoạt ảnh / Mô hình`).
- 0 console error/exception trong cả 4 lần render (2 trang × 2 ngôn ngữ).

## Trang khác cũng lẫn (chỉ liệt kê, không sửa — ngoài phạm vi task)

- Chưa quét hết các trang còn lại bằng render; `test/test-i18n.js` (vòng 4)
  đã khẳng định từ điển đủ key (877 key VI/EN, 0 thiếu) và EN không còn nhãn
  Việt cứng ở các thành phần chính — các trang khác dùng chung từ điển nên
  ít khả năng lẫn ở mức này. Nếu user báo thêm trang nào, quét render tương tự.
