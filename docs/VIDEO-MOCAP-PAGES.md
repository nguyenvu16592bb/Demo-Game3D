# Video Mocap Pages — tài liệu

Repo `nguyenvu16592bb/Demo-Game3D`. 8 trang mới đưa video-mocap thành các trang
riêng đầy đủ trong repo (user yêu cầu 2026-11-30 ~19:55 "Thêm cả video import
motion capture mocap với animation... dài hơn nữa nhiều hơn nữa" + mở rộng
~20:01 "...auto gen ai"). **Không đẩy GitHub.**

Nền đã có (không làm lại): M6 trên trang Hoạt ảnh (trích pose từ video, kiểm
tương đồng, nút Auto Gen video-mocap) + pipeline Python ở
`~/workspace/monster-mocap/` (MediaPipe, skeleton CMU 31 khớp, làm mượt
Savitzky-Golay, kiểm khớp khuỷu/gối/cổ tay/cổ chân — đã trích xong 5 clip:
MonkForm 240 frame + MonsterWalk/Idle/Attack/WalkAI 144 frame mỗi clip).
Các trang mới dùng pipeline Python đó làm **spec** (cùng giới hạn góc kiểm,
cùng cách làm mượt, cùng định dạng BVH/report.json).

## TRUNG THỰC (bắt buộc — ghi cả trên từng trang)

- Mọi thứ chạy **hoàn toàn trong trình duyệt** theo luật đo được: trích pose
  MediaPipe Pose Landmarker + luật kiểm/sửa khớp + engine Rigbiendang
  (import, không viết lại). **Không phải model AI cloud, không gọi API
  ngoài.** Chữ "AI" trong "Auto Gen AI" / "Mocap AI Fixer" nghĩa là tự động
  hoá theo luật đo được.
- **Trình duyệt KHÔNG xuất FBX trực tiếp được** (không có FBX writer bằng
  JavaScript trong repo; three.js không có FBX writer). Các trang xuất
  BVH + GLB (+ report.json); muốn FBX thì tải BVH rồi chạy `fbx_writer.py`
  trong `~/workspace/monster-mocap/`.
- **Model .task cần mạng lần đầu** (pose_landmarker lite ~5,5 MB / full
  ~9 MB / heavy ~29 MB từ storage.googleapis.com qua CDN tasks-vision);
  lần sau dùng lại từ Cache Storage. Lỗi tải báo rõ mã `MODEL_LOAD` /
  `WASM_LOAD`, không im lặng.
- **Chậm trên GPU yếu / SwiftShader:** trích 24 fps có thể mất nhiều
  phút cho video 10 s (đo thật: lite ~5 s/frame, full ~3,7 s/frame trên VM
  tải nặng; warmup ~174 s). Trang nào cũng hiện % + ETA thật + nút Hủy.

## Bảng 8 trang mới

| # | Trang | File chính | Test (Node, chạy lại bởi điều phối viên) | Kiểm trình duyệt thật |
|---|---|---|---|---|
| 1 | Video Mocap Studio (+ Auto Gen AI trong trang) | `tools/video-mocap-studio.html`, `js/videomocap-studio.js` | `test/test-videomocap-studio.js` **48 PASS / 0 FAIL** | Walk a707: 146/146 frame, 0 cờ, 0 spike, cao 1,512 m (Python 1,505 m), BVH 31 khớp/146 frame parse lại được, GLB 3.021.764 B 1 animation, retarget 7 track, 0 console error |
| 2 | Video Mocap Batch (+ Auto Gen AI Batch 7 bước) | `tools/video-mocap-batch.html`, `js/video-mocap-batch.js`, `js/videomocap-batch-core.js` | `test/test-videomocap-batch.js` **43 passed, 0 failed** | 3 job: walk xong 31/31, Idle hủy ở 1/31 (CANCELLED), Walk AI xong 31/31, tổng 67,74%; AI Batch fps 5 trên a707: 31/31, presence 0,830, 0 cờ, retarget 7/7 role, BVH 7 khớp/31 frame + GLB parse lại OK |
| 3 | Mocap Clip Library | `tools/mocap-clip-library.html`, `js/mocap-clip-library.js` | `test/test-mocap-clip-library.js` **98 PASS / 0 FAIL** | 17 clip; filter "has flags" chỉ còn MonsterAttack + MonkForm; CMU Walk 02_01 preview 344 frame; MonsterWalk gắn 21/23 role (91%); BVH gắn 102.816 B parse lại 144 frame; BVH gốc tải về byte-identical 111.057 B; GLB 3.021.544 B; 0 tràn ở 4 cỡ, 0 console error |
| 4 | Video Mocap Mixer | `tools/videomocap-mixer.html`, `js/videomocap-mixer.js` | `test/test-videomocap-mixer.js` **44 PASS / 0 FAIL** | Blend MonsterWalk+Idle: 162 frame, bước khớp quanh chỗ nối 0,52°/frame (max 5,35°); trộn theo khớp MonkForm tay + MonsterWalk chân: 240 frame, 0 cờ mới, tự sửa 4→0 trong 1 vòng; BVH 162f/31 khớp round-trip <0,5° |
| 5 | Live Camera Mocap | `tools/live-camera-mocap.html`, `js/live-camera-mocap.js`, `js/live-camera-mocap-core.js` | `test/test-live-camera-mocap.js` **43 passed, 0 failed** | Ghi 3 s → 15 khung/2,80 s (5 fps), 0 cờ kiểm; BVH 16.186 B 31 bones 15 khung parse lại OK; GLB 30.524 B; JSON 15 khung; 0 console error; layout 390/1280/1919 không tràn |
| 6 | Video to BVH Converter | `tools/video-to-bvh.html`, `js/video-to-bvh.js`, `js/video-to-bvh-core.js` | `test/test-video-to-bvh.js` **41 passed, 0 failed** | Múa quyền ba13: sampled 241/241, có pose 241, seek lỗi 0, 18 ph 18 s; hủy ở khung 10 → giữ 11 khung nháp; kiểm khớp 144 cờ; BVH 183.531 B 31 bones 241 khung parse lại OK; GLB 174.460 B; 0 console error |
| 7 | Mocap AI Fixer | `tools/mocap-ai-fixer.html`, `js/mocap-ai-fixer.js`, `js/mocap-ai-fixer-page.js`, `js/mocap-ai-fixer-glb.js` | `test/test-mocap-ai-fixer.js` **28 PASS / 0 FAIL** | Attack: 3 cờ wrist_L f69/71/72 → 0 cờ sau 1/4 vòng, bước góc 2,49 → 2,35°/frame; MonkForm 35 → 0 sau 4/4 vòng; BVH đã xuất parse lại độc lập 31 bones/144 frame, audit lại 0 cờ; GLB 106,4 KB 33 node 1 animation; 390 px scrollWidth = 390, 0 console error |
| 8 | Video Mocap Presets | `tools/videomocap-presets.html`, `js/videomocap-presets.js`, `js/videomocap-presets-page.js`, `js/videomocap-presets-glb.js` | `test/test-videomocap-presets.js` **24 PASS / 0 FAIL** | Đi bộ a707: 145/145 frame, 735 s, 0 cờ, tin cậy TB 0,80; múa quyền ba13: 241/241 frame, 882 s, 0 cờ, tin cậy TB 0,92; BVH 28.093 B / 45.929 B, GLB 26,7 KB / 41,4 KB; 1 console error `ERR_TUNNEL_CONNECTION_FAILED` (1 request ngoài bị proxy chặn, không ảnh hưởng) |

Danh mục: mỗi trang đúng 1 dòng link trong `index.html` (8 dòng, cuối mục
"Tất cả công cụ", định dạng card chuẩn `<h3>/<p>/<span class="badge">`).
Full suite toàn cây (chạy bởi điều phối viên, `~/workspace/animation-redesign-test/run-full-suite.sh`):
**7.399 PASS / 6 FAIL, 90 suites.** 8 test mới của vòng này đều xanh
(Studio 48/0, Batch 43/0, Library 98/0, Mixer 44/0, Live 43/0, Video-to-BVH
41/0, AI Fixer 28/0, Presets 24/0). 6 FAIL nằm ở 2 suite ngoài vòng này:
`test/test-blender-addons-real.js` và `test/test-i18n.js` (vòng này không sửa
file nào của 2 suite đó; test-i18n đã FAIL 4 từ trước đợt đẩy Wave 1 của
điều phối fix-all).

## Video Mocap Auto Gen AI

**Lựa chọn kiến trúc:** Auto Gen AI nằm TRONG trang Video Mocap Studio (không
tách trang riêng) — luồng dùng chung mọi trạng thái của Studio (video đã
nhập, nhân vật đã chọn, clip, bảng kiểm khớp); tách riêng sẽ phải nhân đôi
toàn bộ UI + state mà không thêm được bước nào. Kế hoạch 8 bước hiện trước
khi chạy, kết quả từng bước hiện sau khi chạy.

**1 nút, 8 bước:** nhập video → trích pose → làm mượt → kiểm khớp → tự sửa
frame lỗi → retarget → kiểm biến dạng + tự sửa → xuất BVH + GLB. Mỗi bước
hiện % + tên bước + ETA/thời gian + Hủy thật (`js/autogen-progress.js`:
`wireAutoGenBar` / `runSteps`, chỉ import).

- **Tự sửa frame lỗi:** chỉ sửa cờ ĐƠN LẺ (kề 2 bên sạch) bằng nội suy
  landmark từ 2 frame kề; cờ kéo dài nhiều frame là chuyển động thật
  (vd tấn mã gối gập ~110°) — giữ nguyên, không "sửa" thành sai.
- **Kiểm biến dạng (bước 7):** đo trên **tư thế nghỉ sau khi dừng clip +
  reset về rest** — không đo giữa clip đang phát (mọi tư thế động đều lệch
  khỏi rest >15° nên sẽ bị báo "biến dạng" giả). Chỉ gọi `autoFix` của
  `js/autogen-ai-fix.js` / `js/rigbiendang.js` (import) khi thật sự biến
  dạng ở rest; không biến dạng thì bỏ qua và báo rõ. Test Rig /
  neck-check / 14 pose cần mesh live nên **không đo được trên clip** —
  báo cáo ghi "không đo được", không tính vào PASS/FAIL. Cổng duy nhất đo
  được trên clip là mapping (ngưỡng 80%).
- **Auto Gen AI Batch** (trang Batch): cùng 7 bước cho cả hàng đợi video,
  1 nhân vật đích chung, % từng job + % tổng + ETA + Hủy từng job/toàn bộ.
- **Mocap AI Fixer** (trang riêng): chẩn đoán clip đã trích (bảng audit +
  biểu đồ góc + skeleton trước/sau) → tự sửa theo nguyên nhân đo được
  (nội suy frame mất, Savitzky-Golay khớp nhiễu, slerp kẹp góc quá giới
  hạn, làm mượt root) ≤4 vòng → so sánh trước/sau → xuất BVH/GLB/report.json.
  Rigbiendang chỉ cross-check biến dạng; `autoFix` của
  `js/autogen-ai-fix.js` sửa rig, không sửa Euler clip nên không gọi.

**Trạng thái kiểm chứng Auto Gen AI — ĐÃ XONG 2026-11-30 ~18:50 (trình duyệt
thật, 0 console/page error):** autogen-walk 8/8 PASS trong 4 ph 10 s (trích
145 frame 0 mất, 0 cờ, cao 1,513 m, tự sửa 0→0, retarget 21 xương/23 role,
biến dạng rest: không, mapping 100% PASS, BVH 145f/31 khớp parse lại + GLB
3.021.768 B); autogen-dance 8/8 PASS trong 10 ph 13 s (trích 241 frame 0
mất, 43 cờ / 1 spike, cao 1,485 m, tự sửa 43→42 — chỉ 2 frame đơn lẻ nội
suy được, 42 cờ còn lại là cụm kéo dài = chuyển động thật nên giữ nguyên,
mapping 100% PASS, BVH 241f/31 khớp parse lại + GLB 3.036.728 B). Nút Hủy
đã kiểm thật: bấm lúc trích 13% → dừng ngay ở 13%, sau 20 s không chạy
tiếp, 0 frame/clip/kết quả, 0 console error. Transfer sessionStorage đã
kiểm thật: clip mẫu 48 frame tự nạp ("transfer-sample-walk — 48 frame, 24
fps"), key bị xóa ngay sau khi nhận, F5 không nạp lại. Dance (ba13, quay
mặt về camera): 243/243 frame, 0 mất, presence 0,911, cao 1,505 m, 32 cờ /
0 spike, BVH 31 khớp/243 frame + GLB 3.036.744 B. Attack (5a42): 145/145
frame, presence 0,837, cao 1,496 m, 11 cờ / 0 spike, BVH 31/145 + GLB
3.021.720 B. **Đối chứng nghiêng:** dance quay mặt về camera thì hông
median x 13,1° / z −1,9°, đầu 12,6° / 4,2° / 0,9° — đứng thẳng (so với walk
quay nghiêng: hông 24,4° / 71,4° / −19,6°, đầu 88,1° / 66,8° / −80,7°) →
lỗi nghiêng ~40°+ của walk là do quay nghiêng, không phải do Studio.
Ngoại lệ: 60/243 frame đoạn xoay ~6–8,5 s có |hông.x| >45° (max 171,3°) —
hông lật theo vòng xoay thật của người.

## Chuyển clip giữa các trang (sessionStorage)

Các trang Live Camera Mocap + Video to BVH có nút "Gửi sang Studio": ghi
clip vào `sessionStorage` key **`videomocap.clip.v1`** (định nghĩa ở
`js/video-to-bvh-solve.js:729`, payload do `buildStudioTransfer` dòng 730)
rồi mở Studio. Studio đọc key này khi load
(`js/videomocap-studio.js`: `VIDEOMOCAP_CLIP_KEY` / `parseStudioTransfer` /
`readStudioTransfer`): kiểm tra kind/version/name/fps/≥2 frame/đủ 33 điểm
(sai thì báo rõ, không crash), nạp thẳng vào pipeline như clip vừa trích,
**xóa key ngay sau khi nhận** (cả khi hỏng — F5 không nạp lại). Payload:
`{version:1, kind:'videomocap-clip', name, fps, createdAt,
frames:[{time, world:[[x,y,z,visibility]×33], image:[...]|null}],
solved:{name,fps,duration,stats}|null}`. Test transfer: 16 check trong
`test/test-videomocap-studio.js` (mock sessionStorage, round-trip + các
trường hợp từ chối). Kiểm bằng trình duyệt thật đang chạy bổ sung.

## Giới hạn thật (đã đo, không giấu)

1. **Video quay nghiêng (side view) — RETARGET NGHIÊNG ~40°+.** Đo thật
   2026-11-30 trên video đi bộ a707 (người quay hông, đi ngang khung
   hình): clip 7-key suy ra hông lệch hằng số x +26° / z −21° (y ~73° là
   yaw quay hông thật) và đầu x ~89° / y ~68° / z ~−81°; cộng spine x
   ~10° → nhân vật retarget nghiêng ~40°+, đầu xoắn cúi (xem
   `studio/charview-rest.png` vs `charview-midclip.png`). Overlay
   skeleton vẫn khớp video; lỗi nằm ở hướng hông/đầu mà
   `landmarksToRoleRotations` (`js/mediapipe-map.js`, cấm sửa) suy từ
   đường hông/đường tai — khi quay nghiêng, chân/tai phía xa bị che,
   depth MediaPipe đoán sai nên đường hông/đường tai nghiêng theo. Trang
   retarget chỉ áp trung thực clip đã có. **Cách tránh:** quay video mặt
   về camera (video múa quyền ba13 đang chờ đối chiếu — phase dance).
   Không tự "cân lại" hông/đầu ở Studio (sẽ bịa hướng mặt thật); cần sửa
   ở tầng suy luận `mediapipe-map.js` (vòng riêng, chủ khác). Bản giải
   31 khớp Python (`solve_clip.py`, aim+pole) không bị lỗi này.
2. **Bug `vdot()` trong `js/video-to-bvh-solve.js:129` (file hiện có,
   cấm sửa trong vòng này).** `vdot()` chỉ cộng 3 thành phần nhưng được
   gọi với quaternion 4 thành phần ở dòng 513/567/582 → 2 chỉ số "bước
   góc TB" và "spike" sai (~160–180°/khung). BVH xuất ra vẫn đúng (đo
   trực tiếp từ BVH: bước Euler TB 0,41°/khung); 2 trang Live/Video2BVH
   đã ẩn 2 con số này khỏi giao diện. Cần vòng sửa riêng cho file này.
3. **Khung tĩnh bị bỏ qua khi trích ở 24 fps.** Module solver chung bỏ
   qua khung tĩnh ở ngưỡng diff < 2,0 (64×36); 86% cặp khung liên tiếp
   của video múa quyền ở 24 fps có diff < 2,0 (TB 1,18, max 3,85) →
   BVH 241 khung nhưng chỉ ~14 tư thế khác nhau. Đã chứng minh tắt
   `skipStatic: false` cho ra 146/146 tư thế cổ chân khác nhau (Studio
   walk). Cần quyết định của chủ module (cho trang truyền
   `skipStatic:false` / ngưỡng thấp hơn khi fps cao).
4. **BVH của Batch + Presets chỉ có 7 khớp** (hips/spine/tay/chân/đầu),
   không phải CMU 31 khớp. Góc khuỷu/gối đo trực tiếp từ landmark 3D
   (bảng kiểm khớp); BVH CMU-31 để 0 ở các khớp đó. Pipeline Python
   `solve_clip.py` mới giải đủ 31 khớp có xoay (aim+pole/twist); trình
   duyệt không làm bước đó.
5. **Bug `procClipToBVHFrames` đè mất hips.y rotation** (file hiện có).
   Batch/Presets/AI Fixer đã né bằng hàm lấy mẫu đúng theo unit riêng.
6. **Số frame trích = floor(d×24)+1** (tính cả frame 0): đi bộ 6,04 s →
   145 frame, múa quyền 10,03 s → 241 frame (task ghi 144/240 là
   floor(d×24)). Công thức ghi rõ trên trang Presets + trong DOCS từng
   trang.
7. **Góc đo bằng FK từ BVH lệch vài độ so với audit landmark trong
   report.json** (vd Attack frame 71: 161,4° so với 169,8°); MonkForm đo
   trên BVH cho 35 cờ so với 16 cờ trên landmark. AI Fixer đo và sửa
   theo FK-BVH.
8. **Library:** GLB export rất chậm trên headless VM (142,9 s cho nhân
   vật không animation — SwiftShader; chưa thử trên điện thoại thật);
   BVH gắn vào nhân vật chỉ 7 khớp chính; không có root motion.
   **Mixer:** viewport đen trong ảnh tĩnh 1919 (chỉ kiểm phát lại bằng
   probe); clip procedural chỉ có 7–8 khớp thật; không trộn quadruped.
   **Batch:** xác minh 24 fps đầy đủ CHƯA xong — chỉ có bằng chứng log
   (job 1–2 xong 145/145, job 3 tới 85/145 rồi 43/145 khi resume);
   presence lite 0,830 so với Python full 0,997; nút Cancel tổng vẫn đỏ
   sau khi xong (đã disabled, thiếu style :disabled).
9. **Webcam thật chưa thử** — headless không có camera thật; đường
   webcam chỉ kiểm bằng mock từ chối quyền (`NotAllowedError` → báo rõ
   `[CAMERA_DENIED]` + hướng dẫn). Chưa thử trên điện thoại thật.
10. **Ảnh chụp `<video>` đen trong VM** (headless Chromium + SwiftShader):
    lớp video hiện đen khi chụp màn hình; `drawImage(video)` đọc đúng
    pixel thật nên probe chụp overlay bằng cách composite frame video +
    canvas skeleton. Trên Chrome thật (điện thoại user) video hiện bình
    thường.

## Trang KHÔNG làm (sau kiểm kê — trùng đã có)

- **FBX Clip Library:** thuộc điều phối FBX (đang làm) — trang Mocap Clip
  Library ở đây chỉ tập trung clip nguồn video + provenance (video nào,
  confidence bao nhiêu, cờ nào); phần gắn clip chung lên FBX là của trang
  FBX Clip Library, không trùng.
- **Video-mocap trên trang Hoạt ảnh (M6) + meshy video-mocap bridge:**
  đã có, không làm lại; các trang mới tái dùng module của chúng qua import.
- **Trích lại 5 clip MonkForm/MonsterWalk/Idle/Attack/WalkAI:** đã xong
  ngoài repo bằng pipeline Python, không trích lại — các trang dùng chúng
  làm clip mẫu + đối chiếu.

## File đã tạo (toàn bộ là file mới, 0 file hiện có bị sửa ngoài index.html)

- Studio: `tools/video-mocap-studio.html`, `js/videomocap-studio.js`,
  `test/test-videomocap-studio.js`
- Batch: `tools/video-mocap-batch.html`, `js/video-mocap-batch.js`,
  `js/videomocap-batch-core.js`, `test/test-videomocap-batch.js`
- Library: `tools/mocap-clip-library.html`, `js/mocap-clip-library.js`,
  `test/test-mocap-clip-library.js`
- Mixer: `tools/videomocap-mixer.html`, `js/videomocap-mixer.js`,
  `test/test-videomocap-mixer.js`
- Live: `tools/live-camera-mocap.html`, `js/live-camera-mocap.js`,
  `js/live-camera-mocap-core.js`, `test/test-live-camera-mocap.js`
- Video2BVH: `tools/video-to-bvh.html`, `js/video-to-bvh.js`,
  `js/video-to-bvh-core.js`, `test/test-video-to-bvh.js`
- AI Fixer: `tools/mocap-ai-fixer.html`, `js/mocap-ai-fixer.js`,
  `js/mocap-ai-fixer-page.js`, `js/mocap-ai-fixer-glb.js`,
  `test/test-mocap-ai-fixer.js`
- Presets: `tools/videomocap-presets.html`, `js/videomocap-presets.js`,
  `js/videomocap-presets-page.js`, `js/videomocap-presets-glb.js`,
  `test/test-videomocap-presets.js`
- Danh mục: `index.html` (+8 dòng link, không sửa dòng cũ)
- Docs này: `docs/VIDEO-MOCAP-PAGES.md`

## Bằng chứng

`~/workspace/video-mocap-pages-test/` (ngoài repo):
`studio/` (DOCS.md, probe-studio.js, probe-results.json, overlay-walk.png,
charview-rest.png, charview-midclip.png), `batch/` (DOCS.md, probe-batch.js,
probe-ai5.js, probe-long/resume.js + logs, 5 ảnh), `library/` (DOCS.md,
probe-mocap-clip-library.js 30 PASS, probe-layout-only.js 10/0, 6 ảnh,
downloaded.bvh/.glb), `mixer/` (DOCS.md, probe-mixer.cjs, 3 ảnh, vendor/),
`live/` (DOCS.md, probe-live.js, probe-live-results.json, 4 ảnh),
`video-to-bvh/` (DOCS.md, probe-v2b*.js, probe-v2b-results.json,
probe-v2b-full-results.json, probe-v2b-sample-results.json, 4 ảnh),
`ai-fixer/` (DOCS.md, ai-fixer-1919/390.png, probe-fixer.json,
MonsterAttack-fixed.bvh/.glb/-report.json), `presets/` (DOCS.md,
presets-1919/390/walk-1919/monk-1919.png, probe-presets-{quick,walk,monk}.json,
walk-clip.bvh/.glb/-report.json, monkform-clip.bvh/.glb/-report.json).

## Còn mở

- **Cờ cổ tay ở cú đấm nhanh không tin được ở cả 2 pipeline.** Attack
  trình duyệt có 11 cờ khác hẳn Python (wrist_L f55 95° + wrist_R f92–101
  77–94°), không cờ nào ở f69–72 (wrist_L chỉ 28–40°). Đã đo 3 lớp, cùng
  công thức + cùng giới hạn: landmark **thô** full-model cho wrist_L max
  chỉ 50,7° (f69/71/72 = 3,3/35,1/23,2°, **0 cờ**); sau One Euro mới
  thành 115,9/169,8/130,6° (elbow_L max cũng 78,7→121,4 cùng cách) — lọc
  thích ứng khác nhau từng trục làm vector trục bàn tay xoay sang hướng
  chưa từng có trong dữ liệu thô (tái tính bằng chính `solve_clip.py` ra
  đúng report). Cờ browser cũng không có trong dữ liệu thô full (wrist_L
  f55 thô 17,9°; wrist_R f92–101 thô max 60,9°) — model **lite** (probe)
  vs **full** (Python) thấy khác nhau trên nắm đấm đấm nhanh. Khớp lớn
  vẫn khớp khá (lệch trung bình ≤~3° vai/hông/cổ chân, ≤12° khuỷu/gối);
  chỉ cổ tay là không ổn định.
- Số cờ dance chênh lệch giữa 2 lần trích (thủ công 32 cờ vs Auto Gen 43
  cờ, cao 1,505 vs 1,485 m) — landmark lite nhạy theo từng lần chạy.
- Hông lật theo vòng xoay người 360° (dance, 60 frame); nghiêng hằng số
  khi quay side view vẫn còn (cần sửa ở `mediapipe-map.js`, vòng riêng —
  cấm sửa ở vòng này).
- **2 nit nhỏ trong Studio (ghi nhận, CHƯA sửa — chờ parent quyết):**
  thanh tiến trình ghi "— lỗi: extraction cancelled by user" khi user chủ
  động bấm Hủy (dòng trạng thái thì ghi đúng "Đã hủy"); cổng deform hiển
  thị "Poses 0/14 FAIL" cho các cổng "không đo được" (đã ghi rõ không
  tính vào PASS/FAIL trong DOCS).
- Các giới hạn ở mục "Giới hạn thật" bên trên vẫn còn hiệu lực (vdot sai,
  khung tĩnh bị bỏ qua, BVH 7 khớp ở Batch/Presets, `.task` cần mạng lần
  đầu, webcam thật chưa thử, GLB Library chậm trên VM).
