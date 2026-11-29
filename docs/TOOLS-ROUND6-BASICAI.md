# Basic AI Studio — tools/basicAI.html (Round 6, 2026-11-29)

Trang **AI Studio** duy nhất tổng hợp HẾT tính năng rig + animation của clone
Demo-Game3D vào 1 flow wizard 5 bước, cộng 7 tính năng MỚI học từ SuperHive
(Auto-Rig Pro / Game Rig Tools / Rig UI / Bonera). Trang mới hoàn toàn —
không sửa tools/animation.html, js/app.js, js/i18n.js hay bất kỳ file nào của
builder khác (BasicRig, Auto Rig, Auto Gen Suite, rig-extra, video-mocap
Auto Gen).

Mở trực tiếp: `tools/basicAI.html` (có link ở trang chủ, ngay sau Basic Rig).

## 5 bước

### Bước 1 — NHẬP NHÂN VẬT
- Import GLB/FBX qua `js/import.js` (`loadCharacterFile`) + bake transform
  kiểu Blender Ctrl+A (mesh-only: đưa chân về y=0, tâm x/z về 0).
- Hiện thông số file: tris / verts / bones / clips / chiều cao / đã rig hay chưa.
- Viewport three r160 (CDN) + OrbitControls + lưới + overlay xương sau khi rig
  (chấm cam `#ffa500`, root vàng, đoạn xương cyan, X-ray — tái dùng
  `js/rig-overlay.js`).

### Bước 2 — AI RIG (tổng hợp)
Nút **"AI Rig — 1 bấm"** chạy 8 bước:
1. Nhận diện biped / quadruped (`js/rig-quadruped.js` — soidown: tỉ lệ 1.23,
   4/4 chân).
2. Kiểm tra + tự sửa cổ nếu lỗi (`js/neck-autofix.js`).
3–5. Test Rig cả 3 profile Basic 35 / Standard 64 / Advanced 133
   (`js/testrig-measure.js` + `js/rig-autogen.js:measureRig`), giữ profile
   điểm cao nhất (`js/autogen-profile.js:pickBestProfile` — poses trước,
   rồi điểm, rồi ít xương nhất) + báo bảng 3 profile.
6. Bind Bone Heat (`js/auto-weights.js:computeAutoWeights`) — tạo SkinnedMesh
   + cây THREE.Bone thật, kiểm tra xoay UpperArm 30° (da dịch + sai số trả về).
7. Mapping tự động 23 vai trò (`js/mapping.js:autoMap`) + smoke-test sửa
   spine/chest nếu thiếu (`js/autogen-mapping.js:rankCandidates` +
   `pickMappingFix`).
8. Kiểm tra biến dạng (`measureClipPeak`), FAIL → Auto Gen sửa rig ≤ 3 vòng
   (`js/rig-autogen.js:autoGenRig`), chỉ giữ rig mới khi điểm/tư thế thật sự
   tốt hơn (không giữ rig tệ hơn).
- Nút riêng: chọn profile tay, Bind lại (Bone Heat / nearest-bone), Weight
  Paint (đỏ/xanh, Add/Subtract/Smooth — `js/weight-paint.js`).

**Số đo thật (nhanvat2_NeckFix.glb, trình duyệt headless Chromium, 2026-11-29):**
- Bảng 3 profile: basic35 **84/100 13/14** · standard64 **83/100 13/14** ·
  advanced133 **90/100 13/14** → chọn **advanced133** (khớp đúng test Node).
- AI Rig xong sau **26 giây**: Test Rig sau Bind **85/100 PASS, 14/14 tư thế**,
  133 xương, 2 SkinnedMesh, mapping **23/23 (100%)**, 0 đỉnh chưa gán.
- soidown (4 chân): nhận diện đúng, rig **26 xương**, Test Rig **67/100**
  (3/14 tư thế — 14 tư thế Test Rig là tư thế 2 chân nên thấp là đúng, không
  phải lỗi).

### Bước 3 — AI FIX + NÂNG CAO (tổng hợp + MỚI)
- **MỚI — Corrective Shape Keys** (`js/basicai-corrective.js`): gập khuỷu/gối
  90°, đo độ xẹp thể tích quanh khớp bằng tỉ lệ khoảng cách láng giềng
  (`buildSamples`/`poseSamples` từ `testrig-measure.js`), bù bằng shape key
  (delta rest-space, ≤ 2 vòng). Test Node: độ xẹp **0.0279 → 0.0120**.
- **MỚI — Parent/ChildOf Switcher** (`js/basicai-parent.js`): đổi parent kèm
  snap (giữ nguyên world transform, sai số ~0) + auto-key tại thời điểm đổi.
- **MỚI — Spline IK + IK 3 xương** (`js/basicai-splineik.js`): FABRIK 3 xương,
  chạm mục tiêu **< 2 mm** (test Node); Spline IK lấy mẫu Catmull-Rom +
  resample theo độ dài cung.
- **MỚI — Xương từ đường cong** (`js/basicai-curve.js`): chọn curve (tóc đuôi
  ngựa / dây / đuôi) → sinh chuỗi xương, số xương = số điểm curve.
- IK/FK + control rig + foot-roll (`js/rig-ik.js`, `js/rig-control.js`);
  mirror khớp/trọng số (`js/rig-mirror.js`); chuẩn hoá T-pose 90° + chiều cao
  1.0 m (`js/rig-normalize.js`); thư viện tư thế 16 preset + snapshot vị trí
  lưu localStorage `basicai-poses-v1` (`js/rig-poses.js`); preset xương
  Mixamo/Unity/Rigify/chibi/quadruped + đổi tên (`js/rig-presets-extra.js`);
  xương lò xo (`js/rig-spring.js`); root motion (`js/rig-rootmotion.js`);
  sức khoẻ rig + tự sửa từng lỗi (`js/rig-health.js`); mặt + ngón tay
  (`js/autogen-face.js`); sửa trọng số (`js/autogen-weights.js`).

### Bước 4 — AI ANIMATE (tổng hợp)
- 5 gói / **81 clip procedural** (`data/packs.json` — Basic States 12,
  Combat 12, Wuxia 12, Attack Melee 5, Motifect 40) + phát thử trong viewport.
  Đã kiểm chứng: phát clip Wave — playing, 2s.
- Nhập mocap FBX/GLB/BVH (`js/mocap-bvh.js`, `js/mocap-import.js`).
- Video-mocap MediaPipe + nút **"Auto Gen — Video → Animation"**
  (`js/basicai-videomocap.js` — orchestrator 9 bước RIÊNG, cùng hợp đồng với
  `js/videomocap-autogen.js` nhưng không import nó: check → trích landmark
  → clean → rig → cleanup Rokoko → trim + nối vòng → kiểm tra biến dạng →
  similarity → lưu clip). Dùng `js/mediapipe-capture.js` +
  `js/mediapipe-map.js` + `js/cleanup-filters.js`.
- Sinh đi/chạy theo tham số (`js/autogen-locomotion.js`, foot slide ≤ 0.02 m).
- **MỚI — Animation Layers** (`js/basicai-layers.js`): base + additive /
  override, trọng số từng lớp, blend đúng công thức (test Node: additive
  0.5 → 10 + 0.5·20 = 20; override 0.5 → 15).
- Retarget + tự Apply khi 0 lỗi (`js/retarget.js`); kiểm tra giống video M6
  (`js/video-similarity.js`).

**Số đo thật (trình duyệt, 2026-11-29, sau sửa):** Retarget 3 clip Attack Melee
sau AI Rig (mapping 23/23, Test Rig 85/100) → **REVIEW: 3** (đúng luật: clip
attack luôn REVIEW) → tick xác nhận → **Apply 3/3**. Xuất GLB sau Apply →
**3,321,980 B kèm 3 clip** (xem Bước 5).

### Bước 5 — AI EXPORT (tổng hợp + MỚI)
- **MỚI — Control/Deform split** (`js/basicai-gamerig.js`): tách deform rig
  (xương có skin weight, không phải helper) khỏi control rig; dọn hierarchy
  (orphan về root, xương dài 0 bị bỏ, con nối lên ông); clip nào thiếu xương
  ở deform thì BÁO, không lặng lẽ mất animation. Test Node: Standard 64 →
  deform **60** xương / control 5 (Root, CenterOfMass, IKFoot_L/R là helper
  có sẵn trong tên), không mất clip.
- **MỚI — Action Bakery** (`js/basicai-bakery.js`): bake action sang deform
  rig, đúng số frame (test Node: clip wave 2s @24fps → **49 frame**).
- Xuất GLB (clip đã Apply) + BVH + script Blender `.py`
  (`js/rig-blender-export.js`) + biên nhận đầy đủ (`buildManifest`).

**Số đo thật (trình duyệt, 2026-11-29):** xuất GLB nhân vật sau AI Rig +
Apply 3 clip → **3,321,980 B kèm 3 clip** (`basicai-export.glb`, tải về
thành công). Action Bakery trên clip Wave 2s → **49 frame, 1 track xương**
→ xuất GLB baked → **`basicai-baked-deform.glb` 3,313,380 B** (tải về thành
công).

## Thanh loading + nút Hủy (tự làm, KHÔNG dùng js/progress-bar.js)
- `js/basicai-progress.js` (pure): `clampPercent`, `overallPercent`,
  `formatElapsed`, `formatETA`, `estimateETA`, `createProgressTracker`.
- Mọi thao tác dài hiện: bar + % + tên bước + thời gian đã chạy + **ETA chỉ
  khi đo được tốc độ thật** (mặc định "chưa đo được ETA", không bịa số);
  nút Hủy khi hủy được (AI Rig, Video Auto Gen, Bind…); thao tác lồng nhau
  (Video Auto Gen → AI Rig) dùng stack để bar ngoài trở lại đúng sau khi
  bar trong xong.
- Nút không trùng/chồng: kiểm chứng bằng đo bounding box + `elementFromPoint`
  ở 1919px và 390px — **0 chồng lấn** ở cả hai cỡ (xem "Kiểm chứng trình duyệt").

## Ngôn ngữ
Trang tự quản lý ngôn ngữ của nó: chuỗi VI trực tiếp trong file mới
(`tools/basicAI.html`, `js/basicai.js`), KHÔNG sửa `js/i18n.js`. Toàn bộ giao
diện mặc định tiếng Việt. (Không có nút chuyển EN trên trang này — các trang
khác dùng js/i18n.js vẫn giữ nguyên.)

## File mới / sửa
- Mới: `tools/basicAI.html`, `css/basicai.css`, `js/basicai.js`,
  `js/basicai-progress.js`, `js/basicai-corrective.js`, `js/basicai-parent.js`,
  `js/basicai-splineik.js`, `js/basicai-curve.js`, `js/basicai-layers.js`,
  `js/basicai-gamerig.js`, `js/basicai-bakery.js`, `js/basicai-videomocap.js`,
  `test/test-basicai.js`, `test/test-basicai.json`, `docs/TOOLS-ROUND6-BASICAI.md`.
- Sửa: `index.html` — 1 dòng link Basic AI Studio (ngay sau dòng Basic Rig).
- Không sửa bất kỳ file nào khác.

## Kiểm chứng
- **Test Node** `test/test-basicai.js`: **80 PASS / 0 FAIL** (chạy lại ×2).
  Gồm: progress (ETA chỉ từ tốc độ đo được), chọn profile tốt nhất (poses
  trước điểm, ít xương thắng khi hòa), corrective (xẹp 0.0279→0.0120),
  parent switcher (snap giữ world), spline IK < 2mm + mục tiêu ngoài tầm báo
  sai số thật 1.100 m, bone-from-curve (5 điểm → 5 xương), layers (additive /
  override đúng trọng số), gamerig split (deform 60 < control 5+…, không mất
  clip), bakery (49 frame), videomocap helpers (fps tự chọn 15/10/5, nối vòng
  sai số 30°→0°), file thật (NeckFix 3 profile, soidown 4 chân tỉ lệ 1.23,
  nv2_1 cổ lỗi + tự sửa +1,024 đỉnh).
- **Trình duyệt thật** (headless Chromium + CDP, mirror local, 2026-11-29):
  xem "Số đo thật" ở từng bước trên + video-mocap bên dưới.
  - 0 lỗi console khi tải trang và trong toàn bộ các lần chạy (kể cả video
    10 phút); 0 chồng nút ở 1919px và 390px; không tràn ngang ở 390px
    (scrollW = clientW = 390).
  - Bước 3 trong trình duyệt: sức khoẻ rig **71/100** (3 vấn đề: Root→Pelvis
    dài 0, IKFootRoot 0.490 m, Pelvis trùng Root); Corrective Shape Keys đo
    thật: khuỷu trái xẹp 0.0634→0.0623, khuỷu phải 0.0710→0.0667, gối trái
    0.0565→0.0498.
  - Bước 5 trong trình duyệt: split control **16** / deform **124** (dọn 1
    orphan, 0 xương dài 0; clip Wave 1/1 xương trong deform); bakery 49
    frame; xuất GLB 3,321,980 B kèm 3 clip; xuất baked 3,313,380 B.
- **Toàn bộ suite test (Node, 2026-11-29, sau mọi sửa): 3,319 PASS / 0 FAIL,
  41 suite** (gồm test-basicai 80/0 và test-basicrig 90/0 của builder kia —
  cả hai đều xanh).
- **Video-mocap** (video côn 10s thật, file `staff10s.mp4`, trình duyệt headless
  Chromium + CDP, mirror local, 2026-11-29): chạy hết 9 bước trong **609 giây**
  (trích 604.8s — model lite, delegate GPU, ~2.9s/frame trên SwiftShader).
  Trích: fps tự chọn 10, **101/101 frame có pose**, 36 frame tĩnh bỏ qua,
  0 frame lỗi seek, 0 frame không pose, tin cậy TB **0.96**. Cleanup Rokoko:
  rootLock 94, kneePop 582 (tối đa 6.19°), smoothing 2055. Cắt đầu 0.4s,
  nối vòng sai số **71.83° → 0°**. Biến dạng p95 **1.27×** / tối đa 3.36× —
  **ĐẠT** (không cần Auto Gen sửa rig). **Clip cuối: 97 frame, 9.6s, 10fps,
  22 track — đã lưu vào "Mocap của tôi". Similarity (M6): 0/100 FAIL
  (sai số TB 0.1583, p95 0.4135) — điểm thật đo được, không bịa; thấp là giới
  hạn mesh chibi-vs-người (cùng kết quả với M6 vòng 6: 0→8), clip trích vẫn
  dùng được.**

## Lỗi tìm được khi kiểm chứng trình duyệt (đã sửa)
1. **`bindRig` truyền nhầm `S.rig` thay vì `S.rig.joints`** — `rigSegments()`
   gọi `.map` trên object rig → `TypeError: joints.map is not a function`,
   AI Rig kẹt ở bước 6/8 "Bind — Bone Heat" 62.5% hơn 12 phút (bar đứng yên,
   không báo lỗi). Sửa 5 chỗ gọi `rigSegments(S.rig, …)` → `rigSegments(
   S.rig.joints, …)` (dòng 519, 598, 732, 894, 1177, 1394). Sau sửa: AI Rig
   xong trong 26s. Bài học: test Node không bao phủ `bindRig` (chỉ chạy trong
   trình duyệt) — lỗi chỉ lộ khi chạy thật.
2. **`runAIRig` không có `catch`** — lỗi trên làm bar đóng băng im lặng.
   Đã thêm `catch`: ghi log + hiện lỗi ở panel kết quả + `Prog.finish` với
   thông báo lỗi, không bao giờ kẹt bar nữa.
3. **Retarget luôn FAIL vì gọi sai `requiredUnresolved()`** —
   `requiredUnresolved(mapping, list)` coi `list` là danh sách ĐÃ BIẾT chưa
   resolve, không kiểm tra tên vai trò với map. Handler cũ truyền
   `['spine','chest']` → hàm trả lại cả 2 vai trò → `generateRetarget` FAIL
   mọi clip ("Spine/Chest unresolved") dù mapping 23/23. Sửa: tự lọc
   `['spine','chest'].filter(r => !S.mapping[r])` rồi mới truyền. Cùng lỗi
   ở `fixMappingWithSmoke()` (luôn smoke-test + có thể đổi lại spine/chest
   dù đã map đúng) — sửa tương tự. Sau sửa: 3 clip Attack Melee → REVIEW
   (đúng luật) → tick xác nhận → Apply 3/3.
4. **Similarity M6 crash ở bước 8/9 của Video Auto Gen** —
   `scoreVideoSimilarity(clip, restJoints, mapping)` cần `restJoints` là
   MẢNG `[{name, position}]`, nhưng trang truyền `S.worldJoints` (object
   key theo tên) → `TypeError: restJoints.map is not a function`, cả video
   10 phút trích xong rồi đổ ở bước cuối, không trả kết quả (hàm trả về
   `undefined`). Sửa 2 chỗ gọi thành `S.rig.joints`. Sau sửa: video chạy
   hết 9 bước, similarity đo được **0/100** (điểm thật, giới hạn mesh).
5. **Nút Bakery / Xuất baked / Xuất BVH / Kiểm tra giống video không bật
   sau khi đủ điều kiện** — các handler Split / Bakery / playClip / Video
   Auto Gen đổi `S.split` / `S.bakedClip` / `S.currentClip` / `S.videoClip`
   nhưng không gọi `updateButtons()` (nút chỉ bật khi state đủ). Hậu quả:
   bấm Split xong nút Bakery vẫn mờ; bấm Bakery xong nút Xuất baked vẫn mờ
   (driver đo được `disabledAfterSplit: false` chỉ sau khi sửa). Sửa: thêm
   `updateButtons()` cuối 5 handler (Split, Bakery, playClip, nhánh phát clip
   THREE, Video Auto Gen). Đồng thời sửa lỗi đo của driver (đọc
   `S.bakedClip` trực tiếp thay vì `getState()` — getState chỉ trả
   `baked: true/false`).
6. **Xuất GLB ra 0 clip dù đã Apply** — `exportGLBFile` chỉ lọc `S.clips`
   (clip mocap/video/import), trong khi clip gói Apply là clip procedural
   được `selectedRetargetClips()` tạo tức thì bằng `generateProceduralClip`,
   không lưu trong `S.clips`. Sửa: resolve applied ids từ cả 2 nguồn
   (S.clips + `PACKS` qua `generateProceduralClip`). Sau sửa: GLB xuất
   **3,321,980 B kèm 3 clip** đã Apply.
7. **Nhãn Bind luôn in "nearest-bone" dù chạy Bone Heat** —
   `bindRig` trả `mode: 'boneheat'` nhưng dòng báo so sánh với `'bone-heat'`
   → luôn rơi vào nhánh nearest-bone. Sửa: ghi lại `source` thật từ từng
   `computeAutoWeights` (có fallback thì ghi 'mixed') và báo theo `source`.
8. **Tràn ngang 47px ở 390px** — select `#bai-layer-clip` rộng theo option
   dài nhất (~375px) làm label 412px, vượt viewport 390px (scrollW 437).
   Sửa CSS: `.bai-row label` và `.bai-row select` thêm `min-width: 0` để
   flex item co lại được. Sau sửa: mobile 390px scrollW = clientW = 390,
   0 phần tử vượt.

## Giới hạn trung thực
- Trang này là **tổng hợp trong trình duyệt**, không phải Blender / Auto-Rig
  Pro thật: Bone Heat là xấp xỉ toán học (khoảng cách + falloff + làm mịn),
  không phải heat solver voxel của Blender; IK là xấp xỉ 2–3 xương (FABRIK),
  không phải IK đầy đủ của Blender; Corrective Shape Keys đo xẹp bằng tỉ lệ
  khoảng cách láng giềng, không phải đo thể tích thật.
- **FBX không xuất được trong trình duyệt** — chỉ GLB + BVH + script Blender
  `.py` (chạy script trong Blender để ra FBX).
- Video-mocap vẫn chậm trên máy yếu (trích từng frame bằng MediaPipe),
  không có ngón tay (Pose Landmarker chỉ 33 điểm), điểm giống video chibi có
  thể thấp (giới hạn mesh chibi-vs-người, không phải lỗi trích).
- Chưa thử trên điện thoại thật — mọi số trình duyệt đều đo trên SwiftShader
  (GPU phần mềm) của máy ảo.
- Test Rig 14 tư thế là tư thế 2 chân: nhân vật 4 chân (soidown) chỉ đạt
  3/14 là đúng thiết kế, không phải lỗi rig.
- Chưa kiểm chứng bằng Blender thật (không có Blender trên máy này):
  script `.py` chỉ mới `py_compile` tương tự các round trước, chưa chạy
  trong Blender.
