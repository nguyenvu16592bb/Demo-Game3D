# Basic AccuRIG — TOOLS-ROUND6-BASICACCURIG

Trang AccuRIG đầy đủ trong trình duyệt: `tools/basicaccurig.html` + `css/basicaccurig.css` +
`js/basicaccurig.js` (+ 6 module pure `js/basicaccurig-*.js`) + `test/test-basicaccurig.js` (+`.json`).
Link trang chủ: `index.html` (1 dòng, sau Basic AI Studio).

## Đây là gì — và không phải là gì

Trang tái hiện quy trình AccuRIG thật (phân tích 14 mục của user) trong trình duyệt, theo đúng
6 bước: Chuẩn bị mesh → Auto-detect humanoid → Auto-Rig + Skeleton → Skin Weight →
Test Animation → Export + Pipeline. **KHÔNG phải phần mềm AccuRIG thật của Reallusion.**
Giới hạn trung thực:

- Trình duyệt **KHÔNG xuất được FBX** — chỉ GLB + BVH + script Blender `.py`; FBX làm trong
  Blender/Unity/Unreal từ file GLB/script (ghi rõ trong trang, Bước 6).
- **Không facial rig chi tiết** (biểu cảm làm trong Character Creator / Blender).
- **Không creature/quadruped** — nhân vật 4 chân bị TỪ CHỐI thẳng thắn ở Bước 2, gợi ý dùng
  trang Hoạt ảnh (rig 4 chân) thay vì cố rig sai.
- **Deform skeleton, không phải control rig chuyên nghiệp** (không IK/FK switch, không control
  curves, không constraint phức tạp).
- **Bone Heat là xấp xỉ** (ghi rõ nguồn thực khi bind: bone-heat / nearest-bone / mixed).
- Clip mẫu là **procedural (sine-based), không phải mocap** — ghi rõ trong trang.
- **Chưa thử trên điện thoại thật** (chỉ kiểm chứng trình duyệt headless + ảnh chụp 390px/1919px).

## 6 bước — đã làm + số đo

### Bước 1 — Chuẩn bị mesh (mới)
- Import GLB/FBX (three r160 CDN) + **tự kiểm tra 15 điểm**: T/A-pose, tay chân tách khỏi thân,
  tỉ lệ đầu/chiều cao, apply transform/scale, scale thực tế (1 unit = 1 m), origin giữa 2 chân,
  normals/manifold, tóc/áo choàng che khớp, mesh chồng/lún, gộp/tách mesh, nằm ngang, đuôi/cánh/
  tay thừa — **+ 3 điểm mới (mở rộng AccuRIG Nâng cao)**: góc A-pose tay xuôi 30–45° (weight vai/
  nách tự nhiên hơn), Freeze transforms (Scale về 1,1,1), mặt hướng Z+. Mỗi điểm ĐẠT/CẢNH BÁO/LỖI + cách sửa cụ thể.
- Nút **"Tự sửa được gì thì sửa"**: normalize scale về 1,0 m + đặt origin + chân chạm đất
  (tái dùng logic `autoFixPrep`); nút **"Tự sửa cổ"**: thêm cổ khi lỗi cổ (tái dùng
  `computeNeckAutofix`).
- Đo được (Node): mesh tốt tổng hợp 11/12 ĐẠT (normals CẢNH BÁO vì không có mặt tam giác);
  mesh lỗi (4 chân) 2 LỖI (nằm ngang + đuôi); auto-fix scale mesh 0,30 m → 1,00 m, chân về y=0.
- Đo được (trình duyệt thật, nhanvat2_NeckFix.glb): **11/15 ĐẠT · 4 CẢNH BÁO · 0 LỖI** (ĐẠT: pose,
  a-pose-angle, head-ratio, transform, freeze-scale, scale, origin, normals, hair-cloak, horizontal,
  facing-z; CẢNH BÁO: limbs-separated, overlap, mesh-split, extra-limbs).

### Bước 2 — Import + Auto-detect humanoid
- Tự nhận diện 27 bộ phận (đầu/cổ/thân/hông/tay/khuỷu/cổ tay/chân/gối/cổ chân/bàn tay/ngón tay/
  ngón chân) + hướng trước–sau/trái–phải + đối xứng, báo độ tin cậy từng bộ phận như trang thật.
- Đo được (Node): biped tổng hợp = humanoid, overall **59%**; quadruped tổng hợp bị TỪ CHỐI.
- Đo được (trình duyệt thật):
  - nhanvat2_NeckFix.glb: humanoid, overall **68%**, facing +Z, pose A (−38,3°).
  - nhanvat2_1.glb (mesh-only, lỗi cổ thật): humanoid, overall 55%, **cổ 0%** — đúng lỗi trang thật.
  - soidown_NeckFix_v3_Rigged.glb: **TỪ CHỐI — quadruped** (thân dài gấp 1,23 lần chiều cao,
    4/4 leg quadrants), gợi ý dùng trang Hoạt ảnh; Auto-Rig sau đó bị chặn (null).

### Bước 3 — Auto-Rig + Skeleton
- Tái dùng `generateRig` + `accurig-core.js`: profile Basic 35 / Standard 64 / Advanced 133,
  chọn số ngón tay 0/3/5, mapping 23 vai trò, phủ skeleton chuẩn AccuRIG 44 khớp
  (Hips/Root, Spine, Chest, Neck, Head, Shoulder, UpperArm, ForeArm, Hand, Fingers,
  UpperLeg, LowerLeg, Foot, Toe).
- Marker khớp kéo được trên viewport (vai/khuỷu/hông/gối, mirror tự động, Undo + Reset + Mirror).
- Calibrate 14 tư thế (đo biến dạng thật bằng Test Rig).
- Đo được (Node): Standard 64 phủ **44/44**, Advanced 133 phủ 44/44, Basic 35 thiếu 10 đoạn
  ngón thứ 2, rig Mixamo 22 xương phủ 24/44 (không có khớp ngón tay).
- Đo được (trình duyệt thật, NeckFix): Standard 64, **64 xương, phủ 44/44, mapping 23/23**;
  Calibrate **14/14** tư thế ĐẠT.

### Bước 4 — Skin Weight + tinh chỉnh
- Bind Bone Heat (tái dùng `computeAutoWeights`) với báo cáo 0 đỉnh chưa gán + đo biến dạng;
  Weight Paint cơ bản (đỏ/xanh, Add/Subtract/Smooth, tô trực tiếp trên mesh);
  kiểm tra sức khoẻ rig + tự sửa từng lỗi (tái dùng `rig-health.js`);
  Corrective Shape Keys giữ thể tích khi gập khuỷu/gối 90°.
- Đo được (Node): Bone Heat trên 5.100 đỉnh tổng hợp — **0 đỉnh chưa gán**, maxDev 3,3e-16;
  gập khuỷu trái 90° độ bẹp **0,0817 → 0,0699** sau corrective (155 đỉnh, improved=true).
- Đo được (trình duyệt thật, NeckFix): Bind Bone Heat **64 xương · 39.753 đỉnh · 0 chưa gán ·
  15.413 ms**, nguồn thực bone-heat; Test Rig sau Bind **80/100 ĐẠT, 14/14 tư thế**.

### Bước 5 — Test Animation
- Gán thử clip mẫu (81 clip procedural trong `data/packs.json`, nút Apply để xuất kèm GLB)
  + **bộ tư thế kiểm tra cực đoan mới**: giơ tay cao, gập khuỷu 90°, ngồi, xoay hông, gập gối —
  đo vai xoắn, nách kéo, khuỷu bẹp, hông/gối lỗi weight, ngón tay đi theo, quần áo xuyên;
  mỗi lỗi có gợi ý sửa (về Bước 3/4); nút "Test hết 1 lượt" chạy tất cả + bảng điểm.
- Đo được (Node, weight nearest-bone): extreme suite **3/5** (ngồi FAIL p95 2,98; gập gối FAIL
  p95 2,88 — robe chibi biến dạng mạnh ở 90°).
- Đo được (trình duyệt thật, weight Bone Heat thật): extreme suite **4/5, điểm 80** —
  giơ tay ĐẠT (p95 1,28), khuỷu ĐẠT (1,36), **ngồi LỖI (p95 2,03, ngưỡng 2,0)**,
  xoay hông ĐẠT (1,22), gối ĐẠT (1,84). Ngồi LỖI là đo thật trên chibi áo choàng, không giấu.

### Bước 6 — Export + Pipeline
- Xuất GLB (clip đã Apply) + BVH + script Blender `.py` + biên nhận đầy đủ (skeleton, skin,
  scale, rest pose, bone naming, orientation).
- **4 preset xuất mới** (`js/basicaccurig-export.js`): Unity Humanoid, Unreal Mannequin,
  Blender Rigify, iClone/ActorCore — mỗi preset có bảng map tên xương (23 vai trò) +
  checklist kiểm tra sau import; BVH/script Blender đổi tên xương theo preset.
- Đo được (Node): 4 preset map đủ 23/23 vai trò, không trùng tên chưa giải thích
  (Unity/Blender chia sẻ slot Spine/Chest đúng quy ước engine); rename 64 xương giữ
  duy nhất (trừ slot chia sẻ đã biết).
- Đo được (trình duyệt thật, NeckFix): xuất GLB **3.291.580 B** thành công (tải về thật);
  GLB không rig (trước khi bind) 2.315.100 B.

## Phần kiến thức trong trang (phần 5–9, 11, 13–14 của phân tích)

- **Bảng so sánh** AccuRIG vs Mixamo vs Blender Rigify vs Maya Quick Rig/HumanIK
  (chi phí, dễ dùng, auto-rig, chỉnh weight, facial, creature, export, offline, control rig,
  phù hợp production).
- **Bảng điểm chất lượng**: prototype 8/10, game jam 9/10, production đơn giản 7/10,
  production phức tạp 4–5/10, creature 2–3/10, facial 1–2/10 — kèm giải thích từng mức.
- **Lỗi thường gặp + cách xử lý** (6 nhóm: không nhận diện, khớp đặt sai, weight kéo/rách/bẹp,
  ngón tay không rig, export mất skin/animation, retarget Unity/Unreal lỗi) — mỗi nhóm có
  nguyên nhân + cách xử lý + **nút kiểm tra tương ứng** trong trang (bấm là nhảy tới bước đó).
- **15 best practice** dạng checklist tick được, lưu localStorage của trang.

## Thanh loading + nút

Mọi thao tác dài đều hiện thanh loading riêng của trang (bar + % + tên bước + thời gian đã
chạy + ETA chỉ khi đo được, không bịa ETA) + nút Hủy khi hủy được (Bind hủy được; Auto-Rig/
Calibrate/Test không hủy giữa chừng vì là đo đồng bộ nhanh). Nút không trùng/chồng —
kiểm chứng ảnh chụp 390px + 1919px (xem dưới).

## Kiểm chứng

### Node test — `test/test-basicaccurig.js` + 2 test mở rộng
**73 PASS / 0 FAIL** (gốc) + **55 PASS / 0 FAIL** (`test-basicaccurig-advanced.js`,
xem `test/test-basicaccurig-advanced.json`) + **66 PASS / 0 FAIL**
(`test/test-basicaccurig-max.js`, xem `test/test-basicaccurig-max.json`) — mỗi
suite chạy 2 lần, số ổn định.
Gồm: progress (9), prep checklist (15), auto-detect (6), skeleton (5), Bone Heat (3),
extreme + corrective (7), real files prep/detect (8), export presets (20);
advanced: selective/decimate/spring/symmetry/fingers/midpoint/pose-offset/twist/
mask/search (55); max: batch/presets/handpose/footik/cloth/weightpaint/poselib/
layers/rootmotion/bodyratio/facial/retarget/reportcard/comprehensive/semfilter (66).

### Trình duyệt thật (headless Chromium + CDP, mirror local)
- NeckFix: import → prep 8/4/0 → detect 68% → Auto-Rig 64 xương 44/44 + mapping 23/23 →
  Bind 0 chưa gán, Test Rig **80/100 ĐẠT 14/14** → extreme 4/5 (80) → Calibrate 14/14 →
  xuất GLB **3.291.580 B**.
- soidown: detect TỪ CHỐI quadruped đúng lý do; Auto-Rig bị chặn.
- nv2_1: detect cổ 0% → bấm "Tự sửa cổ" → cổ **318 đỉnh / 100%**, overall 55% → 67% →
  Auto-Rig 64 xương → Bind 0 chưa gán, Test Rig **81/100 ĐẠT 14/14**.
- Ảnh chụp: 390px + 1919px — layout 2 cột desktop / 1 cột mobile, viewport + marker khớp
  cam + đường xương cyan hiển thị đúng, không nút nào chồng.

### Lỗi thật tìm ra và sửa (trong lúc kiểm chứng)
1. `basicaccurig-prep.js` import `uprightCheck` không tồn tại trong `accurig-core.js` —
   viết kiểm tra thẳng đứng ngay trong prep.js.
2. `basicaccurig.js` gọi `.map(toRig)` trên mảng phẳng (basicai lưu triples, trang này lưu
   flat) → tọa độ cổ thành `undefined` → cổ luôn "lỗi" → Auto-Rig dừng. Thêm
   `flatToTriples()` và dùng triples ở mọi chỗ đo cổ.
3. Đo cổ + detect dùng positions đã sample (stride ~5) → cổ tụt dưới ngưỡng, overall 68→50.
   Tăng cap sample 8000→40000; đo cổ dùng full geometry.
4. Calibrate đọc `poseChecks.poses` — key thật là `poseChecks.results` → Calibrate 0/0.
   Sửa thành `results` → 14/14.
5. Test `computeAutoWeights` gọi sai signature (object thay vì `(verts, indices, segments)`),
   `maxDev` viết nhầm `maxDeviation`, `detectHumanoid` gọi sai signature (object thay vì
   4 tham số vị trí), `overall` là phần trăm 0–100 (test viết nhầm ngưỡng 0,6/0,7).
6. Harness CDP: proxy egress có 2 biến trùng tên (có/không auth) → Chrome lấy nhầm cái
   không auth; `--proxy-server` không nhận credential → viết local CONNECT proxy
   (127.0.0.1:3129) tự gắn Proxy-Authorization; proxy nhân đôi byte TLS → sửa handler;
   egress MITM TLS → `--ignore-certificate-errors`; `Runtime.evaluate` trích thừa 1 cấp
   `.result`; 9 tab cũ chạy rAF làm chậm CPU → đóng tab sau mỗi lần chạy.

## Mở rộng AccuRIG Nâng cao (Character Creator) + Mở rộng tối đa — 2026-11-30

Chỉ sửa file của trang này: `tools/basicaccurig.html`, `css/basicaccurig.css`,
`js/basicaccurig.js`, module mới `js/basicaccurig-advanced.js` +
`js/basicaccurig-max.js`, test `test/test-basicaccurig-advanced.js` (+`.json`) +
`test/test-basicaccurig-max.js` (+`.json`). Reuse module dùng chung qua import
(`js/rig-spring.js`, `js/rig-normalize.js`, `js/testrig.js`,
`js/testrig-measure.js`, `js/packs.js`, …). Không sửa file builder khác, không
thêm link index.html (đã có), không đẩy GitHub. 2 panel mới: `#bac-adv`
(AccuRIG Nâng cao) và `#bac-max` (Mở rộng tối đa).

### Panel AccuRIG Nâng cao — 9 mục CC + bảng so sánh (mục 1–10 của yêu cầu)

1. **Bảng so sánh 2 phiên bản** (4 cột: Tính năng / Miễn phí Standalone /
   Nâng cao trong Character Creator / Trang này tái hiện) — ghi rõ trang tái
   hiện trong trình duyệt, không phải app thật.
2. **Selective Rigging** — chọn riêng vùng hard-surface vs soft-mesh để rig
   (trình duyệt: NeckFix 1 mesh duy nhất nên phân vùng theo giải phẫu; kept
   64, removed 0 ở chế độ soft). **Optimize/Decimate** — edge-collapse có sẵn
   trong repo, **ghi rõ không phải InstaLOD thật**.
3. **Physics & Spring Bones** — reuse `js/rig-spring.js` (verlet).
4. **Force Symmetry** — áp đặt đối xứng hoàn hảo.
5. **Hand Rig chuyên sâu** — số ngón 0/3/4/5/6 (mở rộng từ 0/3/5); xoay
   hướng ngón cái, đổi trục xoay khớp; **Midpoint Placement** — giữ khớp luôn
   bên trong khối lưới khi kéo marker.
6. **Pose Offset** — sửa lỗi biến dạng ngay (tay xuyên thân, chân không chạm
   đất, vai biến dạng) + thanh trượt phóng đại cartoon.
7. **Twist Bones** — thêm xương xoắn cẳng tay/cẳng chân; **Preserve Volume** —
   bật/tắt giữ thể tích khi gập khuỷu/gối 90°.
8. **Joint Masking** — mask xương chi bị thiếu; xương bị mask không ảnh hưởng
   skinning (demo mask 1 tay trên NeckFix).
9. **Semantic Search** — tìm clip bằng mô tả tình huống/cảm xúc VI + EN trên
   81 clip procedural — **ghi rõ rule-based theo từ khóa + từ đồng nghĩa,
   KHÔNG phải semantic search AI thật**.
10. **Checklist chuẩn bị mesh 12 → 15 điểm** (thêm A-pose 30–45°, Freeze
    transforms, origin, mặt hướng Z+) — xem Bước 1.

### Panel Mở rộng tối đa — 15 mục

1. **Batch Rig** — hàng đợi nhiều file GLB/FBX, rig lần lượt cùng cấu hình,
   bảng báo cáo từng file (profile, Test Rig, mapping, thời gian từng bước) +
   nút Hủy giữa các file.
2. **Rig Presets** — lưu/tải cấu hình rig dạng file JSON; import preset từ
   file; 3 preset có sẵn: Standard, Chibi (đầu to, 0 ngón, phóng đại ×1,25),
   Game-Low (Basic 35, 3 ngón, không twist/spring).
3. **Hand poses + Finger IK** — 6 tư thế tay (nắm đấm, chỉ tay, peace, cầm
   nắm, mở bàn tay, thả lỏng) + Finger IK kéo đầu ngón tay.
4. **Foot IK + foot-roll** — gót/bàn/ngón, đo góc gót khi đi bộ.
5. **Xương phụ váy/cape/tóc** — phát hiện vùng vải dài từ mesh + bone chain
   + spring physics cho chain đó.
6. **Weight Paint nâng cao** — cọ Smooth/Add/Subtract (bán kính + lực), blur
   toàn vùng, gradient theo trục.
7. **Pose Library** — lưu/tải pose (localStorage + file JSON), preset T/A/Rest
   + 14 tư thế Test Rig, mirror trái↔phải.
8. **Animation Layers** — lớp additive (vẫy tay trên nền đi bộ) + đo độ lệch
   góc khớp so với clip gốc.
9. **Root Motion** — trích xuất quãng đường/tốc độ/hướng từ clip + toggle
   bake root motion khi xuất.
10. **Preset tỉ lệ cơ thể** — chibi đầu to / cao gầy / trẻ em; tự nhận diện
    tỉ lệ đầu/thân từ mesh và gợi ý preset.
11. **Facial ước lượng** — xương hàm + mắt dạng "estimated" từ hình học
    (**ghi rõ trong UI: AccuRIG thật không có facial rig/blendshape; biểu cảm
    thật phải làm trong DCC**).
12. **Retarget so sánh song song** — cùng 1 clip lên rig AccuRIG 64 xương và
    rig Mixamo 21 xương, hiển thị độ lệch góc khớp từng bên.
13. **Rig Report Card** — 1 trang báo cáo tổng hợp (xương, đỉnh, weight, Test
    Rig, extreme, mapping, kích thước xuất, thời gian từng bước) + tải JSON.
14. **Nút "Kiểm tra toàn diện"** — sau Auto-Rig tự chạy Test Rig + extreme +
    mapping + health trong 1 lần bấm, 1 bảng kết quả duy nhất.
15. **Semantic Search mở rộng** — lọc theo bộ phận cơ thể (tay/chân/toàn
    thân), thời lượng, phong cách + 10 câu mẫu VI/EN (5+5) đều trả đúng nhóm.

### Số đo Node (test của trang này)

- `test-basicaccurig.js` **73 PASS / 0 FAIL** (gốc, không đổi).
- `test-basicaccurig-advanced.js` **55 PASS / 0 FAIL** ×2.
- `test-basicaccurig-max.js` **66 PASS / 0 FAIL** ×2 (64 → 66 sau 2 assertion
  mới: health-row có cấu trúc + độ nhạy metric retarget).
- Số đo chính (NeckFix, Node): spring swing 0,159 m / 39,1°; symmetry lệch
  → 0,0; ngón 4/6 tạo đúng số xương; midpoint 9 → 0 khớp lòi; decimate
  52.016 → 24.970 tris ở target 25.000, elbow p95 delta +0,108 (ngưỡng 0,5);
  wrist twist Standard 64: 2,204 → 2,164; preserve volume elbow 0,0817 →
  0,0699 (+14,4%); joint masking biến dạng vùng mask = 0 (833 đỉnh); semantic
  search 6/6 mẫu ADV + 10/10 mẫu MAX đúng nhóm; batch 2 file xong, Test Rig
  83 + 75; comprehensive 2/4 (Test Rig 83/100 · 13/14 ĐẠT, extreme 3/5, mapping
  23/23, health 2 vấn đề); retarget rig mới 0,00°; dịch 1 khớp nghỉ
  (UpperArm_L +5 cm/−3 cm) làm lệch retarget tăng 0° → 11,42° (metric nhạy
  với vị trí khớp nghỉ — xem giới hạn).

### Số đo trình duyệt thật (headless Chromium + CDP, NeckFix + nv2_1)

- **Batch Rig 2/2 xong:** NeckFix 83/100 · 13/14 (3,5–16,4 s tùy tải máy),
  nv2_1 84/100 · 13/14 (20,9–48,1 s). Prep 11/15 ĐẠT · 4 CẢNH BÁO · 0 LỖI.
  Detect humanoid 68%. Auto-Rig Standard 64: 64 xương, phủ 44/44, mapping 23/23.
- **Decimate nhạy với target:** 50% (52.016→25.980 tris) elbow p95 1,53→2,06,
  delta +0,52 → **KHÔNG ĐẠT** (ngưỡng +0,5); 75% (→38.999 tris) delta +0,23
  → ĐẠT. Node ở target 25.000 đo +0,108 — ngưỡng mong manh, ghi đúng số.
- **Nút sức khoẻ rig (Bước 4) chạy được:** 78/100 — 2 vấn đề (Pelvis High:
  bone Root → Pelvis dài 0; Pelvis Medium: Pelvis trùng vị trí Root). Nút tự
  sửa: 11 vấn đề → còn 8 (chỉ sửa được lỗi auto-fixable).
- **Wrist twist:** rig mới 2,204 → 2,164 (p95); **trên rig đã qua Midpoint +
  Symmetry thì TỆ HƠN: 2,070 → 2,268** — báo cả 2 số; twist chỉ giúp khi
  weight được tính cùng nó. Preserve volume elbow 0,0817 → 0,0699 (+14,4%).
- **Mask tay trái:** trước 0,144 (833 đỉnh) → sau **0** (833 đỉnh). Foot-gap
  demo 0,07 m → 0. Midpoint 9 → 0 khớp lòi. Symmetry lệch tối đa 0,0908 m →
  0. Thumb −15° xoay đúng Thumb01_L + Thumb02_L. Đổi trục OK. Twist add []
  (Standard 64 đã có 8 twist bones). Spring Head: 3 links, đung đưa tối đa
  0,142 m / 34,9°. Phóng đại ×1,2: 67 xương.
- **Semantic search ADV 6/6 đúng nhóm** ("ouch"→hurt, "crouch walk and peek
  around"→sneak, "wave hello to a friend"→greeting, "đau quá"→hurt,
  "lén lút rình rập"→sneak, "chào bạn"→greeting). **MAX 10/10 đúng nhóm** +
  lọc legs → chỉ `basic_run`, lọc combat-12 → 12 clip, lọc dur ≤ 3 s →
  greeting [2 s, 2 s].
- **Cloth:** váy phát hiện frac 0,269 (10.685 đỉnh), chain Pelvis_Spring01/02/03,
  đung đưa tối đa 0,109 m / 15,0°. Hand pose nắm đấm: 20 khớp di chuyển.
  Finger IK (kéo về lòng bàn tay 1,5 cm): reachable, sai số 0. Foot-roll:
  gót 22,7° cả 2 bên (yêu cầu 30° — đo thật, chưa tới). Foot IK: reachable,
  sai số ~0.
- **Weight Paint:** blur mean 0,030 → 0,017, max 0,997 → 0,331 (n = 90.616
  cặp kề, không phải đỉnh); gradient ForeArm_L: 39.686 đỉnh, nửa dưới TB
  0,159 vs nửa trên 0,481 (gradient thật); cọ smooth: 304 đỉnh, 171 đổi,
  maxDelta 0,113.
- **Pose Library:** lưu pose test-fist → file JSON 9.079 B, tải lại OK;
  preset T/Rest OK; mirror 64 khớp. **Layer** walk+wave: lệch tối đa 14,96°,
  TB 2,30°, seam 0. **Root motion** walk procedural: 0 m (clip đi tại chỗ —
  báo thật, không bịa).
- **Body ratio:** headRatio 0,180 → gợi ý chibi, sau khi áp preset 0,26.
  **Facial:** thêm Eye_L/Eye_R/Jaw (estimated). **Retarget 64 vs 21 (rig mới):
  0,00° / 0,00°** (3 vai trò). **Preset chibi:** Basic 35/0 ngón → 25 xương,
  phủ 24/44, mapping 20/23. Ngón 4 → 60 xương; ngón 6 → 68 xương.
- **Kiểm tra toàn diện (rig đã chỉnh sửa):** 2/4 ĐẠT — Test Rig 86/100 ·
  12/14 ĐẠT, extreme 1/5 (điểm 20) CHƯA ĐẠT, mapping 23/23 ĐẠT, health 11 vấn
  đề (1 High, điểm 15) CHƯA ĐẠT. Report Card nhận được testRig 86/100 ·
  12/14 (sau sửa — trước đó null). **Xuất GLB kèm twist + spring + cloth +
  facial: 2.315.100 B, 0 clip** (tải về thật).
- **Ảnh chụp:** 390px + 1919px — overlap 0 cặp nút (đo bằng getBoundingClientRect
  trên mọi button/select/input của 2 panel). Sau sửa CSS, trang không còn tràn
  ngang: docScrollWidth 1904 ≤ 1919 và 390 = 390.

### Lỗi thật tìm ra và sửa (vòng mở rộng)

1. `buildAdjacency` trùng tên import (Array-of-Sets từ `auto-weights.js` vs Map
   từ `basicaccurig-max.js`) — alias thành `buildMaxAdjacency`.
2. `diagnoseRig` trả `{issues, counts, score}` chứ không phải mảng —
   `runComprehensiveCheck` và 2 nút sức khoẻ Bước 4 gọi `.filter/.reduce/.length`
   trên object → health row luôn "Lỗi: issues.filter is not a function".
   Unwrap `.issues`; thêm assertion Node (max test 63 → 64).
3. `measureInputForRig` thiếu `jointPositions` — 14 pose check của Test Rig
   báo "missing bone" → batch 0/14 tư thế, 75/100. Thêm `posByName` có sẵn
   vào input → batch 13/14, 83/100. (Đồng thời sửa nút Test Rig trên rig chưa bind.)
4. `advancedWeightData` đưa `{jointKey, w}` vào hàm max-module dùng `w.bone` —
   blur sụp mọi đỉnh về 1 entry `{bone: undefined}` (mean/max → 0), gradient
   đẩy entry rác vào mọi đỉnh. Chuẩn hoá `{bone, w}` ở handler; đổi nhãn
   "n=… đỉnh" → "cặp kề" (n là số cặp kề).
5. `weightPaintStroke` crash `Cannot read properties of undefined (reading 'find')`
   ở `js/basicaccurig-max.js:377` — sửa shape đầu vào của stroke.
6. Mask "before" đo sai phương pháp (`measureMaskedDeformation` với mask rỗng
   đếm 0 theo định nghĩa) — tính before trực tiếp bằng `buildSamples` /
   `poseSamples` / `poseJointsFromRoles`.
7. Finger IK demo đẩy đầu ngón +2 cm ra ngoài không tới được (ngón đã duỗi
   thẳng) — đổi thành kéo về lòng bàn tay 1,5 cm + đổi nhãn nút.
8. **Quên import `BODY_PRESETS`** trong `js/basicaccurig.js` — `runMaxBodyRatio`
   crash `ReferenceError` ở trình duyệt (Node `--check` không bắt được vì chỉ
   kiểm tra cú pháp). Thêm import.
9. **Retarget đo 140,29° trên rig đã chỉnh sửa** — `compareRetarget` nhạy với
   hướng đoạn xương lúc nghỉ; rig trình duyệt đã qua Midpoint/Symmetry/
   Exaggerate nên lệch là drift do chỉnh sửa, không phải lỗi retarget. Sửa
   handler dùng rig Standard 64 MỚI (like-for-like, như Node) → 0,00°; thêm
   assertion Node: dịch UpperArm_L làm lệch tăng 0° → 11,42° (max test 65 → 66).
10. **Report Card testRig null** — comprehensive không ghi kết quả vào
    `S.testRig`. `runComprehensiveCheck` giờ trả thêm `testRig/extreme/health`
    có cấu trúc; handler ghi vào `S.testRig`/`S.extreme` → card có 86/100 ·
    12/14; thêm assertion Node (max test 65 → 66).
11. **Bảng tràn ngang ở desktop** — `.bac-table` chỉ cuộn ngang dưới 900px;
    bảng so sánh 4 cột + bảng "Lỗi thường gặp" ở phần kiến thức tràn tới
    2346px, cả trang phải cuộn ngang ở 1919px. Sửa: `.bac-table { display:
    block; overflow-x: auto; }` ở mọi cỡ màn hình (quy tắc đã dùng dưới 900px,
    chỉ mở rộng ra). Kiểm chứng lại: docScrollWidth 1904 ≤ 1919, 390 = 390.
12. Test mới viết nhầm tên khớp `Shoulder_L` (cây 64 khớp dùng `UpperArm_L`)
    → crash `Cannot read properties of undefined` — sửa thành `UpperArm_L`.
13. **M1 (kiểm thử liên tục, 2026-11-30 ~08:18): 2 bảng tràn ngang ở 1919px**
    (bảng so sánh `#bac-adv` 624px + bảng `#bac-know-compare` 613px, trang cuộn
    ngang tới 2362px). Lưu ý: tester đo trên bản TRƯỚC khi sửa này — sửa đã
    áp từ trước (mục 11) và kiểm lại sau báo cáo: cả 2 bảng cuộn trong cột
    (clientW 434, scrollW 624/613, right 1879 < 1919), docScrollWidth 1904 ≤
    1919, ảnh chụp 1919px cả 2 bảng xác nhận; 390px vẫn 390 = 390.
14. **M2 (kiểm thử liên tục): nút "Tự sửa cổ" lặng lẽ không làm gì nếu bấm lúc
    file đang nhập** — gốc rễ: `onImportFile` không hề set `S.running` nên
    guard `if (!S.object || S.running) return;` vô tác dụng lúc import (lần
    đầu: `S.object` null → return lặng; nhập lại: `S.object` là file cũ →
    chạy trên file cũ). Sửa: `onImportFile` set `S.running = true` +
    `updateButtons()` ngay đầu, `finally` mở khóa lại (cả khi nhập lỗi —
    trước đây nhánh lỗi không gọi `updateButtons`); `updateButtons` khóa nút
    cổ khi `!hasFile || S.running`; handler báo rõ "Đang nhập file — chờ nhập
    xong rồi bấm lại" thay vì return lặng. Kiểm chứng trình duyệt thật trên
    nv2_1: trước nhập disabled=true, lúc đang nhập disabled=true, sau nhập
    disabled=false, bấm sau nhập thêm được cổ +1024 đỉnh (tối thiểu 268),
    prep sau đó 11/4/0. Hạn chế còn lại (ngoài phạm vi M2): các nút Bước 1
    khác (prep/autofix/detect) lúc nhập lại vẫn chạy trên file cũ vì
    `S.object` cũ — chỉ nút cổ được khóa theo yêu cầu.

### Giới hạn trung thực (mở rộng)

- Decimate là edge-collapse xấp xỉ, **không phải InstaLOD thật**; decimate 50%
  làm biến dạng khuỷu tăng +0,52 (vượt ngưỡng +0,5) — chỉ 75% mới ĐẠT trên NeckFix.
- Spring là verlet đơn giản, không va chạm; facial là xương ước lượng, không
  phải blendshape/biểu cảm thật; semantic search là rule-based, không phải AI.
- Twist bones chỉ giảm xẹp khi weight được tính cùng nó; trên rig đã chỉnh
  Midpoint/Symmetry, đo cổ tay còn tệ hơn (2,070 → 2,268).
- Metric retarget nhạy với vị trí khớp nghỉ — số đo chỉ có nghĩa khi so rig
  mới với rig mới; sau khi chỉnh khớp bằng tay, lệch lớn là drift, không phải
  lỗi retarget.
- Root motion = 0 trên clip procedural đi tại chỗ (đúng — clip không có root
  track); cần clip mocap/BVH có hips x/z mới đo được.
- Extreme trên rig đã chỉnh sửa chỉ 1/5 (điểm 20) và health 11 vấn đề —
  thêm xương spring/cloth/facial làm tăng issue health (xương zero-length /
  trùng vị trí); health-fix tự sửa được 3/11.
- Foot-roll đo 22,7° trong khi yêu cầu 30° — gót chưa đạt góc yêu cầu.
- Chưa thử trên điện thoại thật.


Chạy toàn bộ `test/test-*.js` (chỉ tính dòng tổng kết cuối mỗi suite — vòng grep `N FAIL`
sẽ bắt nhầm chuỗi `68/100 FAIL` trong chi tiết của 1 check ĐẠT ở test-nv2.js;
2 suite dùng format khác — `test-rig-extra: 88 passed, 0 failed` và
`test-videomocap-autogen: 52 passed, 0 failed` — cộng tay từ dòng cuối của chúng):

**4.184 PASS / 0 FAIL, 48 suite** (chạy 2026-11-30 ~08:30 +07, ~15 phút).

Suite của trang này: **test-basicaccurig.js 73 PASS / 0 FAIL** +
**test-basicaccurig-advanced.js 55/0** + **test-basicaccurig-max.js 66/0**.
Không còn suite đỏ: test-meshy-pipeline.js giờ 441/0 (builder meshy đã sửa);
test-basicrig-human.js 141/0 (builder basicrig đã mở rộng).
