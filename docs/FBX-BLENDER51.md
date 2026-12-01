# FBX bằng script Blender 5.1 — BVH (từ video) → Auto Rig Gen AI Pro → FBX

Pipeline này chạy trên **Blender 5.1 thật ở PC** (không chạy trong trình duyệt
điện thoại). FBX được xuất ra từ Blender, không xuất trực tiếp trong trình
duyệt. Các bước:

```
video (quay người thật)
  → trang web trích BVH (MediaPipe/MoveNet, xuất file .bvh)
  → scripts/bvh_to_fbx_blender51.py   (nhập BVH + nhân vật, retarget, xuất FBX)
  → scripts/autorig_genai_blender51.py (nhân vật mesh-only: đo landmark,
     đặt xương kiểu Auto Rig Pro Gen AI, bind da, verify, tự sửa)
  → file .fbx dùng được trong Blender / Unity / Unreal / Mixamo
```

Hai script đều chạy được ở 2 chế độ: dòng lệnh (`blender -b --python ...`)
và mở trong tab **Scripting** của Blender rồi bấm Run (xem mục 3).

## 1. Chuẩn bị

- **Blender 5.1** (bản 5.1.2 đã thử; Blender 4.x không dùng được — script
  dùng API action/layer của 5.1). Mở Blender trên PC, không cần GPU.
- **File BVH**: trích từ video ở trang web (31 khớp kiểu CMU, 120 fps hoặc
  24 fps đều được; script tự đọc fps trong file). Ví dụ đã thử:
  `motion-clips/cmu-12/02_01.bvh` (Walk, 344 frame, 120 fps) và
  `monk-form-mocap/MonkForm.bvh` (bài quyền Thiếu Lâm, 240 frame, 24 fps).
- **File nhân vật**: `.glb` hoặc `.fbx`:
  - Đã rig sẵn (21 khớp Mixamo, ví dụ `nhanvat2_Rigged.glb`): dùng thẳng
    cho script BVH→FBX.
  - Mesh-only (ví dụ `nhanvat2_1.glb`, cao 1,0 m, 50.000 tris): chạy
    script auto-rig trước để có rig, rồi mới retarget BVH lên rig đó.

## 2. Chạy bằng dòng lệnh (khuyên dùng — log rõ ràng)

Mở Command Prompt / PowerShell tại thư mục chứa `blender.exe`:

```bat
REM --- Bước A (chỉ khi nhân vật chưa có rig): auto-rig ---
blender -b --python scripts\autorig_genai_blender51.py -- ^
  --mesh nhanvat2_1.glb --profile basic35 ^
  --out nv2-autorig35

REM --- Bước B: BVH -> FBX ---
blender -b --python scripts\bvh_to_fbx_blender51.py -- ^
  --bvh 02_01.bvh --char nhanvat2_Rigged.glb ^
  --out nv2-walk.fbx --clip Walk
```

Tham số:

| Tham số | Ý nghĩa |
|---|---|
| `bvh_to_fbx_blender51.py --bvh` | file BVH đầu vào (bắt buộc) |
| `--char` | nhân vật `.glb` / `.fbx` đã rig (bắt buộc) |
| `--out` | file FBX xuất ra (bắt buộc); kèm file `.blend` cùng tên để kiểm lại |
| `--clip` | tên clip trong FBX (mặc định: tên file BVH) |
| `--scale auto` / `FLOAT` | tỉ lệ BVH→mét. Mặc định `auto` = chiều cao hông đích / chiều cao hông thấp nhất của BVH (giữ chân chạm đất, xem mục 5) |
| `--no-root-motion` | nhân vật đứng yên một chỗ (không di chuyển theo BVH) |
| `--frames N` | chỉ bake N frame đầu (để thử nhanh) |
| `--fps FPS` | ép fps của scene (mặc định: fps trong file BVH) |
| `autorig_genai_blender51.py --mesh` | file mesh-only `.glb` / `.fbx` / `.blend` (bắt buộc) |
| `--profile basic35` / `standard64` | 35 khớp kiểu Mixamo, hoặc 64 khớp chuẩn (mặc định `basic35`) |
| `--out PREFIX` | tiền tố file ra: `.fbx` + `.blend` + `-joints.json` + `-verify.json` |
| `--rounds N` | số vòng tự sửa tối đa (mặc định 3) |

Khi chạy xong, script in log từng bước (đo, map xương, bake từng 100 frame,
verify) và một khối JSON giữa `BVH2FBX_JSON_BEGIN` / `BVH2FBX_JSON_END`
(số xương, số frame, tay vung, root travel, tỉ lệ) — giữ lại log này làm
bằng chứng.

## 3. Chạy trong giao diện Blender (tab Scripting)

1. Mở Blender 5.1 → tab **Scripting** ở trên cùng.
2. Bấm **Open** → chọn `scripts/bvh_to_fbx_blender51.py`
   (hoặc `scripts/autorig_genai_blender51.py`).
3. Sửa 3 dòng đường dẫn ở cuối file trong phần `if __name__ == "__main__":`
   — hoặc đơn giản hơn: bấm **Run Script**, script sẽ hỏi đường dẫn bằng
   hộp thoại chọn file của Blender (BVH → nhân vật → chỗ lưu FBX).
   Với auto-rig: chọn file mesh, chọn profile `basic35` / `standard64`
   trong hộp thoại.
4. Xem kết quả trong cửa sổ **System Console** (menu Window → Toggle
   System Console, trên Windows) — cùng log như chạy dòng lệnh.
5. File FBX + file `.blend` cùng tên xuất hiện ở thư mục đã chọn.
   Mở file `.blend` để xem lại nhân vật + clip trước khi dùng FBX.

## 4. Kiểm tra FBX xuất ra (bắt buộc trước khi dùng)

1. Blender mới: **File → Import → FBX** → chọn file FBX vừa xuất.
2. Kiểm: đủ xương (Walk/MonkForm trên nv2: **21 bones**), đủ frame
   (Walk **344 frame**, MonkForm **240 frame**), tua thử vài frame —
   nhân vật phải đi/múa, không biến dạng, chân chạm đất lúc tiếp đất.
3. Số đo thật trên VM (Blender 5.1.2 headless, xem bằng chứng trong
   `fbx-mocap-test/blender51/`):

| Kiểm tra | Walk CMU 02_01 → nv2 | MonkForm → nv2 |
|---|---|---|
| Xương khi import lại | 21 bones, 219 fcurves, 344 keys/fcurve, frame 2–345* | 21 bones, 219 fcurves, 240 frame |
| Tay vung (steady, 75% cuối) | L trước/sau **0,216 m**, ngang 0,029 m; R **0,274 m**, ngang 0,064 m | L trước/sau 0,630 m; R 0,374 m (bài quyền vung tay lớn) |
| Tương quan tay L/R (trước/sau) | **−0,86 / −0,89** (gốc BVH: −0,87) | — |
| Chân thấp nhất (mắt cá) | **0,085 m** (gốc: 0,027 m; sàn lý thuyết 0,080 m) | L 0,178 m / R 0,202 m (xem mục 5) |
| Góc gối / khuỷu | — | gối L 1–75° / R 15–40°; khuỷu L 24–84° / R 23–103° — khớp đúng báo cáo mocap gốc (gối 1–75°, khuỷu 24–103°) |
| Root travel | 1,733 m (đi thật) | 0,0006 m (đứng một chỗ) |
| Tỉ lệ BVH→mét (auto) | 0,029091 | 0,875896 |

\* FBX export/import lệch +1 frame (key ở frame 2–345 thay vì 1–344),
đủ 344 key — là đặc tính của FBX, không mất frame.

Ảnh bằng chứng (stick-figure + mesh point-cloud, xem bằng mắt):
`nv2-walk-f150.png` (giữa bước đi), `nv2-walk-f12.png` (lúc chân chạm
đất), `nv2-monkform-f165.png` (tấn sâu), `nv2-autorig35-tpose.png`
(rig mới đặt). Mesh bám đúng xương, không biến dạng.

## 5. Giới hạn thật (đo được, không nói chung chung)

1. **Chỉ chạy trên Blender 5.1 ở PC.** Không chạy trong trình duyệt
   điện thoại; FBX xuất từ Blender chứ không xuất trực tiếp trong trình
   duyệt. Trên VM không GPU, render viewport Workbench không chạy được
   (thiếu `libEGL.so.1`; thử dùng `libEGL.so` của Chromium thì segfault)
   nên bằng chứng hình ảnh là stick-figure + mesh point-cloud vẽ bằng
   matplotlib, không phải ảnh render.
2. **Đo landmark THUA tỉ lệ chiều cao trên chibi nv2 — kể cả trên
   Blender.** Auto-rig đo từ hình học mesh (cổ = chỗ hẹp nhất dưới đầu,
   hông = điểm tách chân, khuỷu/gối = điểm cong, cổ tay/cổ chân, đỉnh
   đầu, chuỗi cột sống) rồi so với xương thật của file
   `nhanvat2_Rigged.glb`:
   - Landmark đo được: lệch trung bình **61,1 mm** (tệ nhất 244,5 mm),
     so với ground truth trung bình **83,7 mm** (tệ nhất 331,5 mm —
     tay phải, do chuỗi trace cổ tay phải kẹt trong tay áo).
   - Tỉ lệ chiều cao (fallback): lệch trung bình **63,6 mm** (tệ nhất
     102,0 mm) — **tốt hơn đo landmark**.
   - Kết luận giống bản web trước đây (99,2 mm so với 66,6 mm): trên
     chibi nv2, đo landmark KHÔNG luôn tốt hơn tỉ lệ chiều cao. Script
     vẫn ưu tiên đo, nhưng mọi điểm đặt bằng tỉ lệ đều ghi rõ
     `fallback-ratio` trong `-joints.json`, không giấu.
3. **Cổng neck KHÔNG qua được trên nv2 (cả basic35 lẫn standard64).**
   Chibi này không có cổ thật: 0 đỉnh trong cột cổ, lát cắt hẹp nhất
   358,0 mm so với ngực 200,0 mm → cổ đặt bằng tỉ lệ (fallback).
   Điểm verify **90,0/100** cả hai profile (testRig ✓, mapping ✓ 23/23,
   neck ✗, poses ✓ 4/4) → **OVERALL FAIL một cách trung thực**.
   Rig vẫn dùng được (35/64 xương, bind da OK), nhưng đừng báo là PASS.
   Lỗi chưa sửa được sau 3 vòng: đối xứng tay (chuỗi trace tay phải
   ngắn hơn tay trái 78,9%) và cổng neck.
4. **Chân có thể nổi khỏi sàn khi tỉ lệ chân khác xa.** Tỉ lệ `auto`
   khớp theo chiều cao hông nên chân Walk gần chạm đất (mắt cá thấp nhất
   0,085 m so với sàn lý thuyết 0,080 m). Nhưng MonkForm: chân BVH dài
   0,645 m (đã tỉ lệ) so với chân nv2 chỉ 0,40 m (tỉ lệ 0,62) — cùng góc
   khớp, chân ngắn không với tới sàn khi tấn sâu → mắt cá thấp nhất
   0,178–0,202 m. Đây là giới hạn của khớp theo hông khi tỉ lệ chân
   lệch lớn, không phải lỗi truyền góc (góc gối/khuỷu khớp đúng số gốc).
   Khắc phục thật cần IK bám sàn theo từng frame — chưa làm, để vòng sau.
5. **Tay vung trước/sau lớn hơn gốc một chút.** Walk: L 0,216 m so với
   gốc 0,141 m; R 0,274 m so với 0,215 m. Góc vung cánh tay chỉ lệch
   3–8° so với gốc; phần chênh còn lại do tay chibi dài hơn
   (0,30 m so với 0,277 m) và vai rộng hơn (xoay hông kéo cổ tay).
   Pha vung thì đúng (tương quan −0,86 so với gốc −0,87).
6. **BVH từ video có quy ước khác BVH CMU.** File MonkForm lưu chuyển
   động của đùi ở khớp cha `LHipJoint` và của cánh tay ở `LeftShoulder`,
   để `LeftUpLeg` / `LeftArm` = 0 tuyệt đối. Script tự thay thế: đùi ←
   `LHipJoint`, cánh tay ← `LeftShoulder` (vai/xương đòn lúc đó đứng yên
   — chấp nhận được vì xương đòn chỉ dài ~5 cm), ghi rõ `SUBSTITUTE:`
   trong log. Ghép được **18/23** role (thiếu: cổ, 2 vai, 2 ngón chân).
   CMU ghép **21/23** (thiếu 2 vai — khớp vai của CMU cũng là dummy 0).
7. **Clip CMU bắt đầu bằng tư thế T-pose** (vài frame đầu để hiệu chuẩn)
   rồi mới đi — tay vung toàn clip bị nhiễu bởi đoạn này; số đo tay vung
   trong log lấy 75% cuối clip để tránh nhiễu.
8. **Không đẩy GitHub trong vòng này.** Script + docs chỉ nằm trong repo
   local; file FBX/GLB nặng không đẩy lên GitHub (đúng quy tắc text-only).

## 6. Phương pháp retarget (để dev đọc)

- Parser BVH thuần Python (khớp theo dấu `{}`), kênh xoay theo thứ tự
  DFS của cây (khớp với thứ tự cột MOTION); End Site giữ lại để tính
  chiều cao. Khớp dummy = xoay = 0 trên mọi frame mẫu (đo thật, không
  đoán tên).
- Map xương: bảng 23 role + `ROLE_FALLBACKS` port y nguyên từ
  `js/mapping.js`, áp cho cả hai phía (BVH và nhân vật). Xương dùng
  chung (Spine1 phục vụ spine2/chest/upperChest) được báo `shared`.
- Truyền xoay bằng **khung hướng nghỉ** (rest-direction frame), không
  phải world-delta thuần:
  `R_target = R_src_anim · F_src · F_tgt⁻¹ · R_tgt_rest`, với `F` là
  khung trực chuẩn dựng từ hướng xương lúc nghỉ + hướng trước của nhân
  vật. Lý do: BVH nghỉ ở T-pose (đùi chéo ra 20°, tay ngang), còn rig
  Mixamo nghỉ tay chân thẳng đứng — world-delta thuần mang 20° chéo đó
  sang (bản đầu: chân nổi 0,111 m, tương quan tay −0,5). Sau khi sửa
  bằng khung hướng nghỉ: chân 0,085 m, tương quan tay −0,86.
- Tỉ lệ `auto` = hông đích / hông BVH thấp nhất (lúc chân chạm đất),
  không phải khớp tổng chiều cao (khớp chiều cao sẽ nổi chân ~0,18 m
  vì chân chibi ngắn hơn chân CMU theo tỉ lệ).
- Vị trí gốc (root) = vị trí BVH đã tỉ lệ, trừ XZ của frame 1 để clip
  bắt đầu ở gốc tọa độ (BVH CMU bắt đầu ở XZ (0,303, 0,876) m trong
  vùng quay). Chiều cao Z giữ nguyên như BVH.
- Chỉ bake xương đã map; xương chưa map giữ tư thế nghỉ. Keyframe
  location + quaternion cho từng frame.

## 7. Phương pháp auto-rig (để dev đọc)

Port đúng `js/autorig-measure.js` → `js/autorig-place.js` →
`js/autorig-verify.js`, tái dùng toán hinge-roll của
`scripts/rebuild_rig_blender51.py` /
`scripts/fix_arm_rig_blender51.py`:

- **Đo**: headTop/headCenter; cổ = lát cắt hẹp nhất + cột cổ (thử 2 lần);
  vai = nửa rộng thân qua histogram X (neo z = 0,78H, ghi là neo tỉ lệ);
  tay = trace chuỗi centroid lát cắt (cổ tay = cuối chuỗi − 0,08H tay,
  khuỷu = điểm lệch nhất hoặc trung điểm, loại lệch ngược do tà áo);
  chân = cụm chân trong hộp (loại tà áo), hông = centroid dải háng,
  cổ chân = centroid dải [0,03H, 0,09H]; cột sống 4 điểm nội suy;
  hướng mặt = hướng ngón chân.
- **Đặt xương**: basic35 / standard64 theo danh sách + quan hệ cha-con
  trong `js/rig.js`; đo trực tiếp, twist nội suy, bàn chân / ngón tay /
  mặt đặt bằng tỉ lệ và gắn cờ fallback.
- **Bind da**: `parent_set(type='ARMATURE_AUTO')`.
- **Verify** đúng cổng của `js/autorig-verify.js`: Test Rig ≥ 70,
  mapping ≥ 0,8 (23 role), neck usable, poses ≥ 0,5. Điểm 0–100 từ số
  xương, khớp trong mesh, đối xứng, hinge, lệch khuỷu, drift khi gập.
- **Tự sửa** tối đa N vòng (mặc định 3): roll lại hinge CUỐI CÙNG
  (đầu di chuyển làm hỏng roll), chỉ snap khớp nào ngoài mesh + fallback
  + thuộc danh sách lõi (không bao giờ snap khớp đo được, khớp trong
  thân, ngón tay — đốt sống nằm sâu trong thân ~100 mm là đúng thiết kế).
- **Không báo PASS khi cổng chưa qua** — xem mục 5.3.
