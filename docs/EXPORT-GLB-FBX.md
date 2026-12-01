# Xuất GLB / FBX + bản tối ưu — trang Animation

Ngày: 2026-12-01. Trang: `tools/animation.html` (phase 7 — Xuất).
Code: `js/export-fbx.js` (writer FBX), `js/export-optimized.js` (bản tối ưu),
`js/export.js` (`exportCharacterGLB` + `buildManifest`), `js/app.js` (3 nút mới).

## 1. Xuất FBX — lần đầu xuất trực tiếp trong trình duyệt

Trước đây trang ghi "Trình duyệt không xuất FBX trực tiếp" — giờ đã xuất được.
Nút **Xuất FBX** (`#btn-export-fbx`) xuất FBX **binary 7.x, version 7400**
(Mixamo / Unity / Blender đều đọc được).

Nội dung file FBX:

- Mesh (verts / tris / normals / UV), skeleton đầy đủ của rig,
- Skin weights (tối đa 4 influences/đỉnh, tổng weight = 1, đã chuẩn hoá),
- Chỉ các clip **đã chấp nhận** (accepted clips only — giống nút GLB cũ),
  mỗi clip 1 AnimStack, curve T/R/S từng xương (rotation = Euler XYZ độ,
  translation tuyệt đối cho hips bob).
- Đơn vị: `UnitScaleFactor = 100.0` (scene tính bằng mét) — Blender đọc đúng
  1,00 m chứ không ra 100 m.
- Material: 1 Lambert (màu). **FBX v1 chưa nhúng texture** (giới hạn đã biết).

Kiểm chứng (2026-12-01, đo thật):

- boss1 thật (14 clip đã chấp nhận): `boss1-full.fbx` **9.552.396 B** —
  Blender 5.1.2 import OK, 0 lỗi: 22 xương, 38.764 verts, 0 đỉnh sai tổng
  weight, **14 action** (Attack_Punch … Wave), đứng trên mặt đất
  (world Z 0,0–1,0 m, cao đúng 1,0 m như file gốc).
- nv2_Rigged (1 clip `Primary_Melee_A_Slow`, xuất từ trang thật bằng chuột):
  `nhanvat2_Rigged-animated.fbx` **8.419.708 B**, FBXLoader đọc lại đủ
  21 xương + 1 clip.
- Không bao giờ xuất file chỉ có header/không có geometry: scene không mesh /
  không skeleton thì writer throw lỗi rõ ràng (test `test-export-fbx.js` bắt).
- Số đo khớp trong file: `fbxStats = {meshes, vertices, bones, clips,
  curveNodes, curves}` (boss1: 1 / 38.764 / 22 / 14 / 107 / 321).

Lưu ý: FBX ghi `CreationTimeStamp` nên 2 lần xuất cùng nội dung cho ra byte
khác nhau (chỉ khác timestamp) — nội dung xương/skin/clip giống hệt.

## 2. Bản tối ưu — nhẹ hơn, giữ chất lượng (có cổng kiểm)

Nút **Xuất GLB tối ưu** (`#btn-export-glb-opt`) và **Xuất FBX tối ưu**
(`#btn-export-fbx-opt`), module `js/export-optimized.js`. Bản tối ưu làm:

- Clip: bỏ track hằng + RDP làm thưa keyframe (`rotTolDeg` mặc định 0,5°),
  lượng tử hoá clip; đo độ lệch tối đa bằng cách sample clip gốc vs tối ưu
  (30 mẫu/clip, góc quaternion từng xương).
- Mesh: dedupe đỉnh trùng, dọn slot weight 0, chỉ bỏ xương 0 weight VÀ không
  có trong clip nào; GLB: normal → Int16 normalized, UV → Uint16 normalized.
  **POSITION giữ Float32** — lượng tử hoá position sang normalized int sẽ
  sai toạ độ khi không có `KHR_mesh_quantization` (three không xuất extension
  này).
- Texture (chỉ trình duyệt, cần canvas): downscale về 512 (mặc định BẬT).
  Node test bỏ qua bước này và ghi rõ lý do. FBX v1: bước texture là no-op
  (không nhúng texture).

**Cổng chất lượng — không bao giờ giảm chất lượng trong im lặng:**

- Nếu độ lệch tối đa > 0,6° (mặc định, user chọn 2026-12-01) HOẶC Test Rig tụt > 5 điểm thì KHÔNG
  xuất bản tối ưu — trả lại **bản đầy đủ** + báo rõ lý do trong vùng báo cáo
  `#export-opt-report` (dung lượng trước/sau, % giảm, độ lệch, Test Rig
  trước/sau, lý do fallback). Test Rig đo được khi scene có SkinnedMesh +
  skeleton thật; không đo được thì `null` + lý do, cổng chỉ dùng độ lệch.

Số đo thật (2026-12-01):

| Trường hợp | Đầy đủ | Tối ưu (đã thử) | Kết quả |
|---|---|---|---|
| boss1 GLB, 14 clip (Node) | 2.459.596 B | 2.172.820 B (−11,66%), key 11.447 → 3.061, Test Rig 76 → 76 | **Tối ưu thật** — lệch tối đa 0,508° < ngưỡng 0,6° (user chọn 2026-12-01; ở ngưỡng cũ 0,5° thì bản này FALLBACK) |
| boss1 FBX, 14 clip (Node) | 9.552.396 B | 9.256.012 B (−3,1%), key 11.447 → 3.061, Test Rig 76 → 76 | **Tối ưu thật** — lệch 0,508° < ngưỡng 0,6° (ở ngưỡng cũ 0,5° thì FALLBACK) |
| nv2 GLB tối ưu (trình duyệt thật) | 2,86 MB | 2,14 MB (**−25,01%**), lệch 0,4355°, key 102 → 50, Test Rig 75 → 75, texture đã giảm: Có | **Tối ưu thật** (dưới ngưỡng) |
| nv2 FBX tối ưu (trình duyệt thật) | 8.419.708 B | 8.416.460 B (−0,04%), key 68 → 39 | Tối ưu thật (key giảm thật) nhưng byte gần như không giảm |

**Kết luận thật về FBX tối ưu:** giảm keyframe có thật nhưng byte FBX gần
như không giảm, vì dung lượng FBX chủ yếu là mesh (normal/UV per-corner
dạng double), không phải keyframe. Muốn FBX nhẹ hơn rõ rệt thì phải giảm
mesh (decimate) — ngoài phạm vi vòng này. Trên boss1, bản tối ưu GLB
giảm 11,66% với lệch 0,508° — dưới ngưỡng mặc định 0,6° (user chọn
2026-12-01; ngưỡng cũ 0,5° thì bản này bị cổng trả về bản đầy đủ).

Chú ý khi đọc số đo boss1 GLB: số đo Node **không có texture** (Node không
tải được texture của GLB gốc nên GLTFExporter xuất không texture — 2,46 MB
so với file gốc 3,71 MB). Trên trình duyệt thật texture được giữ nguyên
(xem số nv2 ở trên).

## 3. Tiến độ + Huỷ

3 nút mới dùng `ensureProgressBar` sẵn có của trang (1 bar/nút, `cancellable:
true`) + `AbortController` riêng + `runSteps`. Bar hiện % + bước hiện tại +
thời gian đã chạy (ETA chỉ khi tính được); bấm Huỷ thì dừng, toast "Đã hủy.",
không tải file. Đã kiểm bằng chuột thật: Huỷ GLB tối ưu giữa chừng (bar 2%)
→ không tải thêm file.

## 4. Nút mở khi nào

Cả 3 nút mở chỉ khi có clip đã chấp nhận (`state.acceptedClipIds.size > 0`,
cùng điều kiện nút GLB cũ); khi khoá, `title` ghi rõ "Chưa có clip đã chấp
nhận — Apply + Accept clip trước". Manifest tải sau khi xuất ghi đúng format
(`buildManifest` nhận thêm tham số `format` tuỳ chọn; mặc định vẫn là GLB
để caller cũ không đổi).

## 5. Giới hạn còn lại

- FBX v1: không nhúng texture, không morph target, không scale animation,
  không multi-material (chỉ material đầu), rotation lưu Euler XYZ (mất
  quaternion gốc ở pose gimbal-lock).
- Tối ưu FBX: byte giảm rất ít (xem bảng trên) — keyframe giảm thật nhưng
  mesh double mới là phần nặng.
- POSITION không lượng tử hoá (xem mục 2); texture downscale chỉ kiểm được
  ở trình duyệt (Node bỏ qua, ghi rõ).
- Chưa kiểm trên điện thoại thật; chưa kiểm fallback trả về bản đầy đủ trên
  trình duyệt (chỉ mới kiểm ở Node trên boss1).
- Lỗi đã sửa trong lúc kiểm: writer từng ghi sai map `armL → 'upperArmR'`
  (cả 2 tay dồn lên tay phải, tay trái không có curve) — đã sửa thành
  `armL → 'upperArmL'` theo đúng `js/export.js:100`, có 4 check hồi quy
  trong `test-export-fbx.js` (ArmL peak 20° / ArmR peak 40° riêng biệt).

## 6. Test

- `test/test-export-fbx.js` — **74/0** (magic, version 7400, đủ node,
  weight tổng = 1, key counts, metre track, UnitScaleFactor 100, hồi quy
  armL/armR, FBXLoader round-trip).
- `test/test-export-optimized.js` — **61/0** (keys 244 → 47, lệch 0,308°;
  fallback khi ép ngưỡng 0,01°; Huỷ; dedupe; GLB thật −24,43%; FBX thật).
- `test/test-animation-export-buttons.js` — **54/0** (3 nút + gating +
  progress + Huỷ + i18n 5 key + manifest format).
- Hồi quy: `test-export-metre.js` 22/0, `test-animation-recheck.js` 86/0,
  `test-fbx-animation-import.js` 124/0. `node --check` sạch.
