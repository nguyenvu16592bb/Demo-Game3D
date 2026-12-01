# Export Optimizer — Giảm dung lượng GLB/FBX tối đa, giữ chất lượng rig/animation

Tài liệu phương pháp + số đo thật của hạng mục "Export GLB/FBX — Giảm dung
lượng tối đa, giữ chất lượng rig/animation" (repo Demo-Game3D).

> Quy tắc làm việc: đo → tối ưu → đo lại → kiểm (AutoClaw). Mọi con số dưới
> đây đều là số đo thật từ Blender 5.1.2 headless trên VM, không phải ước
> tính. File xuất ra (GLB/FBX) chỉ nằm ở `~/workspace/export-optimizer-test/`
> (thư mục bằng chứng), KHÔNG copy vào repo, KHÔNG đẩy GitHub.

## 1. Hai script Blender 5.1

| Script | Vào | Ra | Lệnh chạy |
|---|---|---|---|
| `scripts/export_optimized_fbx_blender51.py` | GLB (gốc hoặc `-optimized` do trang export-optimizer xuất) | FBX (đủ khớp + clip + skin weights) + kiểm nhập lại | `blender --background --python scripts/export_optimized_fbx_blender51.py -- --input IN.glb [--output OUT.fbx]` |
| `scripts/export_optimized_glb_blender51.py` | GLB / FBX | GLB đã tối ưu (+ tùy chọn FBX) + đo lại + rollback từng bước | `blender --background --python scripts/export_optimized_glb_blender51.py -- --input IN.glb [--output OUT.glb] [--fbx-out OUT.fbx] [--max-angle-error-deg 0.5]` |

Cả hai script theo đúng quy ước của repo (xem `scripts/rebuild_rig_blender51.py`,
`scripts/fix_arm_rig_blender51.py`, `scripts/check_arm_rig_blender51.py`):
parse tham số thủ công sau `--`, in log số đo được, in tóm tắt JSON giữa
`..._JSON_BEGIN` / `..._JSON_END`, KHÔNG BAO GIỜ ghi đè file gốc (luôn xuất
file mới có hậu tố; `--output` trùng `--input` bị từ chối, exit 2), exit 0 =
đã kiểm OK, 1 = kiểm không đạt, 2 = input sai / lỗi không xử lý được.

## 2. Phương pháp từng bước

Pipeline đầy đủ (trang export-optimizer làm các bước trình duyệt, script
Blender làm các bước Blender):

1. **Bỏ track hằng (constant-track removal)** — trang JS + script Blender.
   Một FCurve chỉ được bỏ khi MỌI key có cùng giá trị VÀ giá trị đó bằng
   đúng giá trị nghỉ mặc định của pose bone (location 0,
   rotation_quaternion identity, rotation_euler 0, scale 1). Track hằng
   nhưng khác mặc định (ví dụ xương giữ cố định 30°) được GIỮ và đếm
   riêng — bỏ nó sẽ làm đổi tư thế. Đo thật boss1: glTF importer của
   Blender tự sinh FCurve cho TẤT CẢ 22 xương × 10 thành phần = 220
   curve/clip (trong khi GLB gốc chỉ có 66 channel/clip), nên bước này
   bỏ được 2.644–2.806 curve (xem bảng §4).
2. **Giảm keyframe trong giới hạn sai số (keyframe reduction)** — trang JS +
   script Blender. Thuật toán greedy trên từng FCurve: một key giữa chỉ
   được bỏ khi nội suy tuyến tính giữa 2 key kề đã giữ tái tạo được nó
   trong giới hạn sai số (mặc định lệch góc ≤ 0,5°, lệch vị trí ≤ 1 mm,
   chỉnh bằng `--max-angle-error-deg` / `--max-loc-error-m`). Với
   rotation_quaternion, 4 thành phần được giảm CHUNG một quyết định giữ/bỏ
   và kiểm bằng GÓC KHỚP THẬT (lerp + chuẩn hóa so với quaternion gốc),
   không kiểm từng thành phần — kiểm từng thành phần đã đo là không đủ
   (4 thành phần mỗi cái lệch ≤ 0,5° có thể cộng thành lệch khớp 1,0–1,4°;
   đã đo trên boss1: 9/14 clip bị rollback trước khi sửa thành kiểm góc
   khớp, sau sửa 0/14 rollback, lệch tối đa 0,40–0,50°).
3. **Resample** — trang JS (chọn lại tần số keyframe); script Blender KHÔNG
   resample lại: exporter glTF mặc định KHÔNG ép sample từng frame
   (xem §5 về `--force-sampling`).
4. **Lượng tử hóa (quantization)** — trang JS (nén float accessor);
   Blender không làm bước này (exporter glTF ghi float32).
5. **Mesh / texture** — trang JS (giảm tris, nén texture); script Blender
   KHÔNG đụng mesh/texture (giữ nguyên 100% verts/tris). Đây là lý do
   chính tỉ lệ giảm % tổng file nhỏ hơn nhiều so với tỉ lệ giảm key
   (xem §4: key giảm 97% nhưng file chỉ giảm 14% vì mesh + texture
   chiếm ~3,1 MB / 3,7 MB).
6. **Blender FBX** — `export_optimized_fbx_blender51.py`: nhập GLB →
   xuất FBX (chuẩn three.js: forward −Z / up Y, unit scale, bake space
   transform, không leaf bone, ARMATURE + MESH, texture copy kèm) →
   nhập lại FBX vừa xuất để kiểm (đủ khớp/clip, weight đúng).

Mỗi bước tối ưu đều có **rollback riêng**: trước khi sửa một action, script
chụp snapshot toàn bộ FCurve (dữ liệu thuần, không thay object action nên
NLA strip vẫn trỏ đúng); sau khi sửa, đo lại lệch khớp; vượt ngưỡng thì
khôi phục snapshot của action đó và báo rõ trong JSON (`rollbacks`).
Rollback KHÔNG phải lỗi — export vẫn tiếp tục với tập bước an toàn.

## 3. Cách đo (đo cái gì, đo như thế nào)

- **Dung lượng**: bytes file trước/sau + md5; GLB tách chunk JSON/BIN và đếm
  animation keys từ accessor (`input`/`output` trong JSON chunk).
- **Khớp/clip**: số armature, số bone, số action, tên clip; số keyframe
  trong Blender đếm từ channelbag của từng action.
- **Lệch khớp tối đa/trung bình**: so sánh quaternion từng xương tại các
  frame mẫu (mặc định mỗi 5 frame, cùng một danh sách frame đã ghim từ
  baseline) giữa file gốc và file tối ưu. Đo TRỰC TIẾP từ FCurve
  (`fc.evaluate`), không đo qua pose đã evaluate — xem §6 vì sao.
- **Quãng cổ tay (wrist travel)**: độ dài đường đi của đầu xương cổ tay
  (Hand.L / Hand.R) qua các frame mẫu, từng clip, trước/sau. Đây là
  thước đo "animation còn cử động thật không" (đã dùng cho v9: tay
  0,0 m = limb-dead).
- **Skin weights**: từng vertex group — số verts, max, mean — trước/sau
  khi nhập lại FBX; dung sai max weight 0,01.
- **Kiểm nhập lại (re-import)**: xuất xong, đọc lại file vừa xuất trong
  scene trống và đếm lại khớp/clip/keys + đo lại lệch khớp.

## 4. Bảng số trước/sau theo từng file tham chiếu

### 4.1 boss1 gốc — `boss1_rigged_14clips_14_1ua3.glb` (3.707.512 B, 22 khớp, 14 clip, 66 channel/clip, 38.764 verts, 50.000 tris, 33.660 key GLB)

| Hạng mục | Trước | Sau | Thay đổi |
|---|---|---|---|
| GLB tối ưu (script 2, mặc định) | 3.707.512 B | **3.189.160 B** | **−518.352 B (−13,98%)** |
| Key animation trong GLB | 33.660 | 1.568 | −95,3% |
| Channel animation trong GLB | 924 (14×66) | 130 | −85,9% |
| JSON chunk GLB | 201.136 B | 50.692 B | −74,8% |
| Keyframe trong Blender | 112.200 | 3.221 | −97,1% (bỏ 2.806 curve hằng + giảm 7.176 key) |
| Key sau khi nhập lại GLB tối ưu | 33.660 | 6.154 | −81,7% (importer vẫn sinh thêm curve) |
| Khớp / clip sau nhập lại | 22 / 14 | 22 / 14 | đủ |
| Lệch khớp tối đa (14 clip) | — | **0,4986°** (Run 0,0°; Cast 0,4986° cao nhất) | ngưỡng 0,5°/key, rollback 1,0°; **0 rollback** |
| Lệch khớp trung bình | — | 0,0057–0,1744°/clip | |
| Quãng cổ tay Run L/R | 0,8361 / 0,8438 m | 0,8361 / 0,8438 m | không đổi |
| Quãng cổ tay Attack_Punch L/R | 0,9896 / 0,7550 m | 0,9947 / 0,7374 m | −18 mm tay phải (≤ 0,5° khớp) |
| Quãng cổ tay Idle L/R | 0,1143 / 0,1302 m | 0,1019 / 0,1177 m | −12 mm (idle vốn chỉ ~11 cm) |
| FBX qua script 1 | — | **3.978.156 B** | lớn hơn GLB gốc (+7,3%); 22 khớp, 14/14 clip, weight OK |
| FBX của bản tối ưu (`--fbx-out`) | — | 3.980.764 B | FBX gần như không giảm (xem §5) |
| Thời gian chạy | script 1: 28,9 s; script 2: 60,7 s | | Blender 5.1.2 headless, VM |

Lệch khớp tối đa từng clip (độ, sau tối ưu, đo lại bằng nhập lại GLB):
Attack_Punch 0,4031 · Attack_Slash 0,4886 · Cast 0,4986 · Crouch 0,4541 ·
Death 0,4867 · Hit 0,4444 · Idle 0,4926 · Jump 0,4881 · Kick 0,4592 ·
Run 0,0 · Sit 0,4887 · Taunt 0,4560 · Walk 0,4718 · Wave 0,4369.

### 4.2 boss1 SMOOTHED — `boss1_rigged_14clips_SMOOTHED.glb` (4.817.112 B, 22 khớp, 14 clip, 43.032 key GLB)

| Hạng mục | Trước | Sau | Thay đổi |
|---|---|---|---|
| GLB tối ưu (script 2, mặc định) | 4.817.112 B | **3.201.092 B** | **−1.616.020 B (−33,55%)** |
| Key animation trong GLB | 43.032 | 1.911 | −95,6% |
| Keyframe trong Blender | 143.440 | 5.880 | −95,9% (bỏ 2.644 curve hằng + giảm 14.380 key) |
| Key sau khi nhập lại GLB tối ưu | 43.032 | 7.467 | −82,6% |
| Khớp / clip sau nhập lại | 22 / 14 | 22 / 14 | đủ |
| Lệch khớp tối đa (14 clip) | — | **0,4979°** (Idle 0,4979° cao nhất) | **0 rollback** |
| Lệch khớp trung bình | — | 0,0286–0,1577°/clip | |
| FBX qua script 1 | — | **3.994.812 B** | NHỎ hơn GLB gốc (−17,1%); 22 khớp, 14/14 clip, weight OK |
| FBX của bản tối ưu (`--fbx-out`) | — | 3.999.596 B | |
| Thời gian chạy | script 1: 50,3 s; script 2: 51,5 s | | |

Lệch khớp tối đa từng clip (độ): Attack_Punch 0,4509 · Attack_Slash 0,4439 ·
Cast 0,4973 · Crouch 0,4963 · Death 0,4932 · Hit 0,3637 · Idle 0,4979 ·
Jump 0,3808 · Kick 0,4846 · Run 0,2642 · Sit 0,4904 · Taunt 0,4533 ·
Walk 0,4916 · Wave 0,4597.

### 4.3 nhanvat2 v9 — `nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb` (13.762.900 B, 34 khớp, 12 clip CMU thật nhưng file chứa 24 animation = 12 clip × 2 biến thể `Tên` + `Tên_Armature`, 669.032 key GLB, 35.922 verts, 47.000 tris)

| Hạng mục | Trước | Sau | Thay đổi |
|---|---|---|---|
| GLB tối ưu (script 2, mặc định) | 13.762.900 B | **5.010.592 B** | **−8.752.308 B (−63,59%)** |
| Key animation trong GLB | 669.032 | 27.264 | −95,9% |
| JSON chunk GLB | 574.416 B | 204.272 B | −64,4% |
| Keyframe trong Blender | 2.225.818 | 105.951 | −95,2% (bỏ 6.241 curve hằng + giảm 425.805 key) |
| Key sau khi nhập lại GLB tối ưu | 669.032 | 108.888 | −83,7% |
| Khớp / animation sau nhập lại | 34 / 24 | 34 / 24 | đủ |
| Lệch khớp tối đa (24 animation) | — | **0,4999°** (Combo 0,4999° cao nhất; 12 clip thật 0,4713–0,4999°) | **0 rollback** |
| Lệch khớp trung bình | — | 0,0211–0,2432°/animation | |
| Quãng cổ tay Walk bone_9 / bone_19 | 1,0758 / 1,4203 m | 1,0716 / 1,4046 m | −4 mm / −16 mm |
| Quãng cổ tay Run bone_9 / bone_19 | 0,5991 / 0,6507 m | 0,5981 / 0,6491 m | −1 mm / −2 mm |
| Quãng cổ tay Attack bone_9 / bone_19 | 1,2712 / 3,8673 m | 1,2569 / 3,8629 m | −14 mm / −4 mm |
| Quãng cổ tay Idle bone_9 / bone_19 | 0,5747 / 0,7028 m | 0,5515 / 0,6918 m | −23 mm / −11 mm |
| FBX qua script 1 | 13.762.900 B | **6.854.300 B** | **−50,2%**; 34 khớp, 24/24 animation, weight OK |
| FBX của bản tối ưu (`--fbx-out`) | — | 6.835.660 B | |
| Thời gian chạy | script 1: 76,4 s; script 2: 4 m 21 s | | |

Lệch khớp tối đa 12 clip thật (độ): Attack 0,4995 · Bow 0,4990 ·
Combo 0,4999 · Cross 0,4996 · Idle 0,4859 · Jab 0,4932 · Jump 0,4976 ·
Run 0,4959 · Slash 0,4871 · Thrust 0,4996 · Walk 0,4713 · Wave 0,4983.
(Các biến thể `*_Armature` lệch 0,3315–0,4985°, cùng ngưỡng.)

### 4.4 nhanvat3 v9 — `nhanvat3_1_mixamo_202203_CMU_Animated_v9.glb` (13.957.816 B, 34 khớp, 12 clip CMU, 24 animation, 669.032 key GLB, 36.554 verts, 47.000 tris)

| Hạng mục | Trước | Sau | Thay đổi |
|---|---|---|---|
| GLB tối ưu (script 2, mặc định) | 13.957.816 B | **5.206.528 B** | **−8.751.288 B (−62,70%)** |
| Key animation trong GLB | 669.032 | 27.268 | −95,9% |
| JSON chunk GLB | 574.424 B | 205.256 B | −64,3% |
| Keyframe trong Blender | 2.225.818 | 105.943 | −95,2% (bỏ 6.241 curve hằng + giảm 427.089 key) |
| Key sau khi nhập lại GLB tối ưu | 669.032 | 108.898 | −83,7% |
| Khớp / animation sau nhập lại | 34 / 24 | 34 / 24 | đủ |
| Lệch khớp tối đa (24 animation) | — | **0,4998°** (Combo 0,4998° cao nhất; 12 clip thật 0,4713–0,4998°) | **0 rollback** |
| Lệch khớp trung bình | — | 0,0211–0,2432°/animation | |
| Quãng cổ tay Walk bone_9 / bone_19 | 1,1825 / 1,5858 m | 1,1789 / 1,5698 m | −4 mm / −16 mm |
| Quãng cổ tay Run bone_9 / bone_19 | 0,6704 / 0,7199 m | 0,6691 / 0,7182 m | −1 mm / −2 mm |
| Quãng cổ tay Attack bone_9 / bone_19 | 1,2485 / 3,9898 m | 1,2342 / 3,9860 m | −14 mm / −4 mm |
| Quãng cổ tay Idle bone_9 / bone_19 | 0,5929 / 0,7076 m | 0,5705 / 0,6970 m | −22 mm / −11 mm |
| FBX qua script 1 | 13.957.816 B | **6.923.276 B** | **−50,4%**; 34 khớp, 24/24 animation, weight OK |
| FBX của bản tối ưu (`--fbx-out`) | — | 6.905.580 B | |
| Thời gian chạy | script 1: 82,3 s; script 2: ~4 m 15 s | | |

Lệch khớp tối đa 12 clip thật (độ): Attack 0,4995 · Bow 0,4990 ·
Combo 0,4998 · Cross 0,4996 · Idle 0,4858 · Jab 0,4932 · Jump 0,4976 ·
Run 0,4959 · Slash 0,4871 · Thrust 0,4996 · Walk 0,4713 · Wave 0,4983.

Ghi chú: xương cổ tay nv2/nv3 đo theo tên UniRig `bone_9` / `bone_19`
(rig đặt tên `bone_0`…`bone_33`, không có tên Hand/Wrist; theo đo v9,
bone_9/bone_19 là cổ tay). Trái/phải không phân biệt được từ tên nên báo
là `A_bone_9` / `B_bone_19`.

### 4.5 Tổng dung lượng (4 file tham chiếu)

| | Trước (GLB gốc) | Sau tối ưu (GLB) | Sau tối ưu (FBX) |
|---|---|---|---|
| boss1 gốc | 3.707.512 B | 3.189.160 B (−13,98%) | 3.978.156 B (+7,3%) |
| boss1 SMOOTHED | 4.817.112 B | 3.201.092 B (−33,55%) | 3.994.812 B (−17,1%) |
| nv2 v9 | 13.762.900 B | 5.010.592 B (−63,59%) | 6.854.300 B (−50,2%) |
| nv3 v9 | 13.957.816 B | 5.206.528 B (−62,70%) | 6.923.276 B (−50,4%) |
| **Tổng 4 file** | **36.245.340 B (~34,6 MB)** | **16.607.372 B (~15,8 MB, −54,2%)** | **21.750.544 B (~20,7 MB, −40,0%)** |

Tỉ lệ giảm % tổng file bị giới hạn bởi mesh + texture: sau khi animation
đã gọn (chỉ còn ~1,5–1,9k key), phần còn lại ~3,1 MB của boss1 là BIN
mesh (38.764 verts / 50.000 tris) + 3 texture. Muốn giảm thêm phải giảm
mesh/texture ở trang export-optimizer (builder 1/2), không phải ở Blender.
Ngược lại, file animation dày (nv2/nv3: 669.032 key) giảm tới ~63% chỉ
nhờ gọn animation — vì animation chiếm phần lớn file.

## 5. Những gì đã đo được thêm (không nằm trong bảng chính)

- **FBX không giảm theo keyframe**: FBX của bản tối ưu (3.980.764 B) gần
  như bằng FBX của bản gốc (3.978.156 B) dù keyframe đã giảm 97%.
  Nguyên nhân: FBX exporter bake animation gần như theo từng frame bất kể
  keyframe gốc. Ngược lại, FBX của file SMOOTHED (3.994.812 B) lại nhỏ hơn
  GLB SMOOTHED (4.817.112 B) vì GLB SMOOTHED chứa animation accessor dày
  đặc (2.680 accessor, JSON 564.848 B) mà FBX không giữ.
- **`--force-sampling` (exporter bake từng frame) phá gần hết lợi ích giảm
  key**: boss1 gốc với force-sampling BẬT: GLB 3.341.624 B (−9,87%),
  6.229 key, 924 channel, JSON 150.984 B. TẮT (mặc định của script):
  3.189.160 B (−13,98%), 1.568 key, 130 channel, JSON 50.692 B — cùng
  lệch tối đa 0,4986°. Dùng `--force-sampling` chỉ khi trình xem đích
  không đọc đúng keyframe thưa.
- **FBX importer đổi tên take**: nhập lại FBX, Blender đặt tên action
  thành `BossRig|BossRig|<Clip>` (vd `BossRig|BossRig|Idle`). Script 1
  chuẩn hóa tên (lấy phần sau `|` cuối) trước khi so khớp; 14/14 clip
  đều đủ, chỉ là tên hiển thị.
- **Vertex group `Root` rỗng bị rớt khi qua FBX**: glTF importer tạo group
  `Root` với 0 verts / max weight 0,0 (xương Root không skin verts nào);
  FBX round-trip bỏ group này. Script 1 báo ở `dropped_empty_groups`,
  không tính là lỗi weight.
- **Verts tăng nhẹ khi qua GLB round-trip**: GLB gốc 38.764 verts → nhập
  Blender 38.806 (+42 do tách đỉnh ở UV seam) → xuất GLB tối ưu rồi nhập
  lại 38.814 (+8). Script 2 cho dung sai verts 0,1% và ghi `verts_delta`.
- **nv2/nv3 chứa animation trùng**: mỗi clip CMU có 2 animation
  (`Attack` và `Attack_Armature`, …) — 24 animation cho 12 clip. Cả hai
  đều được giữ nguyên qua tối ưu (script không gộp/trừ clip trùng; việc
  gộp là quyết định của user — gộp sẽ giảm thêm ~50% key animation).

## 6. Hai cái bẫy đã gặp khi đo (và cách sửa) — đọc trước khi tin số đo

1. **Công thức góc quaternion `2·acos(|dot|)` có sàn nhiễu ~0,04° với
   quaternion float32.** `acos(1−ε) ≈ √(2ε)` khuếch đại sai số làm tròn
   float32 thành 0,0396° — hai pose GIỐNG HỆT nhau vẫn báo lệch 0,0396°.
   Sửa: góc = `2·atan2(|phần vector của q1⁻¹·q2|, |w|)` (hàm
   `quat_angle_deg()`), ổn định tại 0.
2. **Pose sampling sau khi đổi action + sửa FCurve trả về pose CŨ ở frame
   đầu tiên.** Đã đo trên boss1: frame đầu của Hit/Idle/Taunt/Wave/Sit
   sau khi bỏ curve hằng vẫn mang pose của action trước đó (lệch ảo tới
   72°/86°/24°/8°), trong khi đánh giá trực tiếp FCurve cùng frame đó
   đọc 0,0000x°. Lệnh `view_layer.update()` thêm hay set frame 2 lần
   đều KHÔNG sửa được. Sửa: lệch khớp đo trực tiếp từ FCurve
   (`sample_rotations()`); quãng cổ tay vẫn đo qua pose nhưng BỎ frame
   đầu tiên khỏi đường đi.
3. **Blender 5.1 dùng action phân lớp (slotted, từ 4.4)**: FCurve không
   còn ở `action.fcurves` mà ở `layer → strip → channelbag`
   (`strip.channelbags`, một cái mỗi slot). Script đọc/ghi qua
   channelbag; `action_slot` phải set cùng với `action` khi chuyển clip
   để armature evaluate đúng action.
4. **Blender trả exit code 0 cả khi script Python traceback.** Cả hai
   script bọc `main()` để lỗi không xử lý được thoát 2 kèm traceback —
   đừng tin exit code của Blender nếu không có bọc này.

## 7. Giới hạn thật (chưa làm được / chưa kiểm)

- **Không có Draco / meshopt encoder trong trình duyệt**: nén mesh bằng
  Draco/meshopt cần encoder native (WASM Draco có sẵn nhưng không nằm
  trong phạm vi script Blender này); tỉ lệ giảm lớn nhất còn lại nằm ở
  mesh/texture, thuộc về trang export-optimizer (builder 1/2).
- **Trình duyệt không xuất trực tiếp FBX**: FBX chỉ xuất được qua script
  Blender này (xem §2 bước 6). File FBX xuất ra không kèm texture
  (exporter báo `missing 'textures/packed/boss_1_glb_basecolor'` —
  texture GLB dạng packed không copy được sang FBX bằng `path_mode=COPY`).
- **Blender headless trên VM giới hạn RAM ~1,2–1,8 GB khả dụng**:
  file nv2/nv3 ~14 MB, 669.032 key, 2.225.818 keyframe Blender chạy
  được, làm từng file một, đóng Blender giữa các lần chạy (script 1
  nv2 76,4 s / nv3 82,3 s; script 2 nv2 4 m 21 s / nv3 ~4 m 15 s; RAM
  khả dụng tụt tới ~0,8 GB lúc chạy script 2 nv2 nhưng không OOM);
  chưa thử file lớn hơn.
- **Chưa kiểm trên điện thoại thật**: mọi số trên đều đo trên VM (CPU,
  không GPU). File GLB/FBX tối ưu chưa được mở thử trên trình duyệt
  điện thoại của user. Ngoài ra quãng cổ tay nv2/nv3 đo theo tên UniRig
  `bone_9`/`bone_19` (không phân biệt được trái/phải từ tên).
- **Chưa kiểm biến dạng bằng mắt**: script kiểm bằng số (khớp/clip/
  weight/lệch góc/quãng cổ tay), chưa render ảnh kiểm tra tư thế như
  quy trình rig/animation (không GPU trên VM nên không render EEVEE).
- **FBX export không xác định (non-deterministic)**: chạy 2 lần cùng input
  cho md5 khác nhau (vd boss1 FBX `2e17b5…` rồi `a0ae5a…`); so sánh FBX
  phải so bằng số đo, không so md5.
- **Script 2 không giảm mesh/texture, không lượng tử hóa, không resample
  tần số**: các bước đó thuộc trang export-optimizer; script chỉ làm
  bỏ track hằng + giảm keyframe + xuất GLB/FBX + đo lại.

## 8. Bằng chứng

Thư mục `~/workspace/export-optimizer-test/` (tiền tố `blender-`; file
GLB/FBX nhị phân CHỈ ở đây, không vào repo):

| File | Nội dung |
|---|---|
| `blender-boss1-fbx.log` | log script 1 boss1 gốc (EXIT 0, 28,9 s) |
| `blender-boss1-original.fbx` | 3.978.156 B, md5 `a0ae5a35d9fc…` |
| `blender-boss1-opt.log` | log script 2 boss1 gốc (EXIT 0, 60,7 s) |
| `blender-boss1-original-optimized.glb` | 3.189.160 B, md5 `5713b65ae9ec…` |
| `blender-boss1-original-optimized.fbx` | 3.980.764 B, md5 `e273e9012290…` |
| `blender-boss1-original-optimized-forcesampled.glb` | 3.341.624 B (so sánh `--force-sampling`) |
| `blender-boss1-smoothed-fbx.log` | log script 1 SMOOTHED (EXIT 0, 50,3 s) |
| `blender-boss1-smoothed.fbx` | 3.994.812 B, md5 `e460f392d377…` |
| `blender-boss1-smoothed-opt.log` | log script 2 SMOOTHED (EXIT 0, 51,5 s) |
| `blender-boss1-smoothed-optimized.glb` | 3.201.092 B, md5 `5f42a47be0a5…` |
| `blender-boss1-smoothed-optimized.fbx` | 3.999.596 B, md5 `42e7783f262e…` |
| `blender-boss1-opt-nfs.log` | log chạy thử `--no-force-sampling` boss1 gốc (so sánh §5; file này đã bị thay bằng mặc định mới, log giữ lại làm bằng chứng so sánh) |
| `blender-nv2-fbx.log` | log script 1 nv2 (EXIT 0, 76,4 s) |
| `blender-nv2.fbx` | 6.854.300 B, md5 `66da70279e49…` |
| `blender-nv2-opt.log` | log script 2 nv2, lần chạy lại sau khi sửa tìm cổ tay UniRig (EXIT 0, ~4 m 15 s) |
| `blender-nv2-optimized.glb` | 5.010.592 B, md5 `b90d0df4d388…` |
| `blender-nv2-optimized.fbx` | 6.835.660 B, md5 `7113e3e27be6…` |
| `blender-nv3-fbx.log` | log script 1 nv3 (EXIT 0, 82,3 s) |
| `blender-nv3.fbx` | 6.923.276 B, md5 `b39ad0eb35f4…` |
| `blender-nv3-opt.log` | log script 2 nv3 (EXIT 0, ~4 m 15 s) |
| `blender-nv3-optimized.glb` | 5.206.528 B, md5 `ed9875d24c33…` |
| `blender-nv3-optimized.fbx` | 6.905.580 B, md5 `8e510ac33095…` |

## 9. Kết luận ngắn

- Script Blender 5.1 đã chạy thật và kiểm thật trên 4/4 file (boss1 gốc,
  boss1 SMOOTHED, nv2, nv3): GLB tối ưu giảm 14–64% (tổng 36.245.340 B
  → 16.607.372 B, −54,2%), key animation giảm 95–97%, lệch khớp tối đa
  ≤ 0,5° (0,4979–0,4999°), đủ khớp/clip, weight đúng, quãng cổ tay giữ
  gần như nguyên (lệch ≤ 23 mm), 0 rollback ở lần chạy cuối.
- FBX qua Blender giảm mạnh nhất ở file animation dày (nv2: −50,2%;
  nv3: −50,4%; SMOOTHED: −17,1%) nhưng gần như không giảm ở boss1 gốc
  (+7,3% so với GLB gốc) vì FBX bake animation theo frame.
- Phần giảm tiếp theo nằm ở mesh/texture (trang export-optimizer) và
  gộp animation trùng của nv2/nv3 — ngoài phạm vi 2 script này.
