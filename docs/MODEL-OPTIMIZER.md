# Model Optimizer — tools/model-optimizer.html

Tối ưu model 3D (GLB/FBX) trong trình duyệt: giảm dung lượng mesh, animation,
texture, dọn skeleton — **giữ rig + clip** cho file đã rig.

## Luật đo được (ghi rõ trong UI)

- Chạy hoàn toàn trong trình duyệt, theo luật đo được (ngưỡng + cổng kiểm
  bằng số, rollback khi rớt cổng). **Không API key, không cloud.**
- **Không có encoder Draco/meshopt trong trình duyệt** (chỉ giải mã, không nén
  lại được); GLB xuất ra là GLB thường.
- **Không xuất FBX trực tiếp từ trình duyệt.** Muốn FBX: dùng script Blender
  5.1 đi kèm (xem mục Blender) — script chạy trên máy có Blender, không phải
  bước bắt buộc.

## Luồng sử dụng

1. **Nhập file** (GLB/FBX/OBJ/STL) qua `js/import.js` (không tự viết loader).
   Trang phân tích ngay: rig (số xương, clip, texture), chiều cao + đơn vị
   (m/cm, kèm `scaleFix` khi file cm mà cao ~1,8 m), bảng dung lượng từng
   phần (mesh / animation / texture / json / khác — GLB đo **chính xác** từ
   chunk, FBX ước lượng).
2. **Tối ưu mesh** (nút Áp dụng): decimate (giữ %), gộp mesh, quantize vị
   trí, bỏ mesh rỗng. Có % + tên bước + thời gian đã chạy + ETA + **nút Hủy
   thật**. Sau khi chạy: bảng phần sau + kiểm biến dạng (xem dưới).
3. **Tối ưu animation** (nút Tối ưu animation): chọn mức (Nhẹ / Cân bằng /
   Mạnh) hoặc chỉnh tay ngưỡng xoay/vị trí, fps đích, lượng tử xoay/vị trí,
   checkbox `bakeConstants`. Vòng AutoClaw chạy 4 bước cho từng clip —
   `dropConstantTracks` → `reduceKeyframes` (RDP) → `resampleClip` →
   `quantizeClip` — đo lại sau mỗi bước, **rollback bước nào rớt cổng** và
   ghi rõ lý do. Hiện từng bước pass/rollback + lệch khớp tối đa + cổ tay
   trước/sau từng clip.
4. **Texture downscale** (nút Downscale texture): chọn cạnh dài đích
   (256/512/1024/giữ nguyên). Ảnh gốc vs tối ưu hiện cạnh nhau để so sánh
   bằng mắt. Chỉ downscale khi texture thật sự lớn hơn đích.
5. **Dọn skeleton** (nút Dọn skeleton): dọn slot weight 0 trước, rồi bỏ
   xương **không dùng đã đo** (không track animation VÀ weight ≈ 0 — hiện
   bằng chứng từng xương). Xương bị gỡ được **gắn con lên tổ tiên còn sống
   gần nhất, giữ nguyên tư thế thế giới** (xem mục Lỗi đã sửa).
6. **Xuất GLB**: mặc định **GIỮ RIG + CLIP** (hậu tố `-optimized.glb`).
   **Đổi hành vi so với bản cũ:** trước đây file rig xuất thành GLB tĩnh;
   từ bản này phải bỏ chọn "Giữ rig + clip" mới xuất tĩnh
   (`-optimized-static.glb`). File đã scaleFix (FBX cm) được bọc trong
   group scale ở lúc xuất (Blender không nhận hệ số scale). Sau khi xuất,
   trang **nạp lại GLB vừa xuất** và đếm xương/clip — chỉ báo `verified`
   khi nạp lại thành công.
7. **Nút tải script Blender 5.1** (`scripts/model_optimizer_blender51.py`)
   để xuất FBX từ GLB đã tối ưu (xem mục Blender).

## Ngưỡng mặc định

| Tham số | Nhẹ | Cân bằng (mặc định) | Mạnh |
|---|---|---|---|
| Ngưỡng xoay (RDP) | 0,25° | **0,5°** | 1,0° |
| Ngưỡng vị trí (RDP) | 0,5 mm | **1 mm** | 2 mm |
| fps đích (resample) | 30 | 24 | 24 |
| Lượng tử xoay / vị trí | 16 / 16 bit | 16 / 16 bit | 12 / 12 bit |

Cổng rollback AutoClaw (mặc định): lệch khớp tối đa cho phép 0,5°,
tăng bytes không quá 5% (xem `js/model-optimizer-anim.js`
`DEFAULT_TOLERANCES` / `DEFAULT_GATES`). `dropConstantTracks` chỉ bỏ track
hằng identity; track hằng khác identity cần `bakeConstants=true` (bake vào
TRS gốc của node).

Kiểm biến dạng sau tối ưu (`js/model-optimizer-mesh.js`): lệch khớp >
15° (`DEFORM_DEG`) hoặc lệch mesh > 5 mm (`MESH_DEFORM_MM`) thì báo biến
dạng. Lệch mesh chỉ đo được khi số đỉnh không đổi sau decimate (decimate
đổi số đỉnh → báo `không đo được`, không bịa số).

> **Lưu ý 1 — số lệch khớp sau khi dọn skeleton:** `poseMapFromObject`
> đo xoay **local** của từng xương. Khi dọn skeleton gỡ xương tổ tiên
> (vd `mixamorigSpine`, `mixamorigNeck` ở X-Bot), con được gắn lại bằng
> `attach()` nên tư thế **thế giới** giữ nguyên, nhưng xoay local đổi —
> vì vậy số lệch khớp sau dọn có thể hiện ~9° (X-Bot: 0° sau Apply →
> 9,2° sau dọn) dù không biến dạng thật. Bằng chứng quyết định là **lệch
> mesh = 0 mm** và verdict vẫn `Không biến dạng` (9,2° < ngưỡng 15°).
> Đừng đọc số lệch khớp sau dọn như biến dạng.
>
> **Lưu ý 2 — hai số "xương không dùng" khác nhau:** panel FBX/RIG ghi
> 13 xương không dùng ở X-Bot, panel dọn skeleton gỡ 15 xương. Hai số
> đếm theo hai định nghĩa: `analyzeFBX` **không đếm xương tổ tiên**
> của xương đang dùng (an toàn), còn `findUnusedBones` đếm cả tổ tiên
> (chỉ cần không track + weight ≈ 0) vì khi dọn, con của xương tổ tiên
> được gắn lại nên gỡ tổ tiên vẫn an toàn. Sau dọn, đo lại còn 0 xương
> không dùng theo cả hai cách đếm.

Cổ tay (wrist travel): đo bằng FK trên xương cổ tay (tên kết thúc bằng
`hand`/`wrist`, đã xử lý tên bị loader sanitize: `Hand.L`→`HandL`). Rig
đặt tên kiểu `bone_0..bone_33` (UniRig) không có tên khớp → cổ tay = null
(trung thực, cổng này được bỏ qua, không bịa số).

## Kết quả đo thật (trình duyệt thật, headless Chromium + SwiftShader trên VM)

> Lưu ý môi trường: headless Chromium trên VM không ra được CDN jsdelivr
> (`ERR_TUNNEL_CONNECTION_FAILED`) nên probe dùng three r160 vendored local
> (`~/workspace/model-optimizer-test/b4-integration/vendor/`); trang thật
> vẫn dùng CDN như cũ. Thời gian trên VM (1,5 CPU chia sẻ) chậm hơn máy thật
> nhiều — chỉ dùng để so sánh tương đối, không phải thời gian trên máy user.

### boss1 gốc — `boss1_rigged_14clips_17_fz18.glb` (3.707.512 B)

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 3.707.512 B | **1.954.376 B** | **−47,3%** |
| Mesh (ước tính từ object) | 2.315.728 (62,5%) | 1.271.028 | −45,1% |
| Animation (ước tính) | 397.168 (10,7%) | 48,1 KB | −87,9% |
| Texture (ước tính) | 792.041 (21,4%) | 393,2 KB | −50,4% |
| JSON (ước tính) | 201.136 | 92,7 KB | −53,9% |

- Animation (preset Cân bằng): tổng keys 33.660 → 2.545 (**−92,44%**),
  bytes ước tính −90,55%; rollback 0 bước; lệch khớp tối đa 0,005°
  (cổng ≤0,5°). Vd Attack_Punch 1584→160 keys (−86,97%), cổ tay
  1,6947→1,6854 m (giữ 99,5%); Attack_Slash 1980→161, cổ tay
  2,559→2,5269 m; **cổ tay giữ tệ nhất 98,75%** (14 clip).
- Biến dạng: không biến dạng, lệch khớp tối đa 0° (ngưỡng 15°, so 22
  khớp); lệch mesh không đo được (số đỉnh đổi sau decimate — trung thực).
- Texture: 3/3 downscale 1024→512 thật (canvas 2D), mỗi texture
  4.194.304 → 1.048.576 byte thô (−75% pixel), ảnh gốc vs tối ưu giống
  hệt bằng mắt (xem ảnh probe).
- Skeleton: 0 xương không dùng; dọn 21.147 slot weight 0 (12.538 đỉnh,
  đỉnh chưa gán giữ 0 → 0).
- Xuất: GLB giữ rig, nạp lại kiểm chứng **22 xương, 14 clip,
  verified=true** (kiểm độc lập bằng Python: glTF 2.0, 1 skin 22 joints,
  14 animation, 3 images; tên xương trong file xuất bị loader sanitize
  `Hand.L`→`HandL` + 1 node `Scene` thừa do exporter bọc — không ảnh
  hưởng rig/clip).
- Thời gian trên VM: import 18 s, apply 128 s, anim 240 s, tex 127 s,
  skel 39 s, export 22 s.

### boss1 SMOOTHED — `boss1_rigged_14clips_SMOOTHED.glb` (4.817.112 B)

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 4.817.112 B | **1.952.704 B** | **−59,5%** |
| Mesh (ước tính) | 2.315.728 (48,1%) | 1.271.028 | −45,1% |
| Animation (ước tính) | 745.888 (15,5%) | 48,9 KB | −93,4% |
| Texture (ước tính) | 792.041 (16,4%) | 393,2 KB | −50,4% |
| JSON (ước tính) | 564.848 (11,7%) | 92,7 KB | −83,6% |

- Animation (preset Cân bằng): tổng keys 43.032 → 2.841 (**−93,4%**),
  bytes ước tính −92,09%; **rollback 14 bước** (chủ yếu resampleClip —
  sai số tới ~17° hoặc tăng bytes, hoàn lại đúng thiết kế, ghi rõ lý do
  từng bước trong panel); lệch khớp tối đa 0,424° (cổng ≤0,5°). Vd
  Attack_Punch 2046→185 keys, cổ tay 1,79→1,7981 m; **cổ tay giữ tệ
  nhất 98,46%**.
- Biến dạng: không biến dạng, lệch khớp tối đa 0° (22 khớp); lệch mesh
  không đo được (số đỉnh đổi sau decimate).
- Texture: 3/3 downscale 1024→512 thật, ảnh so sánh giống hệt bằng mắt.
- Skeleton: 0 xương không dùng; dọn 21.086 slot weight 0 (12.538 đỉnh).
- Xuất: **22 xương, 14 clip, verified=true** (file 1.952.704 B).
- Thời gian trên VM: import 15 s, apply 117 s, anim 235 s, tex 69 s,
  skel 31 s, export 19 s.

### X-Bot (Mixamo FBX) — `X-Bot-Mixamo.fbx` (5.680.441 B)

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 5.680.441 B | **5.151.112 B** | **−9,3%** |
| Mesh (ước tính FBX) | ~5,09 MB | ~5,0 MB | ~0% (ước tính) |
| Animation / Texture | 0 / 0 | 0 / 0 | — (file không có clip/texture) |
| JSON (ước tính) | 25,4 KB | 25,4 KB | — |

- File FBX ascii 7.3, đơn vị cm, cao 1,809 m (thô 180,9205 đơn vị),
  65 xương, 1 mesh, 28.272 tam giác, 84.816 đỉnh, 0 clip, 0 texture.
  ScaleFix: cm (50–300) nên co ×0,01 về 1,81 m lúc xuất (checkbox mặc
  định bật, bọc group `model-optimizer-scalefix`).
- Animation/texture: không có clip/texture nên 2 bước bỏ qua đúng thiết
  kế (nút disabled, probe skip).
- Skeleton: **dọn 15 xương không dùng** (10 đầu ngón tay "4" + 
  `mixamorigHeadTop_End` + 2 `Toe_End` + `mixamorigNeck` +
  `mixamorigSpine` — gồm cả 2 xương tổ tiên, con được gắn lại bằng
  `attach()`), đo lại còn **0 xương không dùng**; dọn 247.040 slot
  weight 0 (84.816 đỉnh, đỉnh chưa gán giữ 0 → 0). Lần chạy trước khi
  sửa bug skeleton-order đã gỡ **nhầm** danh sách khác
  (RightShoulder/RightForeArm/*3) và file xuất lỗi joint null — xem mục
  Lỗi đã sửa.
- Biến dạng: không biến dạng; lệch khớp 0° sau Apply, **9,2° sau dọn**
  (số đo local sau reparent — xem Lưu ý 1, không phải biến dạng thật);
  lệch mesh **0 mm** (so được 1 mesh).
- Xuất: **50 xương (= 65−15), 0 clip, verified=true** (kiểm độc lập
  bằng Python: glTF 2.0, 1 skin 50 joints, 0 animation). Cổ tay nhận
  đúng 2 xương `mixamorigRightHand`/`mixamorigLeftHand` (không có clip
  nên không đo quỹ đạo).
- Viewport: model X-Bot **không hiện** trong viewport ở cả 1280 và 390
  (chỉ thấy chấm nhỏ) — nghi do khung hình/viewer với file FBX đơn vị
  cm; pipeline tối ưu/xuất vẫn chạy đúng. Viewer là module chung
  (`js/viewer.js`, ngoài phạm vi vòng này) nên chỉ ghi nhận, không sửa.
- Thời gian trên VM: import 19 s, apply 54 s, skel 29 s, export 58 s.

### boss1 FBX — `boss1_2048_Anims.fbx` (9.174.476 B)

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 9.174.476 B | **4.689.048 B** | **−48,9%** |
| Mesh (ước tính FBX) | 9.000.000 | 4.500.000 | −50,0% |
| Animation (ước tính) | 332.384 | 8,8 KB | −97,4% |
| Texture | 0 (file ngoài, thiếu) | 0 | — |
| JSON (ước tính) | 75.264 | 51,6 KB | −31,5% |

- File FBX binary 7.4, đơn vị cm, cao 1,072 m (thô 107,1697 đơn vị),
  46 xương kiểu `bone_0..bone_45` (UniRig — không tên khớp nên cổ tay
  = null, trung thực), 1 mesh, 50.000 tam giác, 150.000 đỉnh
  (non-indexed), 3 clip (`Armature|Run/Attack/Idle`), 0 xương không dùng.
  ScaleFix: cm nên co ×0,01 về 1,07 m lúc xuất.
- Animation (preset Cân bằng): keys 19.176 → 501 (**−97,39%**), bytes
  ước tính −94,62%; rollback 0; lệch khớp tối đa 0,003°. Vd Attack
  8.178→165 keys, Idle 8.178→167, Run 2.820→169.
- Texture: 2 texture tham chiếu thư mục `.fbm` không tồn tại (404) nên
  0×0, không downscale được (0/2 applied, đúng thiết kế); khi xuất, 2
  texture rỗng này được **bỏ khỏi material** (xem mục Lỗi đã sửa) —
  file xuất có 0 ảnh, material giữ nguyên không texture.
- Skeleton: 0 xương không dùng; dọn 140.848 slot weight 0 (67.799 đỉnh
  sau decimate — trước khi sửa decimate là 296.851 slot / 137.323 đỉnh).
- Biến dạng: không biến dạng, lệch khớp tối đa 0° (46 khớp); lệch mesh
  không đo được (số đỉnh đổi sau decimate — đúng sau khi sửa decimate).
- Xuất: **46 xương, 3 clip, verified=true** (kiểm độc lập bằng Python:
  glTF 2.0, 1 skin 46 joints, 3 animation 79/79/80 channel, 0 images;
  mesh POSITION 75.000 đỉnh = đúng 50% của 150.000).
- Lần chạy trước khi sửa decimate: xuất 9.189.060 B (+0,16% so với FBX
  gốc — mesh không giảm gì, 150.000 đỉnh). Lần chạy trước khi sửa
  texture: xuất THẤT BẠI (GLTFExporter throw, treo 600s) — xem mục Lỗi.
- Viewport: model FBX không hiện (như X-Bot — xem Lưu ý 3).
- Thời gian trên VM (chạy đơn): import 22 s, apply 35 s, anim 14 s,
  tex 20 s, skel 23 s, export 11 s.

### nv2 / nv3 v9 (12 clip CMU, ~13,7–13,9 MB)

nv2 — `nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb` (13.762.900 B):

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 13.762.900 B | **3.388.240 B** | **−75,4%** |
| Mesh (đo từ GLB) | 2.149.944 (15,6%) | 1.229.136 (ước tính) | −42,8% |
| Animation (đo từ GLB) | 8.917.444 (64,8%) | ~315,5 KB (ước tính) | −96,5% |
| Texture (đo từ GLB) | 2.118.890 (15,4%) | ~0,52 MB (ước tính) | −75% pixel |
| JSON (đo từ GLB) | 574.416 | 347,5 KB (ước tính) | −39,5% |

nv3 — `nhanvat3_1_mixamo_202203_CMU_Animated_v9.glb` (13.957.816 B):

| | Trước | Sau | Giảm |
|---|---|---|---|
| Tổng (file thật) | 13.957.816 B | **3.455.684 B** | **−75,2%** |
| Mesh (đo từ GLB) | 2.182.808 | 1.253.084 (ước tính) | −42,6% |
| Animation (đo từ GLB) | 8.917.444 (63,9%) | ~315,5 KB (ước tính) | −96,5% |
| Texture (đo từ GLB) | 2.280.933 | ~0,52 MB (ước tính) | −75% pixel |
| JSON (đo từ GLB) | 574.424 | 347,5 KB (ước tính) | −39,5% |

- Cả hai file: 34 xương kiểu `bone_0..bone_33`, cao 1,8 m, đơn vị m,
  **24 clip** (12 clip CMU + 12 clip `*_Armature` trùng — nhân vật có 2
  bộ clip giống nhau; xem ghi chú dưới), 0 xương không dùng, 2 texture
  1024×1024.
- Animation (preset Cân bằng): tổng keys **669.032 → 31.060
  (nv2) / 31.051 (nv3) — −95,36%**, bytes ước tính −96,49%;
  **rollback 24 bước** (resampleClip bị loại ở cả 24 clip — sai số
  0,69° tới 39,7° khi resample từ 120 fps về 24 fps, vượt cổng 0,5°
  và/hoặc tăng bytes; đúng thiết kế); lệch key tối đa của bước PASS
  0,4999° (nv2) / 0,5° (nv3); **lệch khớp tối đa (chỉ tính bước PASS)
  0,296°** — số 0,856° ở lần probe đầu là sai số của bước resample đã
  bị loại (xem mục Lỗi đã sửa, bug 9). Vd Walk 35.672→1.759 keys
  (khớp số builder 2 đo: −96,48%). Cổ tay = null (rig `bone_*` không
  tên khớp — trung thực).
- Biến dạng: không biến dạng, lệch khớp tối đa 0° (34 khớp); lệch mesh
  không đo được (số đỉnh đổi sau decimate).
- Texture: 2/2 downscale 1024→512 thật (−75% pixel thô), ảnh gốc vs
  tối ưu giống hệt bằng mắt (file PNG so sánh đã lưu ở
  `probe/nv2-tex-*-orig.png` / `*-new.png`).
- Skeleton: 0 xương không dùng; dọn 35.854 slot weight 0 (nv2, 17.947
  đỉnh) / 32.771 slot (nv3, 18.224 đỉnh).
- Xuất: **34 xương, 24 clip, verified=true** cả hai (kiểm độc lập bằng
  Python: glTF 2.0, 24 animation, 2 images, 1 skin). nv2: 3.388.240 B;
  nv3: 3.455.684 B.
- Ghi chú: 24 clip gồm 12 clip CMU + 12 clip `*_Armature` trùng nội
  dung (do UniRig v9 xuất trùng). Trang Model Optimizer không có chức
  năng bỏ clip trùng — muốn giảm thêm thì bỏ clip trùng trước khi tối ưu
  (trang export-optimizer có checkbox bỏ clip trùng — thuộc vòng khác).
- Thời gian trên VM (chạy đơn): nv2 import 8 s, apply 13 s, anim 76 s,
  tex 21 s, skel 14 s, export 10 s; nv3 tương tự (anim 86 s). Chạy lại
  nv2 lần 2 cho số keys/bytes giống hệt lần 1 (xác định).
- Ảnh chụp: lần chạy nv2 đầu (trước khi sửa aggregate) có ảnh 1280 đầy
  đủ (đã tự xem); lần chạy lại nv2 + nv3 dùng `PROBE_NO_SHOT=1` (trang
  24 clip quá dài, CDP capture fullPage treo ở bước chụp 390 — xem
  giới hạn probe) nên chỉ có ảnh texture compare + đo overflow 390
  (không tràn).

## Lỗi đã sửa trong vòng tích hợp (b4)

1. **Side-effect import ở `js/model-optimizer-fbx.js`** — 3 import cũ boot
   app của trang khác khi nạp module này trong trình duyệt:
   `js/fbx-inspector-app.js:417` (`initApp()` — tạo Viewer thứ 2),
   `js/fbx-optimizer-app.js:822` (boot app FBX Optimizer),
   `js/fbx-auto-gen-ai-app.js:766+1940` (`initViewer().then(bindUI)` —
   tạo WebGLRenderer/canvas + UI trang FBX Auto Gen AI). Cách sửa: **bỏ cả
   3 import, inline logic thuần vào `js/model-optimizer-fbx.js`** (ghi chú
   nguồn gốc trong comment), không sửa 3 file gốc. Chỉ còn import thuần
   `js/lod.js` (`estimateGLBSize`). Kiểm chứng probe: sau init chỉ có
   1 canvas, 0 console error.
2. **Interface script Blender sai** — `BLENDER_EXPORT_INTERFACE` cũ ghi
   cờ `--scale/--up-axis/--forward-axis/--keep-clips/--no-embed-textures`
   và hàm `export_fbx_from_glb()` — **không tồn tại** trong script thật.
   Đã sửa theo đúng CLI thật của `scripts/model_optimizer_blender51.py`
   (script giữ nguyên). FBX xuất ra đo thật là version 7400 (7.4).
3. **Cổ tay null oan** — GLTFLoader/FBXLoader sanitize tên node lúc nạp
   (`Hand.L`→`HandL`) nên heuristic `endsWith('hand')` trượt. Đã sửa
   `buildSkeletonInfo` bỏ hậu tố phía cả hai dạng (`.L` và `L` dính liền)
   trước khi so; test mới `3b` trong integration suite.
4. **Gỡ xương làm con bị orphan → file xuất lỗi** — `findUnusedBones`
   chỉ kiểm "không track + weight ~ 0" nên xương không dùng vẫn có thể là
   tổ tiên của xương đang dùng (X-Bot: `mixamorigSpine`). Bản cũ gỡ thẳng
   node → con rời khỏi scene graph → GLTFExporter ghi joint `null` →
   GLTFLoader nạp lại crash (`_markDefs: isBone` trên node undefined).
   Đã sửa: `reparentRemovedBones()` — gắn con lên tổ tiên còn sống gần
   nhất bằng `Object3D.attach` (giữ nguyên tư thế thế giới), xử lý sâu
   trước; test mới `5b` trong integration suite. Cổng verify xuất (nạp
   lại GLB) đã bắt được lỗi này trước khi sửa.
5. **Thứ tự skeleton ≠ thứ tự duyệt cây → lọc sai xương** — `boneNames`
   từ `analyzeFBX` là thứ tự duyệt cây, còn `skinIndex`/`skeleton.bones`
   là thứ tự skeleton (X-Bot: duyệt cây Hips,Spine,Spine1…; skeleton
   Hips,Spine1,Spine2,Head…). Bản cũ lọc `skel.bones` bằng index của thứ
   tự duyệt cây → giữ nhầm 6 xương đã gỡ trong skeleton (joint `null`
   khi xuất) và gỡ nhầm tên (danh sách cũ có RightShoulder/RightForeArm/
   *3 — những xương này thật ra CÓ weight). Đã sửa: `skeletonBoneNames()`
   (lấy tên theo thứ tự skeleton) dùng cho mọi tính toán theo index
   (`collectUnusedBones`, `onCleanupSkeleton`) + `filterSkeletonBones()`
   lọc theo **tên** thay vì index; test mới `5c`. Sau sửa, danh sách gỡ
   đúng: 10 đầu ngón "4" + HeadTop_End + 2 Toe_End + Neck + Spine, xuất
   verified=true, 50 xương.
6. **Dọn lần 2 dùng danh sách cũ** — `collectUnusedBones()` đo lại từ
   `originalObj` (chưa dọn) trong khi dọn chạy trên `optimizedObj` → sau
   lần dọn đầu, danh sách không dùng vẫn hiện 15 xương cũ; bấm dọn lần 2
   sẽ gỡ sai theo index cũ. Đã sửa: đo trên object đang làm việc
   (`optimizedObj || originalObj`).
7. **Xuất FBX thiếu texture thất bại** — FBX tham chiếu texture trong
   thư mục `.fbm` kèm theo; khi user chỉ tải lên 1 file `.fbx`, loader
   tạo texture với image rỗng (0×0) và GLTFExporter throw `No valid
   image data found` → xuất thất bại (probe treo 600s chờ exportInfo).
   Đã sửa: `dropInvalidTextures()` gỡ slot texture không có dữ liệu ảnh
   khỏi material trước khi xuất, `restoreInvalidTextures()` trả lại cho
   viewport ngay sau khi ghi xong; số texture đã bỏ ghi vào
   `exportInfo.droppedTextures`, hiện trong panel kết quả + toast; test
   mới `5d`. Probe cũng vá để chờ exportInfo HOẶC toast thất bại (đỡ
   treo). Sau sửa, boss1fbx xuất được 4.689.048 B, 46 xương, 3 clip,
   verified=true, droppedTex=2.
8. **Decimate không giảm mesh FBX (non-indexed)** — `onApply` tính
   target từ `positions.length/3` (= số ĐỈNH). Mesh FBX không có index:
   150.000 đỉnh = 50.000 tri → target 75.000 ≥ 50.000 tri thật →
   decimate trả về nguyên bản. Đã sửa: `decimateTarget()` tính đúng số
   tri (có index: `indices.length/3`; không index:
   `positions.length/9`); test mới `5e`. Sau sửa, mesh boss1fbx
   150.000 → 75.000 đỉnh, GLB xuất 9.189.060 → 4.689.048 B. Mesh GLB
   có index không đổi hành vi (cùng công thức cũ).
9. **Aggregate "lệch khớp tối đa" tính cả bước bị loại** —
   `mergeAnimReports` lấy worst trên MỌI bước, kể cả bước resample đã
   rollback (vd nv2: 0,856° của clip Jab — đã bị loại vì vượt cổng).
   Panel hiển thị "Lệch khớp tối đa: 0,856° (cổng ≤0,5°)" như thể file
   xuất vượt cổng, trong khi mọi bước PASS đều ≤0,4999°. Đã sửa: worst
   (lệch khớp / lệch key / lệch mm / giữ cổ tay) chỉ tính trên bước
   PASS; số bước rollback vẫn đếm riêng, sai số từng bước bị loại vẫn
   hiện trong bảng per-clip kèm lý do. Test mới trong mục 4. Sau sửa,
   nv3 báo lệch khớp tối đa 0,296° (đúng trong cổng).

## Blender 5.1 — xuất FBX (không bắt buộc)

Script: `scripts/model_optimizer_blender51.py` (630 dòng, đã chạy thật
trên Blender 5.1.2 — kết quả tham chiếu của builder 3: nv2 Anims FBX
−46,7%, boss1 GLB→FBX −13,5% (14/14 clip), nv2 v9 GLB→FBX −55,4%
(24/24 clip); file FBX ở
`~/workspace/model-optimizer-test/b3-mesh-blender/`).

CLI thật (đọc từ `parse_args` của script):

```text
blender --background --python scripts/model_optimizer_blender51.py -- \
  --input <in.glb|in.fbx> --output <out.fbx>
  [--keep 0.5] [--no-decimate] [--no-cleanup-bones] [--no-cleanup-weights]
  [--no-verify] [--report <report.json>]
```

- `--keep 0.5` = giữ 50% (decimate); xuất FBX: `axis_forward -Z`,
  `axis_up Y`, `apply_unit_scale=True`, `bake_space_transform=True`,
  `add_leaf_bones=False`, object_types ARMATURE + MESH.
- Report in giữa `MODEL_OPTIMIZER_JSON_BEGIN` / `END` (không phải 1 dòng
  JSON); exit 0 khi verify đạt hoặc bỏ verify, 1 khi lệch, 2 khi sai
  tham số/file/phiên bản.
- **ScaleFix KHÔNG truyền cho Blender:** trang áp scale lúc xuất GLB
  (bọc group scale, checkbox mặc định bật khi `scaleFix.action==='scale'`).
- Lưu ý: script Blender chạy trên máy có Blender (PC) — user không dùng
  Blender trên PC thì đây chỉ là đường dự phòng, không phải bước bắt buộc;
  mọi thứ làm xong đều dùng được ngay trong trình duyệt (xuất GLB).

## Giới hạn còn lại

- Không Draco/meshopt encoder trong trình duyệt; không xuất FBX trực tiếp.
- Texture của file FBX thường là file ngoài (không nhúng trong FBX) nên
  downscale không áp dụng được cho FBX (0/2 ở probe boss1 FBX) — chỉ
  GLB nhúng texture mới downscale được. Khi xuất GLB từ FBX thiếu file
  texture, texture rỗng được bỏ (ghi rõ trong panel kết quả) — file xuất
  không có ảnh texture.
- **Viewport không hiện model FBX (đơn vị cm):** X-Bot và boss1 FBX đều
  không hiện trong viewport (chỉ thấy chấm nhỏ / màn đen) ở cả 1280 và
  390, trong khi GLB boss1 hiện đúng. Pipeline tối ưu/xuất vẫn chạy đúng
  (số đo + file xuất đã kiểm chứng độc lập). Viewer là module chung
  (`js/viewer.js`, ngoài phạm vi vòng này) nên chỉ ghi nhận, không sửa —
  cần vòng riêng kiểm khung hình/camera với file cm.
- Lệch mesh sau decimate không đo được (số đỉnh đổi) — chỉ đo lệch khớp.
- Rig `bone_0..bone_33` (UniRig) không có tên khớp → cổng cổ tay bỏ qua.
- Đường xuất tĩnh (`-optimized-static.glb`, qua `js/static-export.js`
  chung) chưa probe lại trong vòng này — mặc định giữ rig đã probe kỹ.
- Thời gian probe trên VM rất chậm (SwiftShader, 1,5 CPU): import ~20 s,
  apply ~2 phút, anim ~2 phút, export ~3 phút cho file 3,7 MB; file
  13,7 MB lâu hơn nhiều. Trên máy thật sẽ nhanh hơn.
- Trang thật dùng CDN (jsdelivr) cho three.js; probe trên VM phải vendored
  local vì headless Chromium trên VM không ra được CDN.

## Test

- `test/test-model-optimizer-fbx.js` — **59/0** (builder 1, +2 check
  interface Blender thật)
- `test/test-model-optimizer-anim.js` — **73/0** (builder 2)
- `test/test-model-optimizer-mesh.js` — **42/0** (builder 3)
- `test/test-model-optimizer-integration.js` — **95/0** (b4: nối 3 module,
  gồm test 3b wrist-sanitize + 5b reparent + 5c skeleton-order +
  5d drop-texture-rỗng + 5e decimateTarget + test aggregate chỉ tính
  bước PASS ở mục 4)
- Full suite: `~/workspace/animation-redesign-test/run-full-suite.sh`
  — **11.018 PASS / 4 FAIL, 157 suite** (chạy 2026-12-01 ~15:5x, log
  `~/workspace/video-mocap-allpages-test/verify/full-suite-3c.log` —
  chạy chung cây với các coordinator khác vì 6 run song song tranh CPU;
  run của b4 đã dừng để giảm tải). 4 FAIL đều đã biết từ trước, không
  phải do model-optimizer: `test-i18n.js` 3 FAIL (hard-VI-literal ở
  cleaner-app/lod-app/texture-app) + `test-fullsite-silent-refusals.js`
  1 FAIL (export-optimizer page guard). So với baseline 10.801/22
  (155 suite, lúc FBX-mocap đẩy ~14:52): advanced-animation-glbcases
  17 FAIL đã được vòng khác sửa xong, còn lại đúng 4 FAIL cũ. **0 fail
  mới từ model-optimizer.**

## File liên quan

- `tools/model-optimizer.html` — UI + panel mới (FBX, parts, anim, tex,
  skeleton, deform, progress, export, Blender)
- `js/model-optimizer-app.js` — nối 3 module + xuất giữ rig + progress/Hủy
- `js/model-optimizer-fbx.js` — phân tích FBX (đã inline hàm thuần)
- `js/model-optimizer-anim.js` — tối ưu clip AutoClaw
- `js/model-optimizer-mesh.js` — phần/tile, xương, texture, biến dạng
- `js/i18n.js` — 16 key `MODEL-OPT` (vi + en)
- `scripts/model_optimizer_blender51.py` — script Blender 5.1 xuất FBX
- Bằng chứng probe: `~/workspace/model-optimizer-test/b4-integration/`
  (`probe/*.json`, `probe/*-1280.png`, `probe/*-390.png`,
  `probe/downloads/*-exported.glb`, `README.md`)
