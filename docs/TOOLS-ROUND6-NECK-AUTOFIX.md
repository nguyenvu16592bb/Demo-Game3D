# Nút "Tự động sửa lỗi skeleton" — Animation (Round 6)

Nút bấm một lần để sửa lỗi mà trang thật báo trên file Meshy_AI
(`Skeleton not usable: Neck has no surrounding geometry. Skin weights were
not generated.`): thay vì sửa file bằng tay trong Blender (quy trình NeckFix
v3 đã chứng minh), nút này tự tính hình học cổ từ chính mesh đang load và
thêm vào nhân vật — rồi tự chạy tiếp "Tạo bộ xương & Skin".

> Đây là tính năng riêng của clone — trang thật KHÔNG có nút này. Trên trang
> thật, file bị lỗi cổ chỉ có cách sửa file tay rồi import lại.

## Nút xuất hiện khi nào

Nút `#btn-neck-autofix` trong panel Rig (cạnh nút "Tạo bộ xương & Skin")
chỉ hiện khi `state.rigStatus === 'NOT_USABLE'` **và** lỗi là do cổ/đầu
thiếu hình học (`state.neckCheck.usable === false`). File đã rig không bao
giờ có `NOT_USABLE` nên không bao giờ thấy nút này. Sau khi sửa xong và
tạo được rig, nút tự ẩn (rigStatus đổi thành `RIGGED_NEEDS_MAPPING`).

## Luồng hoạt động (một lần bấm)

1. `js/neck-autofix.js` — `computeNeckAutofix(positions, height)` tính hình
   học sửa từ mesh thật (xem § Công thức). Module thuần (không THREE/DOM),
   dùng chung `checkNeckHeadGeometry` / `countVertsNear` từ `js/rig.js` —
   **cùng hàm đã báo lỗi**, nên "sửa xong" được đo bằng đúng thước đã báo lỗi.
2. Kiểm tra ẩn (silhouette enclosure, xem § Giới hạn): mọi đỉnh thêm vào
   phải nằm trong bbox mesh và có vỏ mesh bao quanh theo mọi hướng ngang.
   Không chứng minh được → từ chối, KHÔNG thêm gì, báo đúng lý do.
3. `js/app.js` — `applyNeckAutofixToViewer(res)` thêm hình học sửa thành
   một mesh tên `NeckAutofix` (con của nhân vật đang load) và cộng các đỉnh
   mới vào `state.character.positions` / `verts` / `tris` / `meshes` — để
   check cổ, skinning, viewer, Test Rig và export GLB đều thấy được nó.
4. Chạy lại `checkNeckHeadGeometry` trên mesh đã gộp. Nếu vẫn chưa đủ
   đỉnh → toast báo đúng số đo, không bịa. Nếu đủ → **tự động chạy tiếp
   `onGenerateRig` với profile đang chọn** (Standard 64 mặc định) và toast
   số đỉnh cổ/đầu trước→sau + rig đã tạo + gợi ý bấm Test Rig.

## Công thức đặt trụ cổ / lõi đầu

Hàm check trong `js/rig.js` đếm đỉnh trong bán kính 0.05 m quanh 6 điểm
trên trục (x=0, z=0): cổ y = 0.78 / 0.80 / 0.82 × H, đầu y = 0.88 / 0.90 /
0.92 × H. Hình học sửa bám đúng 6 điểm này (H = chiều cao nhân vật):

| Phần | Hình học (theo H) | Đỉnh / mặt |
|---|---|---|
| Trụ cổ | dọc trục y, y = 0.60H → 0.94H, bán kính thu dần 0.045H → 0.030H, 35 vòng × 12 đoạn (2 tâm nắp) | 422 đỉnh / 840 mặt |
| 6 quả cầu đặc | UV-sphere r = 0.035H, 8 dải × 12 đoạn, tâm đúng 6 điểm check | 6 × 86 đỉnh / 168 mặt |
| Lõi đầu | ellipsoid tâm (0, 0.90H, 0), bán kính (0.055H, 0.065H, 0.055H) | 86 đỉnh / 168 mặt |
| **Tổng** | y 0.600H → 0.965H, bán kính tối đa 0.055H | **1.024 đỉnh / 2.016 mặt** |

Bán kính trụ (≤ 0.045H) nhỏ hơn bán kính check 0.05 m (với H = 1 m) và nhỏ
hơn bán kính trong của vỏ cổ/đầu chibi (đo trên nv2_1: vỏ trong 0.075–0.154
theo từng dải cao), nên trụ nằm gọn trong vỏ rỗng. Bán kính quả cầu 0.035
< 0.05 nên đỉnh mặt cầu cũng được tính vào số đỉnh quanh điểm check.
Mục tiêu tự đặt: mỗi điểm check ≥ **50 đỉnh** trong 0.05 m sau khi sửa
(trang thật không công bố ngưỡng; 50 là ngưỡng an toàn của clone).

Chất liệu mesh sửa: màu của mesh đầu tiên, tối đi 0.55× (không có UV nên
không có map) — nếu lỡ lộ ra trong khe cổ thì đọc như bóng cổ tối, không
phải mảng sáng lạ. Winding hướng ra ngoài (thể tích có dấu đo được
+0.00320, gần giá trị giải tích ~0.0034; phần thiếu là do mặt UV-sphere,
không phải lỗi winding).

## Số đo thật (test `test/test-neck-autofix.js`, 19 PASS / 0 FAIL, chạy ×2)

| File | Trước sửa | Sau auto-fix | Kết quả |
|---|---|---|---|
| `nhanvat2_1.glb` (mesh-only, 37.613 đỉnh) | cổ [0,0,0], đầu [35,0,117] — NOT usable | cổ [318,268,319], đầu [353,331,399] — usable (điểm thấp nhất 268 ≥ 50) | `generateRig('standard64')` thành công, **64 khớp** |
| `nhanvat2_1.glb` — đường sampled của app (4.180 đỉnh, như `loadCharacterFile` vẫn làm) | cổ [0,0,0] | cổ [318,268,319], đầu [326,331,303] — usable | status `ok` |
| `nhanvat2_NeckFix.glb` (đã có cổ thật) | cổ [242,306,178] — usable | không thêm đỉnh nào | status `already-usable` |
| `nhanvat2_Rigged.glb` (đã rig, 21 khớp) | cổ [0,0,0] nhưng `hasSkin = true` | không thêm đỉnh nào | status `already-rigged` |
| Sói tổng hợp (đổi Y/Z của nv2_1 → nằm ngang, cao 0.458 m) | — | không thêm đỉnh nào | status `not-upright` |

Đối chiếu NeckFix tay (Blender, chat khác): nv2_1 từ 0 → 306 đỉnh cổ,
trang thật đo 288, tạo được Standard 64. Auto-fix cho 268–318 đỉnh cổ —
cùng bậc, đủ để qua check.

## Hình học sửa có đi kèm file export GLB không — CÓ

Đã kiểm chứng bằng vòng xuất–nhập thật (three r160 `GLTFExporter`,
trong test): scene gồm hộp thân + mesh `NeckAutofix` xuất ra GLB
39.640 byte, 2 mesh, 1.048 đỉnh (24 hộp + 1.024 sửa); file xuất ra
nhập lại vẫn **usable, cổ [318,268,319], đầu [318,331,282]**.
Vì `exportCharacterGLB` xuất toàn bộ `characterObj` (mesh sửa là con của
nó) nên file export từ trang Animation cũng mang theo hình học sửa —
file export import lại sẽ không lỗi cổ nữa.

## Giới hạn (ghi rõ, không giấu)

- **Chỉ sửa được dạng người 2 chân đứng thẳng.** Kiểm tra: trục Y phải
  là chiều dài nhất của bbox và trục x=0/z=0 phải cắt qua footprint của
  mesh. Quadruped nằm ngang (vd sói) → từ chối với lý do `not-upright`,
  không tự sửa.
- **Kiểm tra ẩn chứng minh bao trong silhouette ngang, không chứng minh
  vô hình qua khe đầu/thân.** Với nv2 khe này ≤ ~0.02H và trụ đọc như cổ
  (giống NeckFix tay đã chứng minh). Nếu nhân vật có khe cổ rộng bất
  thường, trụ có thể lộ — lúc đó cần sửa tay.
- **Bán kính vỏ trong không được đo lại:** nếu nhân vật quá gầy (vỏ trong
  < 0.045H) thì trụ có thể chạm vỏ — kiểm tra ẩn sẽ bắt được (đỉnh ngoài
  vỏ → từ chối) nhưng không sửa được, cần giảm bán kính tay.
- **Chưa thử trên file Meshy_AI thật của user** — file đó không có trên
  máy này. Số đo trên là file nv2_1 (cùng lỗi, cùng 0 đỉnh cổ). Sau khi
  user import file Meshy lên trang clone, nút sẽ tự hiện nếu lỗi đúng
  dạng này; nếu file Meshy có hình dạng khác (vd cổ lệch trục, đầu không
  ở x=0/z=0) nút có thể từ chối — khi đó báo đúng lý do để sửa tay.
- **Lý do từ chối hiển thị bằng tiếng Việt** ngay cả khi giao diện đang ở
  chế độ English (chuỗi lý do nằm trong module, giống mẫu `neck.fix` sẵn
  có trong `js/rig.js`).
- **Chưa thử trên trình duyệt / điện thoại thật** — mới chỉ đo bằng Node
  harness trên file thật. Cần user thử: import nv2_1 (hoặc file Meshy)
  lên trang Animation, bấm nút, xem toast + rig 64 khớp + Test Rig.

## File thay đổi

- Mới: `js/neck-autofix.js` (module thuần), `test/test-neck-autofix.js`
  (+ `.json`), `docs/TOOLS-ROUND6-NECK-AUTOFIX.md` (tài liệu này).
- Thêm mới (không sửa logic cũ): `tools/animation.html` (1 dòng nút),
  `js/app.js` (1 dòng import + 1 section mới `syncNeckAutofixButton` /
  `applyNeckAutofixToViewer` / `onNeckAutofix` + 1 lệnh gọi trong
  `renderAll` + 1 dòng `onclick`), `js/i18n.js` (5 key VI + 5 key EN:
  `neckAutofixBtn`, `neckAutofixRunning`, `neckAutofixDoneToast`,
  `neckAutofixStillNotUsable`, `neckAutofixRefused`).

## Kiểm chứng

- `node --check` sạch: `js/neck-autofix.js`, `js/app.js`, `js/i18n.js`,
  `test/test-neck-autofix.js`.
- Test mới: **19 PASS / 0 FAIL, chạy ×2** (gồm vòng export GLB thật).
- Test i18n: 48 PASS / 0 FAIL (832 key, 0 thiếu, 0 rỗng).
- Toàn bộ test suite cũ: **2.551 PASS / 0 FAIL** (26 suite, chạy 1 lần sau
  khi xong việc này) + suite mới 19 PASS / 0 FAIL (chạy ×2) = **2.570
  PASS / 0 FAIL**.
