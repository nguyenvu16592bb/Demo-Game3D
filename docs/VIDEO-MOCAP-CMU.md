# Trích video mocap → BVH chuẩn CMU → Retarget ( + Mixamo ) — Kiểm kê + Thiết kế

Ngày: 2026-12-03. Đội 1 (kiểm kê + thiết kế). **CHỈ đọc + viết docs — không sửa
code, không đẩy GitHub.** Repo làm việc: **`~/workspace/Demo-Game3D/`**
(không phải repo Blender — xem §0). Trang mới: `tools/video-mocap-cmu.html`
(chưa tồn tại — kiểm 2026-12-03: `ls` báo không có file này).

Yêu cầu gốc của user (2026-12-03 ~20:23): 1 nút riêng làm trọn luồng trích
video mocap → BVH chuẩn CMU (31 khớp) → kiểm → sửa biến dạng → retarget lên
nhân vật → tải `.bvh` (+ `.fbx`/`.glb` nếu làm được). Bổ sung (~20:24):
**"Thêm cả file mixamo nữa"** — hỗ trợ thêm file Mixamo: xuất motion đã trích
dưới dạng tương thích Mixamo (`.fbx` khung Mixamo 65 khớp `mixamorig:*` +
`.bvh` khung Mixamo nếu làm được), retarget 2 đích (CMU và Mixamo/Tripo 65
khớp), tùy chọn nhận thêm 1 file Mixamo `.fbx` upload làm nhân vật đích.

Tài liệu nền đã đọc (không đoán — mọi khẳng định dưới đây đều có file:dòng):
- `docs/VIDEO-MOCAP-ALLPAGES.md` (349 dòng, 2026-12-01 — kiểm thử liên tục
  8 video × 10 trang, 605/0 test Node videomocap, full suite 11.018/4).
- `docs/TOOLS-ROUND6-REALMOTION.md` (RealMotion, trụ cột 5 của
  `tools/blender-addons.html`).
- Code thật trong `js/` (xem §1–§3) + 2 file `.bvh` CMU thật
  (`~/workspace/cmu-mocap-full/data/001/01_01.bvh`, `016/16_01.bvh`) +
  file Tripo đích `~/workspace/user/files/tripo_rigged_5clips_2_187v.glb`
  (đọc JSON chunk bằng Python — 65 skin joints, 5 clip).
- Video mẫu của user: `~/workspace/user/media_library/video/22/22a3e54e…d5da36.mp4`
  — đo bằng ffprobe: **10,026667 s, 1280×720, h264, 24 fps** (= 240 frame,
  khớp video "múa quyền 10 s / 240 frame" trong brief).

---

## §0. Pipeline đang ở đâu — kết luận repo (đã kiểm lại, không tin mù)

**Pipeline video mocap nằm ở repo `~/workspace/Demo-Game3D/`, KHÔNG phải repo
`~/workspace/Blender/`.** Bằng chứng kiểm trực tiếp 2026-12-03:

- `grep buildBVH|realPersonGate` trong `~/workspace/Blender/` = **0 kết quả**;
  `~/workspace/Blender/docs/` chỉ có `FBX-EXPORT.md`, `FIX-ROUNDS.md`,
  `MCP-CLI-SETUP.md`, `MUSE-CLI.md`, `PHAN-TICH.md`, `RIGCLAUDE-TEST-GUIDE.md`
  — không có `VIDEO-MOCAP-ALLPAGES.md`.
- `grep` tương tự trong `~/workspace/Demo-Game3D/` trả ~30 file; danh sách
  điều phối viên đưa đã kiểm từng file — **tất cả đều tồn tại** (26/26):
  `docs/VIDEO-MOCAP-ALLPAGES.md`, `docs/TOOLS-ROUND6-REALMOTION.md`,
  `js/realmotion-{compare,library,viewport,footlock,striptimer,ikfk,dummy,retarget}.js`,
  `js/videomocap-studio.js`, `js/videomocap-mixer.js`,
  `js/videomocap-batch-core.js`, `js/fbx-mocap-studio-app.js`,
  `js/fbx-to-bvh-app.js`, `js/bvh-export.js`, `js/clip-tracks.js`,
  `js/basicrig.js`, `js/basicai.js`, `js/basicaccurig-export.js`,
  `js/meshy-pipeline.js`, `tools/video-mocap-studio.html`,
  `tools/fbx-mocap-studio.html`,
  `test/test-videomocap-studio.js/.json`, `test/test-fbx-mocap-studio.js/.json`,
  `test/test-blender-addons-realmotion.js/.json`.
- Kho CMU local: `~/workspace/cmu-mocap-full/` — 2.548 file `.bvh`,
  113 subject, cấu trúc `data/<subject>/<file>.bvh` (đã xác nhận thư mục
  `001/`–`021/`… hiện diện; mẫu `001/01_01.bvh` đọc trực tiếp ở §2).

**Thư mục `~/workspace/MotionCapture/` là gì — đã kiểm, KHÔNG phải pipeline
chính.** Đó là 1 studio độc lập khác ("Motion Capture & Animation Studio Pro
— v1", `index.html` + `css/studio.css` + `js/{app,character,cleanup,clips,
exporter,pose,retarget,text2motion,timeline,viewport}.js`, PixiJS 7.4.2 +
three 0.160.0 + MediaPipe). Điểm khác biệt: nhân vật procedural chibi với
rig 22 xương kiểu Mixamo (`js/character.js:1`), pose MediaPipe viết lại từ
spec của Demo-Game3D (`js/pose.js:6` ghi rõ "from Demo-Game3D
js/mediapipe-map.js, rewritten here"), xuất GLB qua GLTFExporter + BVH qua
writer tự viết có re-parse kiểm lại (`js/exporter.js:1-5`), **không xuất FBX**
("no real FBX writer exists in Three.js — offers a Blender Python script
(GLB -> FBX via bpy) instead"). Không có solve CMU-31, không có
realPersonGate, không có ai-fixer. **Kết luận: MotionCapture/ là studio song
song, không dùng làm nền cho tính năng mới; chỉ tham khảo mapping
MediaPipe khi cần.** Tính năng mới xây trong **Demo-Game3D**,
tái dùng pipeline ở §1.

**Vị trí file thiết kế này:** `Demo-Game3D/docs/VIDEO-MOCAP-CMU.md` (file
đang đọc). Trang mới: `Demo-Game3D/tools/video-mocap-cmu.html` (+ JS mới
`Demo-Game3D/js/video-mocap-cmu.js` nếu cần; tái dùng module hiện có tối đa,
không viết lại — xem §4.7). Link vào trang mới gắn từ
`tools/video-mocap-studio.html` + `tools/video-to-bvh.html` sau khi trang
mới kiểm xong (không gắn trước — tránh link chết). **Không động:**
`RigPython.html` (vòng Fix Rounds đang sửa), `~/workspace/tripo-mocap-work/`
(vòng mocap Tripo đang chạy).

---

## §1. Kiểm kê pipeline video mocap hiện có

### 1.1. Sơ đồ luồng hiện tại (2 đường trích song song — đây là điểm rời rạc lớn nhất)

```
Video mp4/webm (hoặc camera live)
        │
        ├─ (A) ĐƯỜNG 7-KEY ──────────────────────────────────────────────┐
        │   js/mediapipe-capture.js:273 extractFromVideoFile()          │
        │   → js/mediapipe-map.js: landmarksToClip()                    │
        │   → clip 7-key {hips, spine, armL/R, legL/R, head}           │
        │     × 3 trục Euler XYZ + hips bob (m)                         │
        │   → tools/video-mocap-studio.html (xem trước, audit,         │
        │     smooth SG7, fix frame, retarget, xuất BVH 7-key→CMU31    │
        │     qua sevenKeyClipToBVHFrames, xuất GLB/BVH-nhân-vật)      │
        │                                                                │
        └─ (B) ĐƯỜNG 31-KHỚP (solve CMU) ───────────────────────────────┤
            js/mediapipe-capture.js:273 extractFromVideoFile()          │
            → js/video-to-bvh-solve.js:399 solveClip()                  │
            → solved 31 khớp CMU (localEuler XYZ + rootPos)             │
            → js/video-to-bvh-solve.js:610 solvedToBVH() → buildBVH()  │
            → tools/video-to-bvh.html (tải BVH / GLB / JSON landmarks) │
            → tools/fbx-video-mocap.html (solve → audit → retarget    │
              lên rig FBX/GLB → xuất GLB + BVH + manifest)             │
```

Hai đường dùng **chung 1 bước trích landmark** (`extractFromVideoFile`) rồi
rẽ: (A) rẻ, chỉ 7 hướng chi — đủ phát trên nhân vật, nhưng **không có khuỷu/
gối riêng, không có cổ tay/cổ chân riêng, không có root XZ**; (B) đủ 31 khớp
— đúng đích CMU, nhưng trang `video-to-bvh.html` **không có** xem trước trên
nhân vật, không có sửa biến dạng (smooth/fix/foot-lock), không có retarget
Mixamo. Muốn xong 1 clip chuẩn CMU + retarget + sửa lỗi, user hiện phải qua
**ít nhất 3 trang**: `video-to-bvh.html` (trích+solve) → `video-mocap-studio.html`
(kiểm/sửa — nhưng studio lại build lại clip 7-key từ landmark, **bỏ** solve
31 khớp đã có; xem ghi chú transfer ở §1.3) → `fbx-retarget.html` hoặc
`fbx-video-mocap.html` (retarget) → `mocap-ai-fixer.html` (sửa BVH sau xuất).
Đó chính là chỗ rời rạc mà trang mới phải gom lại.

### 1.2. Bảng kiểm kê — trang nào làm gì (tên file + hàm chính)

| # | Trang | Làm gì (đã kiểm code) | Nút chính (id thật trong HTML) | Còn thiếu so với luồng chuẩn CMU |
|---|---|---|---|---|
| 1 | `tools/video-to-bvh.html` — "Video to BVH Converter" | Trích pose → solve 31 khớp → tải BVH/GLB/JSON. Dùng `extractFromVideoFile` + `solveClip` + `solvedToBVH` + `exportSolvedGLB` (`js/video-to-bvh.js`, `js/video-to-bvh-core.js:22 validateVideoFile`, `:17 ACCEPTED_VIDEO_TYPES = mp4/webm`, `:19 MAX_VIDEO_BYTES = 2 GB`). Chọn fps trích 5/10/15/24 (mặc định 24 — "khớp pipeline Python"). | `v2b-pick`, `v2b-fps`, `v2b-start` ("Trích pose → BVH"), `v2b-download-bvh`, `v2b-download-glb`, `v2b-download-json`, `v2b-to-studio` ("Mở trong Video Mocap Studio") | Không xem trước trên nhân vật; không audit/sửa (smooth/fix/foot-lock); không retarget Mixamo; không tùy chọn fps đích 120; không cắt đoạn |
| 2 | `tools/video-mocap-studio.html` — Video Mocap Studio (trang chính) | Trích pose → clip 7-key → audit → smooth → fix → retarget → phát trên nhân vật → xuất BVH (CMU 31) / BVH-nhân-vật / GLB / report.json. Footer trang liệt kê import: `mediapipe-map.js`, `mediapipe-capture.js`, `videomocap-utils.js`, `autogen-progress.js`, `mapping.js`, `autogen-mapping.js`, `bvh-export.js`, `export.js`, `clip-tracks.js`, `rigbiendang.js`, `autogen-ai-fix.js`, `videomocap-studio.js`. Có cổng người-thật chặn 3 nút xuất khi `not-real`. | `vms-btn-extract` ("Trích pose"), `vms-btn-autogen` ("▶ Auto Gen AI — chạy toàn bộ pipeline"), `vms-btn-play/prev/next`, `vms-btn-retarget` ("Retarget clip lên nhân vật"), `vms-btn-playchar` ("▶ Phát clip trên nhân vật"), `vms-btn-smooth` ("Làm mượt lại (Savitzky-Golay 7)"), `vms-btn-fix` ("Tự sửa frame cờ đơn lẻ"), `vms-btn-bvh` ("⬇ Xuất BVH (CMU 31 khớp)"), `vms-btn-bvh-char`, `vms-btn-glb`, `vms-btn-report`. Select: `vms-fps` (5/10/24/15), `vms-model` (auto/lite/full/heavy), `vms-smooth` (one-euro/moving-average/none) | BVH xuất ra là **7-key nội suy lên 31 khớp** (`sevenKeyClipToBVHFrames`, xem §1.3) — không phải solve 31 khớp đầy đủ; root XZ = 0 (đứng tại chỗ); không có fps đích 120; không xuất FBX khung Mixamo; không có nút tốc độ/vòng lặp (đã kiểm: chỉ Phát/Tạm dừng, Prev/Next, thanh frame) |
| 3 | `tools/fbx-video-mocap.html` — FBX Video Mocap | Video → solve 31 khớp → làm mượt → audit → retarget lên rig nhân vật FBX/GLB → xuất GLB + BVH + manifest. Header `js/fbx-video-mocap-app.js:1-20` ghi rõ tái dùng `extractFromVideoFile`, `solveClip/solvedToBVH/exportSolvedGLB`, `landmarksToClip` (đường dự phòng 7-key khi solveClip không đủ frame). | (xem file HTML; luồng: nhập video → solve → retarget → xuất) | Là trang gần luồng mới nhất, nhưng: không có cổng người-thật? (cần đội 2 xác nhận — file app không nhắc gate), không có fix biến dạng đầy đủ (chỉ smooth + audit), không có đích Mixamo 65, không có tùy chọn fps đích/cắt đoạn/đổi tên clip |
| 4 | `tools/live-camera-mocap.html` — Live Camera Mocap | Camera live → trích pose → clip 7-key → "Gửi sang Studio" qua sessionStorage (`videomocap.clip.v1`). `js/live-camera-mocap.js:14` ghi rõ: không viết FBX trong trình duyệt. | (nút quay + gửi sang Studio) | Chỉ nguồn camera, không phải video file; không solve 31 khớp tại chỗ |
| 5 | `tools/video-mocap-batch.html` — Video Mocap Batch | Hàng đợi nhiều video: trích + audit + fix + retarget từng job, báo cáo từng job. `js/videomocap-batch-core.js:479 createBatchQueue`, `:433 buildJobReport`, `:159 auditFrames`, `:262 fixFlaggedFrames`, `:347 savgolSmooth`, `:388 estimateRestJoints`; `js/video-mocap-batch.js` (900 dòng). | (hàng đợi batch + báo cáo) | Làm nhiều video cùng lúc, không phải 1 clip sâu (không có xem trước nhân vật từng clip, không có đích Mixamo) |
| 6 | `tools/videomocap-mixer.html` — Video Mocap Mixer | Trộn clip video-mocap + procedural: resample, smooth quaternion, audit, sửa cờ, xuất BVH. `js/videomocap-mixer.js:251 bvhToClip`, `:355 resampleClip`, `:377 savgolSmoothQuats` (làm mượt trên quaternion — đúng cách, có unwrap), `:585 auditClip`, `:655 fixClipFlags`, `:734 clipToBVHFrames`. Header `:33-38`: **không có FBX writer — đường đổi là BVH → `~/workspace/monster-mocap/fbx_writer.py` hoặc mở BVH/GLB trong Blender**. | (trộn / nối / sửa clip) | Không trích video (trang ghi rõ "File BVH/FBX KHÔNG có trong repo — trang này không tự trích video"); không retarget Mixamo 65 |
| 7 | `tools/videomocap-presets.html` — Video Mocap Presets | Preset cho pipeline videomocap (`js/videomocap-presets.js`, 24/0 test). | (preset) | Chỉ preset, không phải luồng trích |
| 8 | `tools/mocap-ai-fixer.html` — Mocap AI Fixer | Sửa file BVH đã có: parse → audit → auto-fix nhiều vòng → xuất BVH + report. `js/mocap-ai-fixer.js` (857 dòng): `:213 parseBVHRaw`, `:388 auditClip`, `:460 unwrapEulerSeries`, `:470 unwrapClip`, `:523 savgolSmooth1D`, `:586 smoothJoints`, `:600 smoothRoot`, `:608 detectRootDrift`, `:632 clampAuditFlags`, `:709 buildPlan`, `:733 autoFixClip` (`maxRounds`), `:798 toBVHFrames`, `:816 buildReportJson`, `:844 rigbiendangPoses`. Đã sửa 2026-12-01: hợp thành cứng ZXY → đúng (MonkForm 35 → 16 cờ), góc cổ tay sai điểm giữa → đúng. | (nạp BVH → sửa → tải BVH) | Chỉ sửa BVH đã xuất, không trích video, không retarget; là **bước sửa** mà trang mới phải gọi nội bộ (tái dùng `autoFixClip`), không bắt user sang trang khác |
| 9 | `tools/mocap-clip-library.html` — Mocap Clip Library | Thư viện clip (`js/mocap-clip-library.js`, 624 dòng). | (duyệt / chọn clip) | Lưu trữ clip, không trích/sửa |
| 10 | `tools/mocap-skinbind.html` — Motion Capture + Skin Bind Studio | Mocap → retarget → bind da → weight paint → xuất GLB/BVH (`js/mocap-skinbind-*.js`). | (bind da + xuất) | Nhắm tới skin/binding, không phải trích video → CMU |
| 11 | `tools/fbx-mocap-studio.html` (+ `fbx-mocap-batch/cleaner/blender/trimmer.html`) | Họ trang FBX mocap (`js/fbx-mocap-studio-app.js` 976+ dòng, `fbx-mocap-catalog.js`, …). **BUG #3 CÒN TỒN TẠI** — `exportBVHText` viết Euler XYZ thô vào kênh ZXY (xem §2.5). File của nhóm FBX — đội này KHÔNG sửa, chỉ ghi nhận + không tái dùng hàm đó. | (nhập FBX/BVH → sửa → xuất) | Xuất BVH của họ sai Euler (bug #3); không trích video |
| 12 | `tools/fbx-retarget.html` — FBX Retarget | Retarget clip FBX/BVH lên rig đích (FBX/GLB upload), map theo tên + preset, xuất GLB. `js/fbx-retarget-app.js` (1.559 dòng): `:254 retargetClipData`, `:1010 buildBoneMap`, preset `MOCAP_PRESETS` (`:296`, xem §3), `retargetFileName` (`<base>-retarget-<clip>.glb`). Có thống kê map (`mapped/total`, `coveragePct`, `missingAnimated`) + sửa tay. | (chọn nguồn + đích → map → xuất GLB) | Không trích video; không xuất BVH khung Mixamo; không xuất FBX |
| 13 | `tools/fbx-to-bvh.html` — FBX → BVH | Đổi FBX (kể cả Mixamo) → BVH (`js/fbx-to-bvh-app.js`, 976 dòng; `:188`, `:543` xử lý scale file Mixamo = 1). Test 61/0. | (nhập FBX → tải BVH) | Chỉ đổi định dạng, không trích video, không retarget |
| 14 | `tools/blender-addons.html` — Blender Addons, trụ cột 5 RealMotion | So sánh / thư viện / viewport / foot-lock / strip-timer / IK-FK / dummy / retarget cho clip mocap thật (không phải video). `docs/TOOLS-ROUND6-REALMOTION.md`. Hàm chính: `js/realmotion-compare.js:65 REALMOTION_PIPELINE`, `js/realmotion-library.js:85 rmApplyClip`, `js/realmotion-viewport.js:20 rmJerkOfTrack`, `:70 rmBlendClips`, `:102 rmReverseClip`, `:136 rmSmoothClip`, `js/realmotion-footlock.js:74 rmFootSlide`, `:94 rmApplyFootLock`, `js/realmotion-striptimer.js:9 rmStripTimer` (cắt + co/giãn thời gian), `js/realmotion-ikfk.js:14 rmIkSolve2Bone`, `:41 rmIkFkSnap`, `:67 rmBakeIkFk`, `js/realmotion-dummy.js:22 rmDummyCharacters`, `:49 rmApplyClipToDummy`, `js/realmotion-retarget.js:20 RM_RIG_SOURCES`, `:57 rmSourceJoints`, `:65 rmDetectSourceRig`, `:89 rmRetargetFrom`, `:113 rmRetargetCascadeur`. | (thư viện RealMotion + công cụ clip) | Không trích video; retarget của RealMotion là clip→rig có sẵn (Cascadeur/…), không phải CMU-31→Mixamo-65; **nhưng** `rmFootSlide`/`rmApplyFootLock`/`rmStripTimer` là đúng 3 hàm trang mới cần tái dùng cho bước sửa/cắt |
| 15 | `tools/animation.html` — Animation (trang phát chính) | Phát clip / animation trên nhân vật (không có `<title>` — đã kiểm). Dùng chung `js/export.js` + `js/clip-tracks.js` cho phát clip 7-key. | (phát clip) | Không trích, không xuất CMU |
| — | `js/basicrig.js` / `js/basicai.js` / `js/basicaccurig-export.js` / `js/meshy-pipeline.js` | Rig + xuất preset. `basicaccurig-export.js:29,47`: preset xuất cho Unity Humanoid + gán animation Mixamo. `meshy-pipeline.js:1239` preset `['meshyrig','mixamo','ue5_mannequin']`, `:1671 mixamoBoneNameCheck`. | — | Không phải video mocap; chỉ liên quan ở khâu đặt tên xương Mixamo khi xuất |

### 1.3. Hai điểm rời rạc quan trọng nhất (đội 2 phải xử lý khi xây)

1. **Studio bỏ solve 31 khớp khi nhận transfer.** `js/video-to-bvh-solve.js:729-730`
   `buildStudioTransfer` gửi kèm `solved` (solve 31 khớp) qua sessionStorage
   key `videomocap.clip.v1`, nhưng `js/videomocap-studio.js:568-…` ghi rõ:
   "`solved` … is carried through for display only — the Studio pipeline
   re-derives its own 7-key clip from the landmarks; it does not import the
   solve." Nghĩa là đi `video-to-bvh.html` → "Mở trong Studio" thì công solve
   31 khớp bị bỏ, studio tính lại 7-key. Trang mới phải làm ngược lại: **giữ
   `solved` làm dữ liệu chính cho xuất CMU**, chỉ dùng 7-key làm đường dự
   phòng khi `solveClip` không đủ frame (đúng như `fbx-video-mocap-app.js:12-13`
   đã làm).
2. **Retarget ghi đè quaternion nghỉ → gập nhân vật (CHƯA SỬA, ALLPAGES §4b/§7).**
   `js/export.js` dùng `combineAxisTracksToQuats` (`js/clip-tracks.js:422`)
   rồi gán thẳng `bone.quaternion` = quat clip, không cộng quaternion nghỉ;
   xương nv2 có quat nghỉ lớn (chân ~180° X, vai ~90°) nên nhân vật cuộn
   thành cục trên ảnh charview (đã tự xem, `verify/RETARGET-FOLD-FINDING.md`).
   Kèm theo: xuất "BVH (xương nhân vật)" dựng hierarchy từ `getWorldPosition`
   lúc nhân vật đang phát nên offset sai (FK lại: chân ở trên đầu, lean thân
   23–42°). BVH CMU-31 không bị. **Trang mới KHÔNG được tái dùng nguyên đường
   retarget này cho bước xem trước — phải sửa cách cộng rest quat trước, hoặc
   xem trước bằng skeleton CMU-31 thuần (không qua rig nhân vật) cho tới khi
   vòng sửa retarget xong.** Ghi rõ trong thiết kế §4.5.

### 1.4. Khối trích pose (dùng chung cho mọi đường — đã kiểm)

- **Model:** MediaPipe Tasks Vision **1.2.3** (`js/mediapipe-map.js`:
  `TASKS_VISION_VERSION`, `TASKS_VISION_CDN` jsdelivr,
  `POSE_MODEL_URL = .../pose_landmarker_full/float16/1/pose_landmarker_full.task`).
  3 model: lite **5,5 MB** / full **9,0 MB** / heavy **29,2 MB**
  (`POSE_MODEL_SIZES_MB`). Lần đầu cần mạng để tải `.task` (~5,5–9 MB),
  sau đó Cache Storage (`MODEL_CACHE_NAME = 'mediapipe-pose-models'`).
- **Trích:** `js/mediapipe-capture.js:273 extractFromVideoFile(file, onProgress,
  { fps, model, startTime, endTime, signal, skipStatic })` — trả
  `{ frames, report }` (`report`: `sampled/withPose/noPose/skippedStatic/
  model/delegate/probeMs/fromCache`). Studio **bắt buộc tắt `skipStatic`**
  (`tools/video-mocap-studio.html:365` — static-skip làm mất frame tĩnh).
  `SEEK_TIMEOUT_MS = 10000`, `SEEK_RETRIES = 1`, `MAX_MODEL_RETRIES = 3`
  (`js/videomocap-utils.js:32-34`). Model `auto` = probe lite → full nếu GPU
  nhanh (`chooseModelByProbeMs`, ngưỡng `MODEL_PROBE_MS_THRESHOLD = 120`).
- **FPS trích:** `FPS_OPTIONS = [5, 10, 15, 24]` (`js/videomocap-utils.js:19`),
  `DEFAULT_VIDEO_FPS = 10` ("on a weak GPU 15 fps costs…"). Studio mặc định
  24, `video-to-bvh.html` mặc định 24 ("khớp pipeline Python").
- **Tốc độ thật (đã đo):** SwiftShader ~1 frame / 7 s ở 15 fps (ghi trong
  studio HTML); trích thật @5fps lite 11 frame mất 183–221 s (ALLPAGES §4);
  video 10 s ở 24 fps trên GPU phần mềm "có thể mất hàng chục phút"
  (`video-to-bvh.html:65`). Trang hiện % + ETA thật + nút Hủy (đã sửa bug
  Hủy đường thủ công — `tools/video-mocap-studio.html:441`, chỉ lỗi thật mới
  `bar.fail()`, Hủy thì giữ nhãn "Đã hủy").
- **Landmark:** 33 điểm (`LANDMARK_NAMES`, `LANDMARK_INDEX`), world landmarks
  (mét, hips-centred, +Y DOWN, +Z vào màn hình) → chuyển không gian nhân vật
  `(x, y, z) → (x, -y, -z)` bằng `mediapipeToCharacterSpace` (đã kiểm trên
  video gậy thật 2026-11-29: mũi y −0,59, mắt cá y +0,70, mũi z −0,33).
  **Bẫy đã từng xảy ra:** transfer chứa landmark thô chưa qua MCS làm hông
  ra [151,5/68,1/27,1]° thay vì [9,9/70,4/−0,8]° (ALLPAGES §4b,
  `verify/TRANSFER-MCS-BUG.md`) — trang mới phải chạy MCS ngay tại capture,
  không để transfer thô lọt vào solve.
- **Cổng người thật (realPersonGate) — đã có, phải tái dùng nguyên vẹn:**
  `js/videomocap-utils.js:182 computeRealPersonStats` +
  `:226 assessRealPerson`, nối vào `js/mediapipe-map.js` `landmarksToClip` →
  `clip.realPersonGate`, studio chặn 3 nút xuất khi `not-real`.
  Ngưỡng hiệu chuẩn từ số đo thật (ALLPAGES §3) — **ĐÃ HIỆU CHỈNH fix2,
  xem §7**: presence fail < 0,70 / warn < 0,95; đường hông fail < 0,120 m /
  warn < 0,135 m (cũ 0,185/0,195); hipRatio fail < 0,100 / warn < 0,110
  (cũ 0,150/0,158); nghiêng hông fail > 12° / warn > 8°; nghiêng vai
  fail > 15° / warn > 10°; tỉ lệ frame cờ khớp fail > 0,35 / warn > 0,15.
  Verdict: `not-real` khi ≥2 fail hoặc 1 fail + ≥2 warn → **CHẶN xuất**;
  `suspect` khi 1 fail hoặc ≥2 warn → cảnh báo, xuất vẫn mở. Test
  `test/test-videomocap-realperson-gate.js` 29/0 (cũ 23/0 — thêm 6 check
  hồi quy fix2). **Giới hạn đã biết:**
  0d62 (chibi vẽ múa gậy) trên trình duyệt thật ra `real` (audit trình duyệt
  đếm 14/96 cờ = 0,146, vừa dưới ngưỡng warn 0,15 — audit Python đếm 27/96
  = 0,28); video thật trích bằng model lite có thể ra `suspect` (presence
  lite 0,814 < ngưỡng warn). Trang mới phải hiển thị verdict + lý do cụ thể,
  không giấu sau 1 huy hiệu.
- **Giới hạn của 7-key (ghi trong `mediapipe-map.js` header, phải nhắc lại
  trong UI trang mới):** 1 hướng chi không bắt được TWIST quanh trục chi
  (xoay cẳng tay mà khuỷu không di chuyển); người phải quay mặt vào camera
  (quay nghiêng thì clip đọc như nhân vật đã xoay); không ngón tay
  (MediaPipe Pose không có khớp ngón); không có khuỷu/gối làm key riêng.

---

## §2. Đối chiếu BVH xuất ra với file CMU thật

Chuẩn lấy từ **2 file thật** trong `~/workspace/cmu-mocap-full/data/`:
`001/01_01.bvh` (2.752 frame) và `016/16_01.bvh` (đã đọc header + đếm kênh
bằng Python/awk). Cả 2 file cùng 1 khuôn — số liệu dưới đây lấy từ `01_01.bvh`
trừ khi ghi khác; `16_01.bvh` đã xác nhận cùng Frame Time `.0083333` và cùng
dạng CHANNELS.

### 2.1. Bảng đối chiếu (khớp / trật chỗ nào)

| # | Hạng mục | File CMU thật (`01_01.bvh`) | Pipeline hiện tại (đã kiểm code) | Kết luận |
|---|---|---|---|---|
| 1 | Số khớp | **31** (ROOT `Hips` + 30 `JOINT`; `grep -c JOINT` = 30) | `JOINT_ORDER` (`js/video-to-bvh-solve.js:45`, `js/videomocap-studio.js:379 CMU31_ORDER`) đúng **31 tên, đúng thứ tự duyệt pre-order**: Hips, LHipJoint, LeftUpLeg, LeftLeg, LeftFoot, LeftToeBase, RHipJoint, RightUpLeg, RightLeg, RightFoot, RightToeBase, LowerBack, Spine, Spine1, Neck, Neck1, Head, LeftShoulder, LeftArm, LeftForeArm, LeftHand, LeftFingerBase, LeftHandIndex1, LThumb, RightShoulder, RightArm, RightForeArm, RightHand, RightFingerBase, RightHandIndex1, RThumb | ✅ **KHỚP HOÀN TOÀN** (tên + thứ tự + cây cha-con `PARENT`/`CMU31_PARENT`) |
| 2 | Cây phân cấp | LHipJoint/RHipJoint là khớp nối trung gian (OFFSET 0 0 0) dưới Hips; LowerBack dưới Hips; Spine1 → Neck + 2 vai; LeftFingerBase → LeftHandIndex1 + LThumb | `PARENT` (`video-to-bvh-solve.js:54`) giống hệt | ✅ **KHỚP** |
| 3 | Số kênh / frame | **96** (6 root + 30×3; đếm trực tiếp dòng MOTION đầu tiên: `NF = 96`) | `buildBVH` trả `channels = 6 + (order.length − 1) × 3` = 96 với 31 khớp (`js/bvh-export.js`, cuối hàm) | ✅ **KHỚP** |
| 4 | Thứ tự kênh (CHANNELS) | **MỌI khớp đều `Zrotation Yrotation Xrotation`** (đếm `uniq -c`: 30 khớp đều Z Y X); root: `Xposition Yposition Zposition Zrotation Yrotation Xrotation` | `buildBVH` ghi **mọi khớp `Zrotation Xrotation Yrotation`** (Z X Y) — `js/bvh-export.js` (emitJoint) | ❌ **TRẬT — khác thứ tự kênh.** BVH repo tự nhất quán (đọc theo đúng CHANNELS đã khai thì xoay đúng — đã kiểm 0,00° trên 17 clip, xem §2.2) nhưng **không giống khuôn CMU**. Tool nào đọc BVH mà giả định sẵn thứ tự ZYX của CMU (không đọc dòng CHANNELS) sẽ đọc sai. Trang mới: xuất "BVH chuẩn CMU" phải ghi `Zrotation Yrotation Xrotation` + giá trị Euler ZYX tương ứng (`quatToEulerOrdered` đã có sẵn, `js/clip-tracks.js:122`) — xem §4.4 quyết định |
| 5 | Thứ tự Euler | CMU ghi giá trị theo đúng thứ tự kênh ZYX (hợp thành Rz·Ry·Rx) | `buildBVH` chuyển Euler XYZ → ZXY qua quaternion rồi ghi vào slot Z/X/Y (`:201-205`, xem §2.2) | ⚠️ **ĐÚNG về phép xoay, SAI về khuôn** — cùng vấn đề #4: giá trị đúng với kênh đã khai, nhưng khuôn kênh không phải CMU |
| 6 | fps / Frame Time | **120 fps** — `Frame Time: .0083333`, `Frames: 2752`. Đã kiểm thêm: `01_02`, `02_01`, `16_01`–`16_08` đều `.0083333` | Video trích ở 5/10/15/24 fps (`FPS_OPTIONS`, `js/videomocap-utils.js:19` — **không có 120**); `solveClip` mặc định `fps = 24`; `buildBVH` lấy `dt` từ frame times → Frame Time = 1/fps trích (1/24, 1/10…) | ❌ **TRẬT.** BVH xuất ra đúng fps video, không phải 120. Trang mới cần tùy chọn fps đích (§4.4): giữ fps gốc (khuyến nghị mặc định) hoặc resample lên 120 (nội suy — phải ghi rõ là nội suy, không phải dữ liệu mới) |
| 7 | Đơn vị số | **Không phải mét, không phải cm chuẩn.** Đo trực tiếp: đùi (LeftUpLeg→LeftLeg) dài **7,16** đơn vị; cả chân (hông→ngón) **19,42**; hông cao (root Y frame đầu) **17,87**; đốt sống ~**2,03–2,05** mỗi đốt. Tỉ lệ so với mét ≈ ×20 (19,42 đơn vị chân ≈ 0,85 m thật) | `buildBVH` ghi **mét**: hông ~0,95 m (`buildCMU31Joints`: `hipHeight = thigh + shin + 0,08`, tối thiểu 0,45). Header `bvh-export.js` đã cảnh báo: "most tools read it as centimetres — the docs say to scale x100 on import if the tool expects cm" | ⚠️ **TRẬT tỉ lệ nếu đọc thô.** Trang mới phải có tùy chọn đơn vị xuất (mét / cm ×100 — theo quy ước đã ghi trong repo) và ghi rõ vào tên file + manifest; đồng thời kiểm lại bằng cách parse lại BVH vừa xuất (xem §4.6) |
| 8 | OFFSET (rest pose) | Theo từng subject thật, **không đối xứng, có thành phần X/Z**: vd LeftUpLeg OFFSET `1.36306 −1.79463 0.83929`, LeftLeg `2.44811 −6.72613 0`, LeftToeBase `0.15764 −0.43311 2.32255` | `buildCMU31Joints` (`videomocap-studio.js:462`) + `solveClip` (`video-to-bvh-solve.js:488-496`): độ dài đoạn xương = **trung vị đo từ video**, hướng = hướng T-pose chuẩn (`REST_OFFSET_DIR`/`CMU31_OFFSET_DIR`: chân [0,−1,0], thân [0,1,0], tay [±1,0,0], bàn chân [0,0,1]) | ⚠️ **KHÁC BẢN CHẤT, CHẤP NHẬN ĐƯỢC.** Skeleton CMU vốn là theo subject; pipeline dựng rest pose từ chính người trong video là đúng hướng. Ghi rõ trong manifest: rest pose = trung vị video, không phải rest pose của subject CMU nào |
| 9 | End Site | **7** End Site (đếm trực tiếp) | `buildBVH`: End Site `OFFSET 0.0000 0.0500 0.0000` cho mọi khớp lá — với 31 khớp, lá đúng 7 khớp (LeftToeBase, RightToeBase, LeftHandIndex1, LThumb, RightHandIndex1, RThumb, Head) | ✅ **KHỚP SỐ LƯỢNG (7 = 7).** Giá trị offset khác: CMU End Site ngón chân ~1,19–1,21 đơn vị file; repo 0,05 m. Chỉ ảnh hưởng hiển thị đầu chi, không ảnh hưởng xoay |
| 10 | Root position | Có quỹ đạo XZ thật theo từng frame (frame đầu `9.3722 17.8693 −17.3198`) | Đường 31 khớp `solveClip` **CÓ** XZ: `rootPos` = SG9 (window 9) trên hips XZ + `hipsH` từ mắt cá (`max(−y+0,08, 0,45)`) (`video-to-bvh-solve.js:528-536`). Đường 7-key studio **KHÔNG**: `sevenKeyClipToBVHFrames` đặt `rootPos = [0, hipHeight + bob, 0]` (`videomocap-studio.js:508-567`) — nhân vật đi tại chỗ | ⚠️ **ĐƯỜNG 7-KEY TRẬT, ĐƯỜNG 31-KHỚP KHỚP.** Trang mới bắt buộc dùng đường solve 31 khớp cho xuất CMU (xem §1.3 điểm 1); đường 7-key chỉ là dự phòng khi solve không đủ frame |
| 11 | Ngón tay | CMU có 6 khớp ngón: LeftFingerBase / LeftHandIndex1 / LThumb (+ phải). CMU không có đốt ngón 2/3/4, không có ngón giữa/áp út/út | MediaPipe Pose không có khớp ngón (chỉ landmark index/pinky/thumb làm gợi ý vị trí lòng bàn tay). `solveClip` suy xoay ngón từ vector lòng bàn tay (`palmL/palmR` = index − pinky, `video-to-bvh-solve.js:318-319`); chỉ khớp ngón mới được SG7 trên quaternion (`:fingerFramesChanged`) | ⚠️ **HẠN CHẾ CÓ THẬT.** Ngón tay trong BVH xuất ra gần như tĩnh / suy từ lòng bàn tay — không phải mocap ngón thật. Phải ghi rõ trong UI + manifest, không để user tưởng đã bắt được ngón |
| 12 | Audit khớp | (file CMU gốc không kèm audit) | `LIMITS` (`video-to-bvh-solve.js:112`, giống `solve_clip.py`): khuỷu −5..155°, gối −5..150°, cổ tay 0..75°, cổ chân 55..145°, vai 0..180°, hông 40..180°; `auditAngles` + cờ + spike (>600°/s cô lập, hàng xóm <200) + `mean_abs_angular_step` | ✅ **CÓ SẴN, TÁI DÙNG.** Lưu ý ALLPAGES §7: audit trình duyệt vs audit Python đếm cờ khác nhau (ba13 11 vs 16, 5a42 2 vs 3, 4e8b 4 vs 8, c226 20 vs 0, 0d62 14 vs 27) — trang mới phải ghi rõ cờ đếm bằng audit nào |

### 2.2. Bug Euler XYZ → ZXY — ĐÃ SỬA, đã kiểm code hiện tại

- **Bug cũ:** `buildBVH` viết giá trị Euler XYZ thô vào slot Z/X/Y → đọc lại
  bằng hợp thành ZXY cho xoay khác — lệch tới **81,57°** (MonkForm knee_L),
  **102,48°** (CMU Thrust 135_09), trung bình 4,6–9,1°/clip.
- **Code hiện tại ĐÚNG:** `js/bvh-export.js:201-205` — mỗi frame, mỗi khớp:
  `quatToEulerZXY(eulerToQuatXYZ([r[0], r[1], r[2]]))` rồi ghi
  `vals.push(fmt(zxy[2]), fmt(zxy[0]), fmt(zxy[1]))` (Z X Y). Header file
  (:10-18) ghi rõ hợp đồng: input Euler XYZ độ, output ZXY. `clip-tracks.js`
  có đủ hàm: `quatToEulerXYZ` (:73), `eulerToQuatXYZ` (:95),
  `quatToEulerZXY` (:165), `quatToEulerOrdered` (:122),
  `eulerToQuatOrdered` (:177).
- **Bằng chứng kiểm:** test `deform-export` **20/0**, lệch tối đa **0,00°**
  trên 17 clip (ALLPAGES §5 #1, §6); kiểm thêm bằng trình duyệt: BVH a707
  giữ đúng xoay hông clip (lệch quaternion median 1,57°, max 9,35° / 144
  frame — lệch này do SG7, không phải do xuất; xem §2.4).
- **Đường 7-key cũng đã sửa** (ALLPAGES §5 #4): `sevenKeyClipToBVHFrames`
  đặt xoay 7-key nguyên lên **1 khớp duy nhất** (LeftArm / LeftUpLeg…)
  thay vì nhân đôi lên 2 khớp (`R(e)·R(e)` từng làm vai lệch tới ~83°,
  hông ~62°; chia đôi `div=2` vẫn lệch tới 30° vì `R(e/2)·R(e/2) ≠ R(e)`).
  Còn lệch ≤17° do chưa bù xoay hông — giới hạn có sẵn, không phải lỗi.

### 2.3. Chỗ nào pipeline hiện tại chưa chuẩn CMU — tóm tắt

1. **Thứ tự kênh ZXY thay vì ZYX của CMU** (§2.1 #4) — cần quyết định ở §4.4.
2. **fps 24 (hoặc 5/10/15) thay vì 120** (§2.1 #6) — cần tùy chọn fps đích.
3. **Đơn vị mét thay vì tỉ lệ số của file CMU** (§2.1 #7) — cần tùy chọn
   đơn vị + ghi manifest.
4. **Đường 7-key không có root XZ, không khuỷu/gối riêng** (§2.1 #10) — trang
   mới phải dùng đường solve 31 khớp làm chính.
5. **Ngón tay suy từ lòng bàn tay, không phải mocap thật** (§2.1 #11).

### 2.4. Lỗi còn tồn tại liên quan trực tiếp tới trang mới (ALLPAGES §7 — không sửa trong vòng này, nhưng thiết kế phải né)

- **SG7 làm mượt Euler không unwrap qua điểm gãy yaw:** nút Làm mượt
  (`savgol7` trên từng thành phần Euler, `videomocap-studio.js:202`) gặp yaw
  hông nhảy 66° → −56° trong 1 frame (ba13 f149→f150, đoạn xoay nhanh) rồi
  bôi ra ±3 frame: BVH ba13 vs clip thô lệch quaternion median 3,07°,
  p90 14,0°, 41/240 frame >10°, max **149,5°** tại f150 (tập trung f142–211,
  trùng cụm cờ cổ chân). `buildBVH` trung thực với clip đã mượt — lệch là
  tác dụng của SG7. **Thiết kế:** trang mới làm mượt trên **quaternion**
  (đã có `savgolSmoothQuats`, `videomocap-mixer.js:377`, và `unwrapClip`,
  `mocap-ai-fixer.js:470`) thay vì SG7 trên Euler; giữ nút SG7 cũ làm tùy
  chọn có cảnh báo, không làm mặc định.
- **Audit trình duyệt ≠ audit Python** (xem §2.1 #12) — ảnh hưởng trực tiếp
  tới `jointFlagRate` của cổng người-thật (§1.4). Trang mới hiển thị cả 2
  con số khi có (audit lúc trích + audit lúc kiểm lại), không gộp thành 1.
- **Xuất GLB timeout khi máy quá tải:** sweep dưới tải cao có 2 lần xuất GLB
  timeout ở 300 s + 1 lần xuất BVH-nhân-vật timeout ở 90 s; chạy lại khi tải
  thấp đều xong (GLB ~3,0 MB/video). Trang mới: xuất GLB chạy async có tiến
  độ + timeout rõ ràng + thử lại, không treo nút.
- **Model `.task` lần đầu cần mạng** (VM chưa kiểm được lần tải CDN thật).

### 2.5. Bug #3 — xuất BVH của họ FBX vẫn sai (không thuộc vòng này, nhưng trang mới KHÔNG được tái dùng)

`js/fbx-mocap-studio-app.js` — đã kiểm lại code hiện tại 2026-12-03, **bug
còn nguyên**:
- `:924` khai `CHANNELS 3 Zrotation Xrotation Yrotation` (và root `:924`
  `CHANNELS 6 … Zrotation Xrotation Yrotation`);
- `:962` (trong `exportBVHText`) ghi `row.push(fmt(e.z), fmt(e.x), fmt(e.y))`
  với `e = eulerAtKey(clip, key, i)` (`:555-568`) — Euler XYZ thô, track dựng
  bằng `quatToEulerXYZ` (`:424`), FK hợp thành bằng `eulerToQuatXYZ` (`:616`)
  — đúng cơ chế lỗi #1 đã sửa ở `buildBVH` (§2.2).
- Hậu quả: đọc lại bằng hợp thành ZXY cho phép xoay khác. File của nhóm FBX,
  đội này không sửa. **Trang mới chỉ dùng `js/bvh-export.js buildBVH` +
  `js/video-to-bvh-solve.js solvedToBVH` để xuất BVH; cấm gọi `exportBVHText`.**

---

## §3. Kiểm kê phần Mixamo (phạm vi bổ sung "Thêm cả file mixamo nữa")

### 3.1. Map CMU 31 → Mixamo đã có từ trước — ĐÃ CÓ, trong repo, đã kiểm code

**`js/fbx-retarget-app.js:296-372` — `MOCAP_PRESETS`** (preset mapping mocap:
Mixamo 41 khớp ↔ CMU 31 khớp ↔ UniRig 34 xương). Đã kiểm trực tiếp:

- **Nguồn tên đã xác minh bằng dữ liệu thật** (ghi trong comment `:296-310`):
  Mixamo 41 = `strings()` trên `nhanvat2_1_mixamo_202228-28230600.fbx`
  (41 tên `mixamorig:*`, trừ `Hips_skin` không phải xương); CMU 31 =
  HIERARCHY trong `data/mocap/cmu-12/02_01.bvh`; UniRig 34 = skin joints
  `bone_0..bone_33` trong GLB v8/v9.
- Preset **`cmu31-mixamo41`** ("CMU 31 khớp → Mixamo 41 khớp"): 31 cặp,
  trong đó **3 cặp target null** (không có xương tương đương — ghi rõ lý do,
  không bịa chuyển động):
  - `LHipJoint` → null — "Khớp nối trung gian của CMU, không có xương tương
    đương trên Mixamo — bỏ qua."
  - `RHipJoint` → null — như trên.
  - `Neck1` → null — "CMU có 2 đốt cổ (Neck, Neck1), Mixamo chỉ có 1 (Neck)
    — bỏ qua Neck1."
  - Còn lại map 1–1 theo tên (Hips→Hips, LeftUpLeg→LeftUpLeg,
    LeftLeg→LeftLeg, LeftFoot→LeftFoot, LeftToeBase→LeftToeBase, …,
    LowerBack→Spine, Spine→Spine1, Spine1→Spine2, Neck→Neck, Head→Head,
    LeftShoulder→LeftShoulder, LeftArm→LeftArm, LeftForeArm→LeftForeArm,
    LeftHand→LeftHand).
  - Ngón tay (dịch 1 nấc vì Mixamo có đốt ngón riêng):
    `LeftFingerBase → LeftHandIndex1`, `LeftHandIndex1 → LeftHandIndex2`,
    `LThumb → LeftHandThumb1` (phải tương tự).
- Preset ngược **`mixamo41-cmu31`** ("Mixamo 41 khớp → CMU 31 khớp"): unmapped
  gồm `HeadTop_End` (đầu mút Mixamo, CMU không có), `LeftHandIndex3/4`,
  `LeftHandThumb2/3/4` (CMU chỉ có 1 đốt ngón trỏ + 1 ngón cái — bỏ qua).
- **Cách dùng:** `applyMocapPreset()` khớp tên thật trong file (chuẩn hóa
  bằng `normalizeBoneName` — lột `mixamorig:` / `mixamorig` không hai chấm /
  `Modelmixamorig…` mà FBXLoader thêm, `:95-103`) → trả `overrides` đưa thẳng
  vào `buildBoneMap()` làm `manualOverrides` (`:1010`). `retargetClipData`
  (`:254`) copy track theo boneMap, bỏ track của xương không map.
- **Lưu ý trái/phải UniRig:** GLB không ghi hướng mặt nhân vật nên bên A
  (x+) / bên B (x−) không khẳng định được bên nào là trái — preset ghi rõ
  side A/B + nút "Đổi bên trái/phải" (`swapPresetSides`). **Riêng preset
  CMU↔Mixamo không bị vấn đề này** (tên đã ghi rõ Left/Right).
- **Hàm nền khác (đã có):** `js/mocap-bvh.js:32` normalize tên (lột
  `mixamorig:`), `:48 fuzzyBoneToRole`, `:65 bvhBoneToRole`, `:135 parseBVH`;
  `js/mapping.js:8` aliases (`mixamorig:Hips`…), `:34-38` normalize;
  `js/mocap-import.js` map 23 role (`ROLE_KEYS`).

### 3.2. Mixamo 41 vs Mixamo 65 (file Tripo đích) — đã đo thật, khớp số

File Tripo đích `~/workspace/user/files/tripo_rigged_5clips_2_187v.glb`
(1.848.908 B) — đọc JSON chunk bằng Python 2026-12-03:

- **67 nodes, 1 skin, 65 skin joints, toàn bộ tên `mixamorig:*`, 5 clip:
  `Attack`, `Idle`, `Run`, `Run_FBX`, `Walk`.**
- Danh sách 65 khớp (đã đọc hết): Hips, LeftUpLeg, LeftLeg, LeftFoot,
  LeftToeBase, **LeftToe_End**, RightUpLeg, RightLeg, RightFoot,
  RightToeBase, **RightToe_End**, Spine, Spine1, Spine2, LeftShoulder,
  LeftArm, LeftForeArm, LeftHand, **LeftHandIndex1–4, LeftHandMiddle1–4,
  LeftHandPinky1–4, LeftHandRing1–4, LeftHandThumb1–4**, Neck, Head,
  **HeadTop_End**, RightShoulder, RightArm, RightForeArm, RightHand,
  **RightHandIndex1–4, RightHandMiddle1–4, RightHandPinky1–4,
  RightHandRing1–4, RightHandThumb1–4**.
- Đối chiếu: **65 = 41 (preset) + 24.** 24 khớp thêm = mỗi tay 12 khớp:
  Middle1–4, Pinky1–4, Ring1–4 (3 ngón × 4 đốt × 2 tay). Preset 41 đã có
  Index1–4 + Thumb1–4 mỗi tay; Tripo bổ sung Middle/Pinky/Ring.
- **Kết luận cho map CMU 31 → Mixamo 65:** lấy preset `cmu31-mixamo41` làm
  nền (28/31 khớp map được), cộng thêm **24 khớp ngón Middle/Pinky/Ring
  KHÔNG có nguồn CMU** → giữ xoay nghỉ (identity, 0°) và ghi rõ trong
  manifest + UI ("24 khớp ngón giữa/áp út/út không có dữ liệu — giữ nguyên").
  Không copy xoay Index sang Middle/Pinky/Ring (bịa chuyển động). 3 khớp
  CMU không map được giữ nguyên như preset: LHipJoint, RHipJoint, Neck1.
  Thêm 2 khớp đầu mút Tripo không nhận xoay: LeftToe_End, RightToe_End,
  HeadTop_End (giống `HeadTop_End` trong preset ngược).

### 3.3. Xuất FBX khung Mixamo — CHƯA CÓ (phải làm mới, xem §4.4)

- **Trình duyệt không có FBX writer.** Đã kiểm 6 chỗ ghi rõ điều này:
  `js/bvh-export.js:2-3`, `js/video-to-bvh.js:17`, `js/live-camera-mocap.js:14`,
  `js/video-mocap-batch.js:20`, `js/videomocap-mixer.js:33-38`,
  `~/workspace/MotionCapture/js/exporter.js:1-5` (đề nghị script Blender
  Python GLB→FBX thay vì file .fbx giả). **Không được viết file .fbx giả.**
- **Đường FBX có thật duy nhất hôm nay:** Python
  `~/workspace/monster-mocap/fbx_writer.py` — FBX ASCII 7.5 viết tay, đã
  kiểm header: đơn vị cm (`UnitScaleFactor 1.0`), xoay độ, thứ tự xoay XYZ
  (`eEulerXYZ`, RotationOrder 0 — cùng quy ước `THREE.Euler 'XYZ'` /
  `quatToEulerXYZ` nên góc XYZ viết ra hợp thành đúng quaternion đã solve),
  1 Model (LimbNode) mỗi khớp, Lcl Translation tĩnh = offset T-pose, Lcl
  Rotation tĩnh = 0, Hips thêm curve T (quỹ đạo root), mọi khớp có curve R,
  240 key/curve @ 24 fps, thời gian FBX `KTIME_PER_SEC = 46186158000`.
  **Nhưng:** `JOINT_ORDER` của nó là **CMU 31** (khớp tên CMU, không prefix
  `mixamorig:`) — tức file FBX hiện ra là **khung CMU, không phải khung
  Mixamo**. Muốn `.fbx` khung Mixamo 65 khớp phải **mở rộng
  `fbx_writer.py`** (thêm danh sách khớp Mixamo 65 + tên `mixamorig:*` +
  map xoay CMU→Mixamo theo §3.2 + rest offset theo T-pose Mixamo) — việc
  Python offline, làm được, là đường khuyến nghị (§4.4 phương án A). Lưu ý:
  `monster-mocap/` là thư mục làm việc ngoài repo Demo-Game3D — đội 2 xác
  nhận vị trí repo/chủ sở hữu trước khi sửa.
- **Phương án B (dự phòng):** xuất GLB nhân vật Mixamo + clip (đã có:
  `exportSolvedGLB`, GLTFExporter) rồi mở trong Blender → Export FBX
  (Blender giữ tên `mixamorig:*`). Không làm trong trình duyệt. Ghi rõ trong
  UI để user không chờ nút "Tải FBX Mixamo" bấm là có ngay trong trình duyệt
  nếu đội 2 chưa xong phương án A.

### 3.4. BVH khung Mixamo — CHƯA CÓ sẵn, nhưng làm mới RẺ (tái dùng buildBVH)

- Chưa có trang/hàm nào xuất BVH với hierarchy Mixamo. Nhưng `buildBVH`
  (`js/bvh-export.js:88`) nhận **joints tùy ý** `[{name, parent, position}]`
  + frames `{rootPos, rotations}` — chỉ cần đội 2 dựng danh sách 65 khớp
  Mixamo (tên `mixamorig:*`, parent theo cây Mixamo, position = rest offset
  của rig đích) + rotations đã map theo §3.2 là có BVH khung Mixamo.
  **Quyết định cần chốt ở §4.4:** thứ tự kênh của BVH Mixamo (khuyến nghị
  giữ cùng quy ước với BVH CMU của trang — ZYX — để 2 nút tải nhất quán,
  và ghi rõ vào header comment của file + manifest).
- Chưa có: rest offset T-pose của rig Mixamo 65 trong code JS (chỉ có rest
  của CMU-31 và của rig UniRig 34 trong preset). Đội 2 lấy rest offset từ
  chính file GLB/FBX đích user upload (đọc vị trí khớp lúc T-pose) — không
  hardcode số đo của Tripo rồi áp cho mọi rig Mixamo khác.

### 3.5. Retarget 2 đích — ĐÃ CÓ NỀN, thiếu 1 mảnh

| Đích | Nền đã có | Còn thiếu |
|---|---|---|
| Nhân vật khung CMU (31 khớp — skeleton solve, dummy, rig CMU) | `solveClip` → skeleton 31 khớp thuần; `exportSolvedGLB` (GLB skeleton-only, không mesh); `realMotion-dummy.js:22 rmDummyCharacters` / `:49 rmApplyClipToDummy`; `realMotion-retarget.js:89 rmRetargetFrom` / `:113 rmRetargetCascadeur` | Xem trước skeleton 31 khớp trên trang mới (chưa có trang nào xem trước solve 31 khớp — studio chỉ xem trước 7-key) |
| Nhân vật khung Mixamo / Tripo 65 khớp | Preset `cmu31-mixamo41` (§3.1); `fbx-retarget-app.js:254 retargetClipData` + `:1010 buildBoneMap` (map theo tên, báo `coveragePct`, `missingAnimated`); `fbx-video-mocap-app.js` retarget lên rig FBX/GLB; `mapping.js`/`mocap-bvh.js` chuẩn hóa tên Mixamo | Map mở rộng 41 → 65 (§3.2); **sửa lỗi gập nhân vật do thiếu rest quat** (§1.3 điểm 2) — bắt buộc trước khi cho xem trước/retarget lên Tripo, nếu không preview sẽ cuộn thành cục |
| File Mixamo `.fbx` upload làm đích | `fbx-retarget.html` đã nhận FBX đích (đọc tên xương thật → `buildBoneMap` → map tay → xuất GLB `<base>-retarget-<clip>.glb`); `fbx-to-bvh-app.js` đọc FBX Mixamo (scale 1) | Chỉ còn **nối vào trang mới** (ô upload + nút "Dùng file Mixamo này làm đích" + báo coverage + nút đổi bên nếu cần). Ghi rõ trong thiết kế: nếu không kịp trong vòng này thì là **follow-up có tên**, không âm thầm bỏ (user yêu cầu rõ "nhận thêm file Mixamo .fbx làm nhân vật đích") |

### 3.6. V9 CMU retarget — KHÔNG TÌM THẤY script trong phạm vi đã tìm (ghi thật)

MEMORY.md ghi "CMU retarget V9 — ĐÃ SỬA XONG 2026-11-30 ~23:03, 24 FBX v9 +
2 GLB 12 clip". Đội 1 đã tìm: `grep mixamorig` trong `*.py` toàn
`~/workspace/` (trừ `tripo-mocap-work/`, thư mục vòng đang chạy — không động)
**không trả về file Python nào** trước khi lệnh tìm bị dừng do quét chậm
(cây workspace quá lớn); các file `.md` nhắc "v9" chỉ còn trong snapshot
memory, không phải script. **Kết luận trung thực:** trong phạm vi đã kiểm
(Demo-Game3D + monster-mocap), map CMU→Mixamo **đã xác minh được bằng code
là `MOCAP_PRESETS`** (§3.1) — trang mới lấy đó làm nền, KHÔNG lấy V9 làm
nền (không có file để đối chiếu). Điều phối viên xác nhận lại vị trí script
V9 nếu muốn dùng V9; nếu V9 chỉ là artifact FBX/GLB đã giao thì không ảnh
hưởng thiết kế (map trong `MOCAP_PRESETS` đã đủ + đã kiểm tên thật).

---

## §4. Thiết kế tính năng mới — trang riêng `tools/video-mocap-cmu.html`

### 4.1. Vị trí + nguyên tắc

- **Repo:** `Demo-Game3D`. **Trang:** `tools/video-mocap-cmu.html` (mới).
  **JS:** tái dùng tối đa module hiện có, chỉ thêm 1 file mới
  `js/video-mocap-cmu.js` (điều phối luồng + UI + map CMU→Mixamo65 + xuất
  BVH Mixamo) — **không sửa** các file hiện có trừ khi vòng sửa retarget
  (§1.3 điểm 2) được duyệt riêng. Link vào từ `tools/video-mocap-studio.html`
  + `tools/video-to-bvh.html` sau khi kiểm xong.
- **1 nút riêng làm trọn luồng** (user yêu cầu): nút chính
  **"▶ Trích video → BVH chuẩn CMU"** (Auto chạy hết §4.2), đồng thời giữ
  các nút từng bước để user kiểm soát (Trích pose / Kiểm / Sửa / Retarget /
  Xem trước / Tải). Mọi bước dài đều có **thanh loading: % + bước hiện tại +
  ETA thật + nút Hủy** (quy ước của user cho mọi nút dài; dùng
  `js/autogen-progress.js` như studio — Hủy chỉ đổi nhãn "Đã hủy", không
  báo lỗi giả; xem §1.4).
- **Không bịa:** mọi con số hiển thị đều từ đo thật (frame trích được,
  presence, cờ khớp, travel, foot slide); chỗ nào chưa đo thì ghi
  "không đo được", không ghi 0 (bài học từ lỗi "Poses 0/14 FAIL" đã sửa ở
  `js/rigbiendang.js:449-452`).
- **2 đường dữ liệu rõ ràng:** đường chính = **solve 31 khớp**
  (`solveClip`); đường dự phòng = **7-key** (`landmarksToClip`) chỉ khi
  solve không đủ frame. UI ghi rõ đang dùng đường nào.

### 4.2. Luồng trọn vẹn (7 bước, 1 nút Auto + nút từng bước)

```
[1] Chọn video ──▶ [2] Cổng người thật ──▶ [3] Trích pose từng frame
      (.mp4/.webm,              (realPersonGate:              (MediaPipe Pose
       ≤2 GB, kéo-thả              real / suspect /             Landmarker,
       hoặc chọn file)             not-real → chặn xuất)        fps + model chọn)
        │                              │                              │
        ▼                              ▼                              ▼
[4] Dựng BVH chuẩn CMU ──▶ [5] Kiểm ──▶ [6] Sửa biến dạng ──▶ [7] Retarget
    (solveClip 31 khớp,        (frame trích được,     (mượt quaternion,   (2 đích: CMU-31
     fps đích, đơn vị,          góc khớp + cờ,        khóa chân, gỡ       + Mixamo-65/
     thứ tự kênh ZYX)           độ giãn chi, trượt    xuyên, unwrap      Tripo / Mixamo
                                chân, tay chân cử     yaw, cắt đoạn)     .fbx upload)
                                động thật)                              │
        │                              │                              ▼
        └──────────────▶ [8] Xem trước animation trên nhân vật ◀────────┘
                              (skeleton CMU-31 + nhân vật đích)
                                        │
                                        ▼
                              [9] Tải xuống — NHÃN RÕ CMU / MIXAMO
                              (.bvh CMU-31 · .bvh Mixamo-65 · .glb ·
                               .fbx Mixamo-65 · report.json / manifest.json)
```

**Bước 1 — Chọn video.**
- Kéo-thả hoặc nút "Chọn file video…". Chấp nhận `.mp4`, `.webm`
  (`ACCEPTED_VIDEO_TYPES`, `video-to-bvh-core.js:17`); kiểm bằng
  `validateVideoFile` (`:22`); cap 2 GB (`MAX_VIDEO_BYTES`) — chỉ là cap
  sanity, giới hạn thật xem §5 (video dài chưa thử).
- Hiện ngay: tên file, thời lượng, fps gốc, độ phân giải (đọc bằng
  `<video>` metadata, không cần ffprobe). Video mẫu của user: 10,03 s,
  1280×720, 24 fps → 240 frame (đã đo bằng ffprobe).
- Tùy chọn ngay từ đầu (để user không phải chạy lại): **fps trích**
  (5/10/15/24 — mặc định 24, khớp pipeline Python; ghi chú "GPU yếu chọn
  5–10 + model lite"), **model pose** (auto/lite/full/heavy — mặc định
  auto), **làm mượt** (one-euro mặc định / moving-average / không),
  **fps đích** (§4.4), **đơn vị xuất** (§4.4), **tên clip** (mặc định =
  tên file video bỏ đuôi; cho đổi tên trước khi tải — user yêu cầu).

**Bước 2 — Cổng người thật (chạy ngay sau khi có landmark, trước mọi nút xuất).**
- Tái dùng nguyên `computeRealPersonStats` + `assessRealPerson`
  (`js/videomocap-utils.js:182,226`) — không viết lại ngưỡng, không hạ
  ngưỡng để "cho qua".
- Hiển thị **đầy đủ 6 tín hiệu + verdict**, không chỉ 1 huy hiệu:
  presence TB, đường hông (m), hipRatio, nghiêng hông (°), nghiêng vai (°),
  tỉ lệ frame cờ khớp + nguồn audit (trình duyệt). Verdict:
  - `real` → đi tiếp bình thường.
  - `suspect` → banner vàng + liệt kê lý do (`reasons`) + nút xuất vẫn mở
    (ghi cờ vào manifest).
  - `not-real` → banner đỏ "Video có thể không phải người thật (vẽ/AI) —
    không trích xuất được clip tin cậy" + **chặn mọi nút tải BVH/FBX/GLB**
    (giống studio chặn 3 nút xuất) + vẫn cho xem trước skeleton để user
    tự thấy biến dạng. Ghi rõ giới hạn: 0d62 có thể lọt thành `real` trên
    trình duyệt (audit trình duyệt đếm ít cờ hơn Python — §2.1 #12).
- Cổng chạy trên landmark **đã qua MCS** (`mediapipeToCharacterSpace` ngay
  tại capture — bẫy §1.4).

**Bước 3 — Trích pose từng frame.**
- `extractFromVideoFile` (`js/mediapipe-capture.js:273`) với
  `skipStatic: false` (bắt buộc — studio đã ghi rõ lý do), signal Hủy,
  `onProgress` → thanh % + "Trích frame X/Y — ETA ~N s — model lite/full".
- Sau trích: báo cáo `extraction` (`sampled/withPose/noPose/skippedStatic/
  model/delegate/probeMs/fromCache`) + **frame trích được / tổng frame**
  + frame mất (noPose) liệt kê theo thời gian. Frame mất KHÔNG bịa bằng
  nội suy im lặng: nếu có frame mất thì nội suy tuyến tính landmark và
  **ghi rõ số frame đã nội suy** vào manifest (solveClip hiện nội suy
  frame outlier bị loại — `video-to-bvh-solve.js` §1 — giữ hành vi đó
  + ghi số lượng).
- Hiển thị overlay skeleton lên frame video (tái dùng `drawPoseSkeleton`,
  `video-to-bvh-solve.js:681`) để user tự xem landmark có bám người không.

**Bước 4 — Dựng BVH chuẩn CMU (31 khớp).**
- **Đường chính:** `solveClip(frames, { fps })` (`video-to-bvh-solve.js:399`):
  outlier rejection 0,25 m → One Euro từng trục landmark → vị trí khớp
  (`jointPositions`) → độ dài đoạn xương trung vị → rest offset T-pose →
  `solveFrame` từng frame (basis aim+pole, twist cổ tay/cổ chân từ lòng
  bàn tay/bàn chân) → SG7 chỉ trên khớp ngón (quaternion đã đổi dấu liên
  tục) → `localEuler` XYZ → rootPos SG9 → audit (`auditAngles`, `LIMITS`)
  + spike + `mean_abs_angular_step`.
- **Đường dự phòng:** chỉ khi `solveClip` throw (ít hơn 2 frame): dùng
  `landmarksToClip` (7-key) + `buildCMU31Joints` + `sevenKeyClipToBVHFrames`
  — UI ghi rõ "đang dùng đường 7-key (dự phòng): không có khuỷu/gối riêng,
  không có root XZ" (§2.1 #10).
- **Quyết định xuất chuẩn CMU (đội 2 chốt trước khi code, đề xuất của đội 1):**
  - **Thứ tự kênh: ZYX như file CMU thật** (`Zrotation Yrotation Xrotation`
    mọi khớp; root `Xposition Yposition Zposition Zrotation Yrotation Xrotation`).
    Giá trị = Euler ZYX qua quaternion (`quatToEulerOrdered(q, 'ZXY')`…
    kiểm lại tên hàm: `clip-tracks.js:122 quatToEulerOrdered`,
    `:177 eulerToQuatOrdered` — dùng đúng hàm ordered, không viết tay).
    Lý do: tên nút tải là "BVH chuẩn CMU" thì khuôn phải giống CMU; giữ
    ZXY cũ thì chỉ "đúng xoay" chứ không "chuẩn CMU". `buildBVH` hiện tại
    giữ nguyên cho các caller cũ (không sửa — tránh hồi quy); trang mới
    thêm hàm xuất riêng (vd `buildBVH_CMU`) hoặc thêm `opts.channelOrder`.
  - **fps đích (tùy chọn, mặc định = fps trích):** "fps gốc (24)" /
    "120 fps (chuẩn CMU — nội suy)". Chọn 120 → resample bằng
    `resampleClip` (`videomocap-mixer.js:355`) / nội suy tuyến tính trên
    quaternion (slerp — `quatSlerp`, `mocap-ai-fixer.js:151`) + ghi rõ vào
    manifest "resampled 24→120 bằng nội suy, không phải dữ liệu mới".
    Không làm tròn Frame Time sai: `Frame Time = 1/fps_đích` đúng 6 chữ số
    thập phân (CMU ghi `.0083333`).
  - **Đơn vị (tùy chọn, mặc định = mét):** "mét (như BVH repo hiện tại)" /
    "cm ×100 (quy ước trong `bvh-export.js` header)". Ghi đơn vị vào tên
    file (vd `*_cm.bvh`) + manifest. Không tự nhận "đơn vị CMU gốc" vì
    tỉ lệ số của file CMU không phải cm chuẩn (§2.1 #7).
  - **Tên file tải:** `<tên-clip>_cmu31_<fps>fps.<đơn-vị>.bvh`
    (vd `muquyen_cmu31_24fps_m.bvh`) — không để tên chung chung `clip.bvh`.

**Bước 5 — Kiểm (chạy tự động sau bước 4, hiện bảng kết quả, không chỉ PASS/FAIL).**
Tái dùng: `auditClip` (`mocap-ai-fixer.js:388` / `videomocap-mixer.js:585`),
`solveClip.audit`, `buildClipReport` (`videomocap-studio.js:314`),
`rmFootSlide` (`realmotion-footlock.js:74`), `sampleLimbTravel`
(`clip-tracks.js:310`). Bảng kiểm:

| Kiểm | Cách đo (hàm có sẵn) | Ngưỡng / ghi chú |
|---|---|---|
| Frame trích được | `extraction.sampled/withPose/noPose` | Hiện "240/240, mất 0" — mất >5% thì cảnh báo |
| Góc khớp + cờ | `auditAngles` + `LIMITS` (khuỷu −5..155, gối −5..150, cổ tay 0..75, cổ chân 55..145, vai 0..180, hông 40..180) | Liệt kê từng cờ (frame, khớp, giá trị, giới hạn) như studio; phân biệt cờ đơn lẻ (spike) vs cờ kéo dài (chuyển động thật — vd nhón gót lúc xoay) |
| Độ giãn chi | FK từ BVH giữ độ dài đoạn xương theo cấu trúc nên stretch p95/max ≈ 1,00 — **chỉ số này KHÔNG phát hiện biến dạng góc** (ALLPAGES §1). Hiện số nhưng ghi rõ giới hạn + dựa vào cờ khớp + lệch round-trip thay vì stretch | Không dùng stretch làm cổng chặn |
| Trượt chân | `rmFootSlide` (đo mm, 2 chân) | Số đo thật trên video mẫu: đi bộ a707 176/154 mm, múa quyền ba13 533/804 mm (xoay nhanh). Hiện số + ngưỡng cảnh báo do đội 2 hiệu chuẩn từ số đo thật, không bịa ngưỡng |
| Tay chân cử động thật | travel cổ tay / bàn chân (`sampleLimbTravel`): ba13 cổ tay L 1,514 m / R 1,469 m, bàn chân L 0,819 m / R 1,183 m; đứng yên 6d61 cổ tay ~0,4 m, bàn chân 0,132 m | Clip "đứng yên" mà travel tay >1 m = nghi ngờ (người khác / camera rung). Hiện travel để user tự thấy |
| Độ mượt | `mean_abs_angular_step` (°/frame) + spike >600°/s (`solveClip` trả `spikes`) | ba13 sau SG7: 3,89 → 3,54 °/frame. Hiện trước/sau làm mượt |
| Lệch round-trip xuất BVH | Parse lại BVH vừa xuất (`parseBVH` / `parseBVHRaw`) → FK → so quaternion với clip gốc | Mục tiêu 0,00° như test deform-export 20/0; lệch >1° thì báo lỗi xuất, không cho tải |
| Cổng người thật | `realPersonGate` (§4.2 bước 2) | Nhắc lại verdict ở bảng kiểm |

**Bước 6 — Sửa biến dạng (nút riêng từng loại + nút "Sửa hết" chạy theo thứ tự).**
Thứ tự sửa (quan trọng — làm mượt trước, khóa chân sau, vì khóa chân dựa trên
vị trí đã mượt):
1. **Làm mượt (quaternion, mặc định):** `savgolSmoothQuats`
   (`videomocap-mixer.js:377`) hoặc `smoothJoints` + `unwrapClip`
   (`mocap-ai-fixer.js:586,470`) — làm mượt trên quaternion đã unwrap, không
   dùng SG7 trên Euler (tránh bug gãy yaw §2.4). Tùy chọn SG7-Euler cũ giữ
   lại có nhãn cảnh báo "có thể lệch ở đoạn xoay nhanh (yaw gãy)".
2. **Sửa frame cờ đơn lẻ:** `fixFlaggedFrames` (`videomocap-studio.js:249` /
   `videomocap-batch-core.js:262`) — chỉ nội suy cờ đơn lẻ; cờ kéo dài nhiều
   frame là chuyển động thật, không sửa (studio đã chứng minh: video thật
   "Đã sửa 0 frame" là đúng thiết kế).
3. **Khóa chân (foot lock):** `rmApplyFootLock` (`realmotion-footlock.js:94`)
   + đo lại bằng `rmFootSlide` trước/sau. Ghi rõ: khóa chân làm giảm trượt
   nhưng có thể làm cứng cổ chân — hiện số trước/sau để user quyết giữ hay
   hoàn lại (nút Hoàn lại từng bước).
4. **Gỡ xuyên (tay xuyên thân / chân xuyên đất):** tái dùng luật của vòng Fix
   Rounds **chỉ ở mức gọi hàm đã có** (không viết lại trong vòng này; nếu
   Fix Rounds chưa có hàm gọi được thì bước này chỉ hiện cảnh báo "chưa có
   sửa tự động — xem cờ khớp" và là follow-up). Không bịa nút sửa không có
   thật.
5. **Cắt đoạn:** `rmStripTimer` (`realmotion-striptimer.js:9`) — cắt đầu/cuối
   theo giây hoặc frame (user yêu cầu tùy chọn cắt đoạn); cắt xong tính lại
   fps/duration/frame count + kiểm lại nhanh.
6. Sau mỗi bước sửa: **kiểm lại** (bước 5 rút gọn: cờ + foot slide + mean
   step) + nút **Hoàn lại** từng bước. Vòng sửa gây hồi quy (cờ tăng, step
   tăng) thì báo rõ + đề nghị hoàn lại (nguyên tắc của Fix Rounds).

**Bước 7 — Retarget lên nhân vật (2 đích, chọn 1 hoặc cả 2).**
- **Đích A — nhân vật khung CMU (31 khớp):** xem trước + xuất trên skeleton
  CMU-31 thuần (dựng từ `solveClip.joints` + `exportSolvedGLB`) — không cần
  file nhân vật. Dùng cho kiểm tra motion thô trước khi gắn nhân vật thật.
- **Đích B — nhân vật khung Mixamo / Tripo 65 khớp (mặc định khi user đã mở
  file Tripo):**
  - Nhận nhân vật đích bằng 1 trong 3 cách: (a) file GLB đã mở trong phiên
    (Tripo `tripo_rigged_5clips_2_187v.glb` — 65 khớp `mixamorig:*`, 5 clip);
    (b) **upload file Mixamo `.fbx`** (user yêu cầu — nút "Chọn file Mixamo
    .fbx làm đích", đọc tên xương thật bằng FBXLoader rồi `buildBoneMap` +
    preset; nếu không kịp trong vòng này thì là **follow-up có tên trong
    §4.8**, không âm thầm bỏ); (c) upload file GLB rig Mixamo.
  - Map: preset `cmu31-mixamo41` mở rộng lên 65 (§3.2): 28/31 khớp CMU map
    được; LHipJoint / RHipJoint / Neck1 không map; 24 khớp ngón
    Middle/Pinky/Ring giữ xoay nghỉ; LeftToe_End / RightToe_End /
    HeadTop_End giữ xoay nghỉ. Hiện bảng map đầy đủ (khớp nào map, khớp
    nào không + lý do) + `coveragePct` + `missingAnimated` (như
    `fbx-retarget-app.js:1016-1025`).
  - **ĐIỀU KIỆN TIÊN QUYẾT:** sửa lỗi gập nhân vật do thiếu rest quat
    (§1.3 điểm 2) trước khi bật đích B — nếu vòng sửa retarget chưa xong,
    đích B hiện trạng thái "xem trước tạm khóa — đang chờ sửa retarget"
    + vẫn cho tải BVH Mixamo (BVH không bị lỗi này — lỗi chỉ ở phát trên
    rig three.js). Không cho xem trước sai rồi để user tưởng motion hỏng.
- **Đích C (tùy chọn, nếu kịp):** rig UniRig 34 xương (preset đã có trong
  `MOCAP_PRESETS`) — chỉ ghi trong thiết kế, không bắt buộc vòng này.

**Bước 8 — Xem trước animation trên nhân vật.**
- 2 viewport: (a) skeleton CMU-31 (xương + khớp, phát clip đã solve);
  (b) nhân vật đích (Tripo / Mixamo upload) phát clip đã retarget.
- Điều khiển: Phát/Tạm dừng, Prev/Next frame, thanh frame, **tốc độ phát**
  (0,25×/0,5×/1×/2×) + **vòng lặp** (bật/tắt) — 2 nút này **không có** trên
  studio hiện tại (đã kiểm — ALLPAGES §4b ghi rõ), trang mới phải có vì
  user cần xem kỹ đoạn lỗi.
- Overlay: hiển thị cờ khớp ngay trên frame đang phát (khớp vi phạm tô đỏ),
  đường quỹ đạo cổ tay/bàn chân (travel), vị trí bàn chân chạm đất
  (foot lock on/off để so sánh).

**Bước 9 — Tải xuống (NHÃN RÕ — chống nhầm CMU/Mixamo, user nhấn mạnh).**
Mỗi nút tải ghi rõ khung + fps + đơn vị trong **nhãn nút** (không chỉ trong
tên file):

| Nút (nhãn đầy đủ) | Nội dung | Làm bằng gì |
|---|---|---|
| ⬇ **Tải BVH — chuẩn CMU (31 khớp)** | BVH 31 khớp, kênh ZYX, fps đích, đơn vị đã chọn | `solveClip` → `solvedToBVH` → hàm xuất CMU mới (§4.2 bước 4) |
| ⬇ **Tải BVH — khung Mixamo (65 khớp)** | BVH 65 khớp `mixamorig:*`, cùng motion, khớp không map giữ nghỉ | `buildBVH` với joints Mixamo-65 + rotations đã map (§3.4) |
| ⬇ **Tải GLB — nhân vật + clip** | GLB (nhân vật đích + clip retarget; skeleton-only nếu đích A) | `exportSolvedGLB` / GLTFExporter (đã có). Lưu ý timeout khi máy tải cao (§2.4) — chạy async + thử lại |
| ⬇ **Tải FBX — khung Mixamo (65 khớp)** | FBX ASCII 7.5, tên `mixamorig:*`, 65 khớp | **Phương án A (khuyến nghị):** mở rộng `~/workspace/monster-mocap/fbx_writer.py` sang Mixamo-65 (§3.3) — chạy Python offline, trang mới gọi qua… (đội 2 quyết cơ chế: tải BVH Mixamo + chạy script, hoặc nút "Tải script + hướng dẫn"). **Phương án B:** GLB → Blender → Export FBX (ghi rõ trong UI). **Không hiện nút này như "bấm là có" nếu phương án A chưa xong** — hiện trạng thái "đang làm" + cho tải BVH Mixamo thay thế |
| ⬇ **Tải report.json / manifest.json** | Đầy đủ: file nguồn, fps trích/đích, model, gate verdict + 6 tín hiệu, audit trước/sau sửa, map CMU→Mixamo (khớp nào không map), đơn vị, resample (nếu có), frame nội suy, cảnh báo | `buildJobReport` (`videomocap-batch-core.js:433`) / `buildReportJson` (`mocap-ai-fixer.js:816`) |

- Tên file tải: `<tên-clip>_cmu31_24fps_m.bvh`,
  `<tên-clip>_mixamo65_24fps_m.bvh`, `<tên-clip>_mixamo65.fbx`,
  `<tên-clip>_retarget-tripo.glb`, `<tên-clip>_report.json` — **không**
  dùng tên chung `clip.bvh`.
- Nút tải **không mở** khi: chưa có clip (`frames < 2`), gate `not-real`,
  hoặc round-trip kiểm lệch >1° (§4.2 bước 5). Lý do chặn hiện ngay dưới
  nút (không chỉ disable im lặng).

### 4.3. Bố cục UI trang mới (đề xuất — đội 2 chốt chi tiết)

```
Header: "Video Mocap → BVH chuẩn CMU (+ Mixamo)" + link về Studio / Video-to-BVH
[Bước 1] Chọn video (kéo-thả + nút) | tên clip [____] | fps trích [24▾] |
         model [auto▾] | làm mượt [one-euro▾] | fps đích [gốc▾/120] |
         đơn vị [mét▾/cm] | [▶ Trích video → BVH chuẩn CMU] (nút Auto)
         Thanh tiến độ: % + bước + ETA + [Hủy]
[Bước 2] Cổng người thật: verdict + 6 tín hiệu (bảng nhỏ) + lý do
[Bước 3] Video + overlay skeleton | frame trích được x/y | presence TB
[Bước 4] BVH CMU: 31 khớp ✓ | kênh ZYX | fps đích | đơn vị | (đường 7-key
         dự phòng — chỉ hiện khi dùng)
[Bước 5] Bảng kiểm: cờ khớp (frame/khớp/giá trị) | foot slide L/R (mm) |
         travel cổ tay/bàn chân (m) | mean step (°/frame) | spike |
         round-trip lệch (°) | nút [Kiểm lại]
[Bước 6] Sửa: [Làm mượt (quaternion)] [Sửa frame cờ] [Khóa chân] [Cắt đoạn:
         từ ___s đến ___s] [Sửa hết] | từng bước có [Hoàn lại] | bảng
         trước/sau (cờ, foot slide, mean step)
[Bước 7] Retarget: đích (•) CMU-31 ( ) Mixamo-65 / Tripo ( ) Mixamo .fbx
         upload [Chọn file…] | bảng map (28 map ✓ / 3 không map / 24 ngón
         giữ nghỉ) | coverage % | [Retarget]
[Bước 8] Xem trước: viewport skeleton CMU-31 | viewport nhân vật đích |
         [▶/⏸] [◀ frame] [frame ▶] thanh frame | tốc độ [1×▾] | vòng lặp [✓]
[Bước 9] Tải xuống: 5 nút có nhãn CMU/Mixamo rõ ràng (bảng §4.2 bước 9) +
         trạng thái chặn (nếu có) + tên file sẽ tải
Footer: giới hạn thật (§5) + link docs/VIDEO-MOCAP-ALLPAGES.md
```

### 4.4. Quyết định cần chốt trước khi code (đội 2 + điều phối viên)

1. **Thứ tự kênh BVH CMU: ZYX (đề xuất) hay giữ ZXY?** Đội 1 đề xuất ZYX
   (giống file CMU thật). Nếu giữ ZXY thì đổi tên nút thành "BVH (31 khớp,
   kênh ZXY)" — không gọi là "chuẩn CMU".
2. **fps đích mặc định:** fps gốc (24) hay 120? Đội 1 đề xuất mặc định fps
   gốc (trung thực), 120 là tùy chọn có ghi "nội suy".
3. **FBX Mixamo:** phương án A (mở rộng `fbx_writer.py`) hay B (GLB→Blender)?
   Đội 1 đề xuất A; cần xác nhận ai sở hữu `monster-mocap/` + cơ chế chạy
   script (trang web tĩnh không chạy Python — cần nói rõ: user tải BVH
   Mixamo + chạy script local, hoặc đội 2 làm nút tải kèm script).
4. **Thứ tự kênh BVH Mixamo:** cùng ZYX với BVH CMU (đề xuất) để nhất quán.
5. **Đích B (xem trước Tripo) có chờ sửa lỗi gập retarget không?** Đội 1
   đề xuất: **có** — khóa xem trước đích B tới khi sửa xong; vẫn cho tải
   BVH Mixamo (không bị lỗi này).
6. **Vị trí script V9** (§3.6) — có cần đối chiếu thêm không, hay dùng
   `MOCAP_PRESETS` là đủ?
7. **Upload Mixamo .fbx làm đích có kịp vòng này không?** Nếu không kịp →
   follow-up có tên (§4.8), vẫn giao trang mới với đích (a) GLB mở sẵn +
   (c) GLB upload.

### 4.5. Tái dùng — danh sách hàm (không viết lại)

Trích: `extractFromVideoFile` (`mediapipe-capture.js:273`),
`mediapipeToCharacterSpace`, `landmarksToClip` (dự phòng),
`computeRealPersonStats`/`assessRealPerson` (`videomocap-utils.js:182,226`).
Solve: `solveClip`, `solvedToBVH`, `exportSolvedGLB`, `drawPoseSkeleton`,
`auditAngles`, `savgolSmooth` (`video-to-bvh-solve.js`). Xuất:
`buildBVH` (`bvh-export.js:88`) + hàm xuất CMU mới (kênh ZYX). Kiểm:
`auditClip`, `parseBVHRaw`, `unwrapClip`, `savgolSmooth1D`, `autoFixClip`,
`toBVHFrames`, `buildReportJson` (`mocap-ai-fixer.js`); `auditClip`,
`fixClipFlags`, `clipToBVHFrames`, `resampleClip`, `savgolSmoothQuats`,
`bvhToClip` (`videomocap-mixer.js`); `buildClipReport`, `auditFrames`,
`savgol7` (chỉ làm tùy chọn có cảnh báo), `fixFlaggedFrames`,
`buildCMU31Joints`, `sevenKeyClipToBVHFrames` (`videomocap-studio.js`).
Sửa/cắt/khóa chân: `rmFootSlide`, `rmApplyFootLock` (`realmotion-footlock.js`),
`rmStripTimer` (`realmotion-striptimer.js`), `rmSmoothClip`, `rmBlendClips`
(`realmotion-viewport.js`). Retarget/map: `MOCAP_PRESETS`,
`applyMocapPreset`, `buildBoneMap`, `retargetClipData`
(`fbx-retarget-app.js`); `normalizeBoneName`, `fuzzyBoneToRole`,
`bvhBoneToRole`, `parseBVH` (`mocap-bvh.js`, `mapping.js`). FBX (Python):
`~/workspace/monster-mocap/fbx_writer.py` (mở rộng sang Mixamo-65).
Tiến độ/Hủy: `js/autogen-progress.js` (như studio).

### 4.6. Kiểm thử trang mới (đội kiểm thử — gợi ý, không phải việc đội 1)

- **Node:** test mới `test/test-video-mocap-cmu.js` (+ `.json`): map
  CMU→Mixamo65 (28 map / 3 null / 24 ngón nghỉ), xuất BVH CMU kênh ZYX
  (đọc lại bằng parser độc lập: hợp thành ZYX cho đúng xoay, 0,00°),
  resample 24→120 (đủ 5× frame, Frame Time 0,008333), đơn vị cm (×100),
  gate chặn `not-real` (fixture c226), round-trip BVH Mixamo.
- **Trình duyệt thật:** video múa quyền 10 s của user (240 frame, 24 fps):
  trích đủ 240 frame, BVH parse lại được, retarget lên Tripo + chạy bộ
  test (vòng mocap Tripo 465d2051 đang chạy song song — phối hợp, không
  chạy trùng file đích; trang mới chỉ đọc file Tripo, không ghi đè).
- **Hồi quy:** chạy lại suite videomocap hiện có (605/0, ALLPAGES §8) —
  trang mới không sửa file cũ nên không được làm vỡ suite cũ; riêng hàm
  xuất CMU mới phải có test riêng (không đụng `buildBVH` cũ).
- **Kiểm tay:** ảnh overlay skeleton + ảnh nhân vật Tripo sau retarget
  (tự xem bằng mắt trước khi báo xong — quy ước rig/animation của user).

### 4.7. Việc KHÔNG làm trong vòng này (ghi rõ để không ai đòi sau)

- Không sửa `buildBVH` cũ (giữ ZXY cho caller cũ), không sửa
  `fbx-mocap-studio-app.js` (bug #3 là của nhóm FBX), không sửa
  `RigPython.html` (Fix Rounds), không động `tripo-mocap-work/`.
- Không viết FBX writer trong trình duyệt (không có — §3.3).
- Không mocap ngón tay thật (MediaPipe Pose không có khớp ngón — §2.1 #11).
- Không sửa lỗi gập retarget trong vòng này (là vòng riêng; trang mới chỉ
  né nó theo §4.2 bước 7).
- Không hỗ trợ video AI/vẽ (cổng chặn — §5).

### 4.8. Follow-up có tên (nếu không kịp trong vòng này)

1. **Upload Mixamo `.fbx` làm đích** (user yêu cầu rõ) — nếu vòng này chỉ
   kịp đích GLB mở sẵn + GLB upload thì mở follow-up riêng, không coi là
   xong.
2. **Sửa lỗi gập retarget (rest quat)** — mở khóa xem trước đích B.
3. **Unwrap yaw cho SG7 / thống nhất audit trình duyệt vs Python** (§2.4).
4. **Đích UniRig 34 xương** (preset đã có).
5. **Video dài >10 s** — đo rồi mới mở giới hạn (§5).

---

## §5. Giới hạn nói thật

- **Video dài tối đa: chỉ mới kiểm 10 s.** Đã kiểm thật: video 10 s / 240
  frame (múa quyền ba13, múa gậy 4e8b) và 6 s / 144 frame (đi bộ, đấm đất,
  đứng yên, quái vật đi bộ) — trích đủ 100% frame, presence 0,996–0,999
  (full model). **Chưa thử video dài hơn 10 s — không có số liệu, không
  khẳng định.** Video dài hơn có thể chậm theo cấp số nhân trên GPU yếu
  (SwiftShader ~1 frame/7 s) + tốn RAM (landmark 33×4 số/frame + solve).
  Trang mới: cho thử video dài nhưng hiện cảnh báo "chưa kiểm video >10 s"
  + cho cắt đoạn trước khi trích để giảm tải.
- **Video AI/vẽ không trích được (tin cậy).** MediaPipe vẫn trả landmark
  trên video vẽ mà không báo NO_POSE ("ảo giác im lặng") — cổng người-thật
  chặn c226 (`not-real`, 4 fail) nhưng 0d62 lọt thành `real` trên trình duyệt
  (xem §1.4). Video chibi vẽ: tay chân biến dạng (khuỷu tới 169°, bước góc
  TB 5,84°/frame so với 1,7–2,7° video thật). File `StaffCut.bvh/.fbx`
  sinh từ chibi vẽ là **BIẾN DẠNG — cấm dùng/giao**.
- **Video mờ / khuất người / quay nghiêng thì nhiễu.** Quay nghiêng làm
  hông nghiêng theo (góc nhìn camera, không phải lỗi rig — đã sửa 1 phần
  bằng aim+pole, a707 hông [21,1/70,4/−14,5]° → [9,9/70,4/−0,8]°);
  người quay lưng / che khuất thì depth MediaPipe đoán sai, tai/chân phía
  xa bị che làm basis lệch. Người phải quay mặt vào camera (§1.4).
- **Điện thoại yếu thì chậm.** Đo thật: SwiftShader ~1 frame/7 s ở 15 fps;
  video 10 s ở 24 fps "có thể mất hàng chục phút" trên GPU phần mềm;
  trích thật @5fps lite 11 frame mất 183–221 s. Khuyến nghị: fps 10 +
  model lite trên máy yếu; lần đầu tải model cần mạng (~5,5–9 MB).
- **Cờ cổ tay khi đấm nhanh không đáng tin** (One Euro tạo cờ giả 115–170°;
  5a42: 3 cờ cổ tay L — không kết luận khớp hỏng).
- **Không có mocap ngón tay thật; twist cẳng tay/cẳng chân không bắt được
  bằng hướng chi** (7-key); ngón tay BVH gần như tĩnh.
- **Xuất GLB có thể timeout khi máy quá tải** (300 s, §2.4); xuất
  BVH-nhân-vật từng timeout 90 s. Trang mới chạy async + thử lại.
- **FBX Mixamo không có trong trình duyệt** — xem §3.3/§4.2 bước 9 (phương
  án A/B). Đừng hứa "bấm nút là tải FBX" khi phương án A chưa xong.
- **Retarget lên nhân vật đang gập (lỗi rest quat)** — xem trước đích B
  khóa tới khi sửa xong (§1.3 điểm 2); BVH tải về không bị lỗi này.

---

## §6. Triển khai — đội 2 (2026-12-03, KHÔNG đẩy GitHub)

### 6.1. File mới / đổi

| File | Loại | Nội dung |
|---|---|---|
| `tools/video-mocap-cmu.html` (mới) | Trang | 9 bước (§4.2) + 5 nút tải nhãn rõ CMU/Mixamo + tùy chọn (fps trích, model, fps đích, đơn vị, tên clip, cắt đoạn) + thanh loading %/ETA/Hủy + xem trước skeleton CMU-31 (phát/tạm dừng, prev/next, thanh frame, tốc độ, vòng lặp) + ô upload file đích Mixamo .fbx/GLB |
| `js/video-mocap-cmu.js` (mới) | Module thuần | Map CMU→Mixamo65, `buildBVHOrdered` (kênh ZYX/ZXY), `solvedToBVHCMU`, `resampleSolved`, `smoothSolvedQuats` (quaternion SG7), `fixIsolatedSpikes`, `trimSolved`, FK (`fkJointPositions`, `auditFromFK`), `measureFootSlide`, `measureLimbTravel`, `roundTripCheck`, `cmuFileNames`, `buildManifest` |
| `js/video-mocap-cmu-page.js` (mới) | Glue trình duyệt | Trích → cổng → solve (7-key dự phòng) → kiểm → sửa → retarget → xem trước → tải; FBX Mixamo qua Pyodide; xem trước đích B khóa |
| `test/test-video-mocap-cmu.js` + `.json` (mới) | Test Node | 57/57 PASS |
| `test/test-fbx-writer-mixamo.py` + `.json` (mới) | Test Python | 27/27 PASS (CMU + Mixamo-65, parse lại FBX ASCII) |
| `py/fbx_writer.py` (mới) | Python (vendored) | Bản sao **byte-identical** (md5 `876f7508…`) của `~/workspace/monster-mocap/fbx_writer.py` sau mở rộng — trang fetch cùng origin cho Pyodide |
| `~/workspace/monster-mocap/fbx_writer.py` (đổi, ngoài repo) | Python | Thêm `skeleton="mixamo65"` + `MIXAMO65_*` + `cmu_to_mixamo65()`; mặc định `cmu31` nên lệnh gọi cũ trong `solve_clip.py` không đổi |
| `tools/video-to-bvh.html`, `tools/video-mocap-studio.html` (đổi, 1 dòng mỗi file) | Link | Link sang trang mới ở header |
| `docs/VIDEO-MOCAP-CMU.md` (đổi) | Docs | §6 này. PHAN-TICH.md không có trong repo Demo-Game3D nên không đồng bộ thêm. |

### 6.2. 7 quyết định — kết quả

1. **Kênh BVH CMU: ZYX** — làm xong. `buildBVHOrdered` ghi `Zrotation Yrotation Xrotation`, giá trị qua `quatToEulerOrdered(q, ['z','y','x'])`. `buildBVH` cũ giữ nguyên ZXY cho caller cũ. Bằng chứng: test round-trip parse lại bằng `parseBVHRaw` + hợp thành theo đúng CHANNELS của file → **lệch tối đa 0,00°** (median 0,00°) trên clip tổng hợp 48 frame.
2. **fps đích mặc định = fps gốc** — làm xong. Tùy chọn 120 fps = `resampleSolved` (slerp quaternion + tuyến tính root), ghi rõ "nội suy" trong manifest + stats; Frame Time 0,008333 đã kiểm.
3. **FBX Mixamo: phương án A** — **làm xong + kiểm thật qua Pyodide**. `fbx_writer.py` mở rộng sang Mixamo-65 (65 model `mixamorig:*`, 198 curve). Trang chạy script qua Pyodide 0.26.4 + numpy trong trình duyệt (cùng mẫu RigPython.html). **Đã kiểm thật bằng Node + Pyodide CDN**: nạp 7,5 s + numpy 6 s, chạy `cmu_to_mixamo65` + `write_fbx(skeleton='mixamo65')` → 65 model, toàn `mixamorig:*`, 198 curve, 381.920 B. Nút tải FBX báo trạng thái thật (đang tải Pyodide / xong / lỗi + hướng dẫn chạy script offline); có nút tải riêng script `.py`. Chưa kiểm trên trình duyệt thật / điện thoại thật (subagent không có browser) — cần vòng kiểm trình duyệt.
4. **Kênh BVH Mixamo: ZXY (có bằng chứng thật)** — làm xong. Tìm thấy file BVH Mixamo thật trong workspace (`Primary_Melee_A_Slow-mixamo.bvh`, `nhanvat2_1_mixamo_202228-28230600_mixamo.com.bvh`): mọi khớp đều khai `Zrotation Xrotation Yrotation`. BVH Mixamo của trang tái dùng `buildBVH` nguyên vẹn (không cần emitter mới); round-trip 0,00°.
5. **Xem trước đích Tripo: KHÓA** — làm xong. Trang chỉ xem trước skeleton CMU-31 thuần; panel đích B hiện khóa + lý do (lỗi rest quat, ALLPAGES §4b). Vẫn cho tải BVH bình thường.
6. **Script V9** — đã đọc `retarget_cmu_to_unirig_v9.py`/`build_glb_v9.py` để đối chiếu (V9 là CMU→UniRig, không phải CMU→Mixamo — đúng như điều phối viên nói). Nền map của trang là `MOCAP_PRESETS cmu31-mixamo41`; test mới assert map của module **khớp từng cặp** với preset (28 cặp map + 3 null giống hệt).
7. **Upload Mixamo `.fbx` làm nhân vật đích: LÀM XONG** — trang nhận `.fbx` (FBXLoader) hoặc `.glb` (GLTFLoader), đọc tên xương thật, chuẩn hóa như `normalizeBoneName`, đối chiếu 28 cặp map → hiện coverage % + danh sách thiếu. Chưa kịp: dùng file đích đó để retarget phát trên nhân vật (vẫn khóa theo quyết định 5) — BVH Mixamo tải về dùng khung Mixamo-65 chuẩn, không phụ thuộc file đích.

### 6.3. Bằng chứng kiểm (đã chạy 2026-12-03)

- Node `test/test-video-mocap-cmu.js`: **57/57 PASS** — map 28/3/37, BVH CMU ZYX 31 khớp/96 kênh round-trip 0,00°, BVH Mixamo ZXY 65 khớp/198 kênh round-trip 0,00°, `buildBVHOrdered(zxy)` ≡ `buildBVH` từng dòng motion, đơn vị cm ×100, resample 24→120 (Frame Time 0,008333), smooth quaternion không tăng bước góc, sửa spike, cắt đoạn, FK audit, foot-slide/travel, tên file, manifest, gate chặn `not-real`.
- Python `test/test-fbx-writer-mixamo.py`: **27/27 PASS** — CMU 32 model/96 curve, Mixamo 66 model/198 curve, mọi model `mixamorig:*`, khớp map mang đúng xoay đầu vào (LeftForeArm 0→60°), 37 khớp nghỉ toàn 0, Hips T-X 0→50 cm, KeyTime step đúng, vendored copy byte-identical với monster-mocap.
  **fix2 (§7): test mở rộng thành 50/50** — 27 check cũ chạy trên `format="ascii"` + 23 check binary mới (magic, parse lại, đủ khớp/curve, giá trị curve == input). Bản vendored từ fix2 **KHÔNG còn byte-identical với monster-mocap** (thêm writer binary có chủ ý); check cũ đổi thành check ghi rõ sự khác biệt, coordinator quyết có sync ngược hay không.
- Pyodide (Node, CDN thật): **OK** — xem §6.2 quyết định 3.
- Hồi quy (không sửa file cũ nào, chỉ thêm file mới): `test-video-to-bvh.js` 41/41, `test-videomocap-mixer.js` 44/0, `test-mocap-ai-fixer.js` 28/0, `test-videomocap-realperson-gate.js` 23/0, `test-videomocap-studio.js` 48/0, `test-fbx-retarget.js` 137/0, `test-videomocap-deform-export.js` 20/0.
- Cây import của trang: 15 file / 25 cạnh, không thiếu file/export (kiểm tĩnh).
- 2 bug bắt được khi test (đã sửa, có test khóa): (a) `buildMixamo65Joints` trộn namespace CMU/Mixamo khi đo đoạn ngón (tên `LeftHandIndex1` vừa là khớp CMU vừa là khớp Mixamo) — tách reader CMU (`C`) khỏi reader đã map (`P`); (b) kỳ vọng test resample 240 frame sai (đúng là 236 với duration 47/24 s).

### 6.4. Chưa làm được / follow-up có tên

1. **Khóa chân IK (foot lock) cho clip solve 31 khớp: CHƯA LÀM.** `rmApplyFootLock`/`rmFootSlide` chỉ làm việc trên clip procedural (track chân sine + mô hình FK 2 đốt), không áp được cho clip đã solve. Trang đo trượt chân thật bằng FK (bước 5) và ghi rõ giới hạn; khóa chân IK là follow-up riêng.
2. **Gỡ xuyên tay/thân tự động: CHƯA LÀM** — chưa có hàm gọi được; trang chỉ hiện cờ khớp. Thuộc vòng Fix Rounds.
3. **Sửa lỗi gập retarget (rest quat): CHƯA LÀM** — vòng riêng; trang né bằng cách khóa xem trước đích B (quyết định 5).
4. **Kiểm trình duyệt thật: CHƯA LÀM** — subagent không có browser. Cần: video múa quyền 10 s của user (trích đủ 240 frame, BVH parse lại được), nút FBX Pyodide trên trình duyệt thật/điện thoại, xem trước skeleton CMU-31 bằng mắt.
5. **Đích UniRig 34 xương: CHƯA LÀM** — preset đã có, chưa nối vào trang.
6. **Video > 10 s: CHƯA KIỂM** — trang cho thử + cảnh báo, chưa có số liệu.
7. **Đồng bộ `py/fbx_writer.py` với `monster-mocap/fbx_writer.py`**: 2 file phải giữ byte-identical (test Python kiểm md5 mỗi lần chạy); sửa 1 bên thì copy sang bên kia.
  **fix2 (§7): KHÔNG còn identical** — bản vendored thêm writer binary; test mới kiểm sự khác biệt là có chủ ý. Coordinator quyết: sync binary writer sang monster-mocap, hay giữ 2 bản khác nhau (ghi rõ lý do).

---

## Phụ lục — Số liệu gốc đã dùng trong doc này (để đội 2 đối chiếu)

- Video user: 10,026667 s, 1280×720, h264, 24 fps (ffprobe 2026-12-03).
- Tripo đích: 67 nodes, 65 skin joints `mixamorig:*`, 5 clip
  (Attack/Idle/Run/Run_FBX/Walk), 1.848.908 B (đọc JSON chunk GLB).
- CMU `001/01_01.bvh`: 2.752 frame, Frame Time `.0083333`, 96 kênh/frame,
  31 khớp, 7 End Site, leg chain 19,42 đơn vị, root Y frame đầu 17,87.
- ALLPAGES: ba13 240/240, presence 0,997, cờ Python 16 / trình duyệt 11;
  a707 144/144, 0 cờ; 5a42 144/144, 3 cờ; 6d61 144/144, 0 cờ; 4e8b 240/240,
  8 cờ (Python) / 4 (trình duyệt); c226 `not-real`; 0d62 `real` (trình duyệt)
  / `suspect` (Python); GLB xuất ~3,0 MB/video; test Node videomocap 605/0.
- Test suite liên quan (đã có, chạy lại khi xây): realperson-gate 23/0,
  deform-export 20/0, deform-aifixer 34/0, mocap-ai-fixer 28/0,
  videomocap-mixer 44/0, fbx-to-bvh 61/0, videomocap-studio 48/0,
  video-to-bvh 41/0, videomocap-batch 43/0, live-camera-mocap 43/0.

---

## §6.5. Vòng sửa ĐỘI 3 (2026-12-03, KHÔNG đẩy GitHub) — 4 lỗi nhỏ + UniRig + kiểm tùy chọn + video >30 s

Work dir: `~/workspace/.shot-mocapcmu-fix2/team3/` (bản sao; repo gốc không sửa).
File đổi (bản sao): `tools/video-mocap-cmu.html`, `tools/fbx-mocap-studio.html`
(1 dòng link), `js/video-mocap-cmu.js` (+ UniRig), `js/video-mocap-cmu-page.js`
(ngưỡng 10,5 s, nút tải khóa, UniRig, unit cho Mixamo BVH), `js/bvh-export.js`
(unit cm opt-in), `py/fbx_writer.py` (+ `skeleton="unirig34"`),
`test/test-video-mocap-cmu.js` (57 → 78), `test/test-fbx-writer-unirig.py` (mới).

1. **Nút tải khóa vẫn xanh → sửa xong.** `.btn:disabled` giờ xám đặc
   (`#2a333d`, chữ `#8a97a3`, không còn nền xanh) + dòng lý do `.dl-reason`
   luôn hiện dưới nút (chưa có clip / not-real / round-trip lệch / đủ điều kiện)
   + `title` trên từng nút khóa. Kiểm trình duyệt thật: nút khóa
   `backgroundColor rgb(42, 51, 61)`, xem `team3/logs/ui-check.json`.
2. **Cảnh báo "video dài hơn 10 s" bật với video 10,03 s → sửa xong.**
   Ngưỡng mới `LONG_VIDEO_WARN_SEC = 10.5` (video dài nhất đã kiểm thật là
   10,03 s; 10,5 = 10,03 + ~0,5 s dung sai làm tròn). Video 10,03 s không còn
   cảnh báo; video 36,12 s vẫn cảnh báo "dài hơn 10.5 s". Kiểm trình duyệt thật.
3. **Skeleton xem trước nhỏ (960×360) → sửa xong.** Canvas 1280×720, hiển thị
   cao 480px desktop / 320px mobile (rộng 100%, không tràn ngang — mobile 390px:
   canvas 340×320, `scrollWidth == innerWidth == 390`). Đo thật bằng
   `getBoundingClientRect` (desktop 1030×480 sau resize theo khung).
4. **`tools/fbx-mocap-studio.html` thiếu link → thêm xong** (1 dòng trong
   `#what-box`, cùng câu chữ như 2 trang kia). Kiểm trình duyệt thật: link có,
   bấm sang được `video-mocap-cmu.html`.
5. **Đích UniRig 34 xương → NỐI XONG.** Map CMU→UniRig34 28 cặp + 3 null
   (khớp từng cặp với preset `cmu31-unirig34`); parent chain đo thật từ GLB v9
   (35 model / 105 curve FBX); BVH UniRig 34 xương, kênh ZYX, 105 kênh/frame,
   round-trip 0,00°; FBX UniRig qua Pyodide (`skeleton="unirig34"`, root T trên
   `bone_0`); nút tải BVH/FBX UniRig + checkbox "Đổi bên trái/phải (A ↔ B)".
   Trái/phải A/B CHƯA khẳng định (GLB không ghi hướng mặt) — ghi rõ trong trang
   + manifest. Test: JS 17 check mới, Python 23 check mới.
6. **Tùy chọn chưa kiểm → kiểm xong, bắt được 2 lỗi thật (đã sửa).**
   (a) Đơn vị cm: BVH Mixamo luôn ghi mét dù chọn cm (buildBVH không nhận unit)
   → round-trip kiểm với unitScale 100 lệch ~0,94 m → khóa hết nút tải.
   Sửa: `buildBVH` nhận thêm `opts.unit` (mặc định mét, caller cũ không đổi),
   trang truyền unit cho Mixamo. (b) End Site luôn `0,05` dù xuất cm → sửa
   thành `0,05 × unitScale` ở cả `buildBVH` và `buildBVHOrdered`.
   Kiểm Node 16/16 (`team3/check-options.mjs`): fps 120 (48→236 frame, Frame Time
   0,008333, round-trip 0°), cm (root/OFFSET/End Site ×100), cắt đoạn (25 frame,
   rebase 0), làm mượt SG7 (bước góc không tăng), sửa spike (1 spike → trung điểm
   2 frame kề). Kiểm trình duyệt thật trên video 10 s (5 fps lite, đích 120,
   cm, cắt 1–6 s): trích **51/51 frame** (551 s, chậm do VM chạy song song
   browser run của parent), solve **601 frame @120 fps, dài 5,00 s**, Frame Time
   0,008333, round-trip **CMU 0° · Mixamo 0° · UniRig 0°** (lỗi cm đã hết trên
   trình duyệt thật); 5 nút sửa đều chạy (mượt 0,24→0,23°/frame; spike 0 →
   toast đúng; cắt 601→481 frame; sửa hết; hoàn lại). Xem
   `team3/logs/options.log` + `team3/logs/options-summary.md` (script kiểm
   crash do thiếu guard ở nút tải khóa nên `options.json` không được ghi —
   lỗi của script kiểm, không phải của trang). Run này cổng **not-real**
   (tỉ lệ cờ 0,519 > 0,35 do cờ cổ tay kéo dài ở 5 fps) → nút tải khóa đúng
   (xám + lý do) — hiệu chỉnh cổng là mục của đội khác, đội 3 không sửa ngưỡng.
   Run-downloads riêng (24 fps, model auto, mặc định): **241/241 frame, 0 cờ,
   cổng real** (presence 0,930, 0 fail), nút tải MỞ (xanh `#1f6feb`), tải đủ
   7 file: BVH CMU 183.906 B · Mixamo 362.366 B · UniRig 197.878 B · report
   27.758 B · GLB 174.420 B · FBX Mixamo 2.973.363 B (65 model / 198 curve) ·
   FBX UniRig 1.585.794 B (34 model / 105 curve) — parse lại đều đúng số khớp /
   kênh / frame. Xem `team3/logs/downloads.json` + `downloads/dl-*`.
7. **Video >30 s → có mẫu + chạy thử xong.** Nối ffmpeg (re-encode): múa quyền 10,03 +
   múa gậy 10,03 + video 6 s 6,04 + múa quyền 10,03 = **36,12 s, 5,4 MB**
   (`team3/long-video-36s.mp4`). Chạy Auto 5 fps lite trên bản sao (525 s từ
   lúc bấm Auto): trích **181/181 frame, mất 0**, solve 181 frame · **3 cờ
   kiểm** (wrist_L f19/f54/f55) · trượt chân L 251 / R 130 mm · round-trip
   CMU 0° · cao 1,487 m · presence TB 0,933. Cổng **suspect** (0 fail, 3 warn:
   presence 0,933 / đường hông 0,192 m / hipRatio 0,157) — theo thiết kế nút
   tải vẫn mở, cờ ghi vào manifest. Tải được BVH CMU 139.327 B (parse lại:
   31 khớp, 181 frame, ft 0,200000, 96 kênh/frame) + report 28.881 B.
   Xem `team3/logs/long.json` + `downloads/long-*`.
8. **Đồng bộ `py/fbx_writer.py`:** bản team3 đã thêm `unirig34` (kèm tổng quát
   hoá root `ROOT = JOINTS[0]` trong `write_fbx`); test Mixamo trên bản team3
   còn **26/27 — FAIL duy nhất là check md5 với `monster-mocap/fbx_writer.py`**
   (chưa sync, đúng quy tắc §6.4.7: sửa 1 bên thì copy sang bên kia — bước tích
   hợp của điều phối viên, 1 lệnh `cp`). 26 check hành vi đều PASS; file gốc
   trong repo vẫn md5 `876f7508…` (không đổi).

## §7. Fix2 (2026-12-03, TEAM 1) — 2 lỗi lớn sau kiểm chứng đội 3

Work dir: `~/workspace/.shot-mocapcmu-fix2/team1/` (bản sao; KHÔNG sửa file
repo trực tiếp, KHÔNG đẩy GitHub — điều phối viên tích hợp sau). File đổi
(xem `REPORT.md` trong work dir để có md5 từng file): `py/fbx_writer.py`
(+698 dòng writer binary), `js/videomocap-utils.js` (ngưỡng cổng),
`js/video-mocap-cmu-page.js` (chuỗi ngưỡng hiển thị + ghi chú FBX),
`test/test-fbx-writer-mixamo.py` (50 check), `test/test-videomocap-realperson-gate.js`
(29 check), `test/test-ba-arp-videomocap.js` (33 check).

### 7.1. Lỗi 1 — FBX ASCII bị Blender từ chối nhập → writer FBX BINARY 7.4

- **Cách sửa (phương án a — viết writer binary thật):** port `BinWriter` +
  cây node + footer từ `js/export-fbx.js` của chính repo (writer đó đã
  kiểm chứng nhập được Blender 5.1.2) sang `py/fbx_writer.py`:
  `_write_fbx_binary()` + `parse_fbx_binary()` (parser kiểm tra lại).
  `write_fbx(..., format="binary")` là **mặc định mới**; `format="ascii"`
  giữ đường cũ. Đơn vị cm + `UnitScaleFactor 1.0`, Euler XYZ độ, KeyTime
  KTime — **giữ nguyên ngữ nghĩa số** như bản ASCII (chỉ đổi container).
  Thêm so với ASCII: `NodeAttribute` Skeleton/khớp + `BindPose` (ma trận
  world T-pose suy từ rest offsets); Hips nối OO về root 0 (không còn
  Model Scene Null); `KeyAttrFlags` 24836 (linear, như Blender ghi).
- **Kiểm (đã chạy thật, không đoán):**
  - Blender 5.1.2 headless nhập được cả 2 skeleton, dữ liệu tổng hợp
    (24 frame) và dữ liệu thật (BVH verify 241 frame): CMU 31 xương /
    Mixamo 65 xương `mixamorig:*`, action `Armature|TestClip` /
    `Armature|LaHanQuyen`, frame 1–24 / 1–241, LeftForeArm quat X 0→0,5
    (= 60°), Hips X 0→0,5 m, armature scale 0,01 (cm→m đúng), Hips head
    y = 95 cm (tổng hợp) / 85,29 cm (thật, khớp BVH root Y frame đầu).
  - Đối chứng: cùng dữ liệu ghi ASCII → Blender báo đúng lỗi đã báo
    (`Error: ASCII FBX files are not supported`).
  - `validate_fbx_team1.py` (kiểu RigClaude `cmd_validate_fbx`): 16/16
    cả 2 file (magic, version 7400, đủ 11 node gốc, đủ xương/stack/take,
    96/198 curve, mỗi curve 24/241 key). Check `Số mesh` của RigClaude
    ghi N/A — file skeleton-only không có mesh theo thiết kế.
  - `js/file-validator-app.js` `detectFormat`: `fbx-binary`, confidence
    high (ASCII đối chứng → `fbx-text`).
  - three.js FBXLoader 0.160.0 parse được cả 3 file binary: 65/31 bone,
    1 animation, 66/32 track, duration 0,96 s / 10,00 s.
  - File thật nhỏ hơn ASCII: Mixamo 241 frame 1.897.676 B (ASCII
    2.973.362 B); CMU 241 frame 921.180 B.
  - Test Python `test-fbx-writer-mixamo.py`: **50/50** (27 cũ trên
    `format="ascii"` + 23 mới binary).
- **Giới hạn — chỉ ghi cái đã kiểm:** Mixamo/Unity nhận file này hay
  không **CHƯA kiểm** (chỉ kiểm Blender + parser + FBXLoader); bản
  vendored từ fix2 không còn byte-identical với
  `monster-mocap/fbx_writer.py` (thêm writer binary có chủ ý — coordinator
  quyết có sync ngược hay không); Pyodide: writer mới chỉ thêm `struct`
  (stdlib) + `zlib` lazy-import trong parser test (không dùng ở đường
  trang), `datetime`/`numpy` như cũ — chưa chạy lại nút FBX trên trình
  duyệt thật sau đổi (cần kiểm khi tích hợp).

### 7.2. Lỗi 2 — Cổng người thật dương tính giả (múa gậy 4e8b) → hạ ngưỡng hông

- **Số đo (đã đo lại độc lập, không tin mù số verify):**

  | Video / cách đo | presence | hip (m) | height (m) | ratio | hipTilt | shTilt | verdict cũ |
  |---|---|---|---|---|---|---|---|
  | Múa quyền, chạy đủ trang 241f lite GPU | 0,930 | 0,201 | 1,208 | 0,167 | 0,4° | 3,8° | real |
  | Múa gậy 4e8b, chạy đủ trang 101f lite GPU (verify) | 0,967 | **0,140** | 1,217 | **0,115** | 2,3° | 3,9° | **not-real** |
  | Múa gậy 4e8b, page re-run team1 (101f lite GPU) | 0,967 | **0,140** | 1,217 | **0,115** | 2,3° | 3,9° | **not-real** (tái hiện y hệt verify) |
  | Múa gậy, probe blob URL CPU 100f (đúng luồng trang) | 0,966 | 0,143 | 1,218 | 0,118 | 2,2° | 3,4° | not-real (ngưỡng cũ) |
  | Múa gậy, probe HTTP src CPU 100f (SAI luồng trang) | 0,977 | 0,199 | 1,442 | 0,138 | 2,6° | 0,3° | suspect (1 fail ratio) |
  | Múa gậy, Python Tasks lite (20 mẫu/0,5 s) | 0,968 | 0,215 | 1,346 | 0,159 | 2,0° | 3,7° | real |
  | Múa gậy, Python Tasks full | 0,974 | 0,232 | 1,382 | 0,168 | 3,5° | 3,7° | real |
  | Múa gậy, trình duyệt lite GPU 20 mẫu | 0,977 | 0,200 | 1,442 | 0,139 | 2,6° | 0,5° | suspect (1 fail ratio) |
  | Múa gậy, trình duyệt lite CPU 100 mẫu @10fps | 0,977 | 0,199 | 1,442 | 0,138 | 2,6° | 0,3° | suspect (1 fail ratio) |
  | Múa quyền, probe blob URL CPU 100f (đúng luồng trang) | 0,923 | 0,197 | 1,211 | 0,163 | 1,1° | 2,3° | real (1 warn presence) |
  | Chibi c226, fixture full | 0,884 | 0,168 | 1,216 | 0,138 | 18,2° | 28,0° | not-real |
  | Chibi 0d62, fixture full (+ cờ 0,28) | 0,914 | 0,223 | 1,125 | 0,198 | 3,4° | 2,4° | suspect |

  Cùng video múa gậy, cùng model lite: full-model 0,234 m → Python lite
  0,215 → **trang thật (blob URL) 0,140 m**. Mâu thuẫn 0,140 vs 0,200
  ĐÃ GIẢI QUYẾT: số đo phụ thuộc vào **cách nạp video vào thẻ
  `<video>`** — trang thật dùng `URL.createObjectURL(file)` (blob URL,
  vì user chọn file) → 0,140–0,143 m (page re-run 0,140; probe blob
  CPU 0,143; probe blob GPU/CPU gắn DOM cũng 0,143); probe cũ dùng
  `src` HTTP trực tiếp → 0,199–0,200 m. Cơ chế sâu trong MediaPipe/
  Chrome chưa rõ (cùng byte video, cùng frame, cùng model — chỉ khác
  loại URL), nhưng tái hiện ổn định 3 lần ở luồng blob và 2 lần ở luồng
  HTTP. **Bài học: mọi probe trình duyệt sau này phải dùng blob URL
  (đúng luồng trang), không dùng src HTTP trực tiếp.** Số 0,140 của
  verify là số thật của trang — và ngưỡng mới chứa nó (xem dưới).
  Video múa quyền không nhạy với khác biệt này (blob 0,197 vs trang
  0,201; HTTP cũng ~0,20) — có lẽ do tư thế quay nghiêng ổn định hơn
  múa gậy xoay người.
- **Cách sửa:** chỉ hiệu chỉnh ngưỡng trong `REAL_PERSON_GATE`
  (`js/videomocap-utils.js`): hipLineLen fail 0,185 → **0,120** /
  warn 0,195 → **0,135**; hipRatio fail 0,150 → **0,100** / warn
  0,158 → **0,110**. Không đổi luật verdict, không đổi các ngưỡng khác.
  Lý do: (1) lite đo thấp hơn full tới ~0,09 m trên cùng video thật;
  (2) đường hông và hipRatio là CÙNG một phép đo (ratio = line/height)
  nên đếm thành 2 fail riêng là đếm trùng — 1 phép đo thấp đã đủ khóa
  toàn bộ nút tải.
- **Sau sửa (tính bằng `assessRealPerson` với ngưỡng mới):** múa quyền
  real (1 warn presence); múa gậy real ở MỌI cách đo — chạy đủ trang
  0,140/0,115 → real (0 fail lúc trích; +1 warn cờ khớp sau solve →
  vẫn real; đã kiểm bằng script Node trên đúng số re-run), probe blob
  0,143/0,118 → real; c226 VẪN not-real (2 fail nghiêng hông/vai, không
  nhờ hông nữa); 0d62 VẪN suspect (như cũ, khi có cờ khớp).
- **Test:** `test-videomocap-realperson-gate.js` **29/29** (23 cũ + 6 mới
  hồi quy fix2: múa gậy chạy đủ trang + probe, sàn chặn hông cực hẹp
  0,119 m/0,099 → not-real, biên warn). `test-video-mocap-cmu.js`
  57/57, `test-ba-arp-videomocap.js` **33/33** — lưu ý: clip T-pose
  tổng hợp của BA-ARP (hip 0,18 m) từ fix2 ra `real` (đúng luật mới;
  0,18 m là hông người thật bình thường), 4 check cũ đổi theo + 2 check
  mới giữ đường chặn xuất bằng gate not-real giả lập.
- **Giới hạn / rủi ro còn lại (nói thật):** hipRatio của múa gậy chạy đủ
  trang (0,115) THẤP HƠN c226 (0,138) nên tín hiệu này không còn phân
  biệt được 2 video đó — chỉ còn chặn trường hợp cực đoan (< 0,100);
  c226 giờ bị chặn hoàn toàn nhờ nghiêng hông/vai. Chibi vẽ chính diện,
  nghiêng thấp, hông > 0,120 m có thể lọt như trước (0d62 vốn đã lọt
  thành real khi không có cờ khớp — giới hạn đã biết, không đổi).
  Ngưỡng mới chứa số 0,140 với biên mỏng (hip +5 mm trên warn, ratio
  +0,005 trên warn) — nếu lần đo sau thấp hơn nữa thì cổng lại chặn
  nhầm; cần theo dõi thêm video thật khác trước khi coi ngưỡng này là
  cuối cùng. Đồng bộ `docs/VIDEO-MOCAP-ALLPAGES.md` §3 (bảng hiệu
  chuẩn gốc) do coordinator quyết — team1 chỉ cập nhật doc này + chuỗi
  hiển thị trên trang.
