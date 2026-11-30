# Meshy Pipeline — tools/meshy-pipeline.html (Round 6)

Trang pipeline 5 bước kiểu Meshy.ai (tạo/upload → texture → auto-rig → gán
animation → export) + Rigging Cloud / Animation Cloud mô phỏng, chạy hoàn
toàn trong trình duyệt. Không phải Meshy.ai thật, không gọi API Meshy.

## File

- `tools/meshy-pipeline.html` — trang 5 bước + panel Cloud + phần kiến thức
- `css/meshy-pipeline.css` — style riêng, prefix `mp-`
- `js/meshy-pipeline.js` — controller (viewport THREE r160, import, rig, bind,
  animation, export, cloud queue)
- `js/meshy-limits.js` — giới hạn cứng (380.000 tris, facing +Z, chân Y=0,
  texture readiness, vùng đỏ)
- `js/meshy-smartrig.js` — Smart Rig (Beta): nhận diện chi + trục thân, sinh
  skeleton cho sinh vật nhiều chi
- `js/meshy-text2motion.js` — Text-to-Motion tổng hợp theo luật + Motion
  Matching trên clip có sẵn
- `js/meshy-clips.js` — FPS (24/25/30/60), merge 1–10 clip, scale theo chiều
  cao, export preset (Unity/Unreal/Blender/Godot/Apple AR)
- `js/meshy-progress.js` — progress tracker (%, bước, elapsed, ETA chỉ khi đo
  được, Cancel)
- `js/meshy-cloud.js` — Rigging Check 7 điều kiện, 9 skeleton template,
  Include Fingers, credit + máy tính credit, Text-to-Motion 2 mode,
  Animation API validation, post-process, task queue cloud-style, Bảng Rig /
  Bảng Animation validation, thư viện preset 5 category
- `test/test-meshy-pipeline.js` (+ `.json`) — **234 PASS / 0 FAIL**

## 5 bước làm được

1. **Tạo / Upload** — upload GLB/FBX (three r160) + validate (định dạng,
   kích thước, tris); nút "Tạo nhân vật mẫu" sinh chibi procedural từ tham
   số (chiều cao, tỉ lệ đầu, màu áo) để demo không cần file ngoài. Ghi rõ:
   Text-to-3D/Image-to-3D thật cần tài khoản + credit Meshy.
2. **Texture** — kiểm tra UV coverage, overlap, số texture, độ phân giải;
   báo đạt/không đạt; nút tối ưu texture (downscale về tối đa 1024px qua
   canvas).
3. **Auto-Rig** — 3 loại skeleton: Humanoid (Standard 64 + neck-autofix),
   Quadruped (26 xương), Smart Rig Beta (sinh vật nhiều chi). Chuẩn hoá
   trước khi rig: mặt +Z (tự xoay), căn giữa origin, chân Y=0, scale về
   height_meters. 9 skeleton template (meshyrig mặc định 24 xương, file tính
   bằng cm; 8 mẫu còn lại chuyển sang mét). Include Fingers (chỉ biped;
   tay mitten ít bone hơn; tay block → 422). Bind Bone Heat thật (THREE
   bones + SkinnedMesh) + auto-mapping 23 vai trò + Test Rig đo thật.
   Rigging Check 7 điều kiện (mô phỏng 1 credit) với mã lỗi cụ thể.
   Vùng đỏ: ngón tay thô, váy/áo choàng, phụ kiện dính mesh, không facial,
   pose cực đoan.
4. **Gán animation** — thư viện 81 clip procedural + 1 clip quadruped mẫu,
   xếp vào 5 category của Meshy (Walk & Run, Daily Actions, Dancing,
   Fighting, Body Movements); mỗi preset có ID/Name/Category/SubCategory/
   rig_type/Preview. Quadruped chỉ có Walking (preset khác → từ chối 400).
   Text-to-Motion Swift (3 credit, BVH) / Prime (10 credit, FBX, mặc định),
   prompt ≤ 400 ký tự, duration 2–10s bước 0.5s, chỉ biped, task giữ 3 ngày.
   Scale clip theo chiều cao model (đo scale factor), đổi FPS, preview trực
   tiếp. Ghép 1–10 preset / 1 file (mỗi preset 1 clip riêng).
5. **Export** — GLB nhiều clip trong 1 file (+ tặng kèm walk + run như Meshy
   API thật), BVH, script Blender .py (+ weights JSON), biên nhận manifest
   JSON (skeleton, skin, scale, rest pose, bone naming Mixamo, orientation).
   Preset theo đích: Unity / Unreal / Blender / Godot / Apple AR.
   Post-process: change_fps (mặc định 30), fbx2usdz, extract_armature —
   không có FBX → task fail + hoàn credit. Tải Current (chỉ clip đang phát)
   vs All Added (tất cả clip, 1 file).

## Meshy Cloud (mô phỏng trong trình duyệt)

- **Bảng credit + máy tính:** Rigging web 0 / API 5, Rigging Check 1,
  Text-to-Motion Swift 3 / Prime 10, Animation tính riêng từng action (giá
  giả định 1 credit/action — phân tích không ghi số, UI + docs ghi rõ);
  gói Free 100 credit/tháng; model Free theo CC BY 4.0 (cần ghi công).
  Máy tính: chọn task → tổng credit + so sánh web (0) vs API.
- **Chiến lược tiết kiệm:** Swift để prototype / Prime cho sản phẩm cuối
  (tiết kiệm 7 credit/task); thử preset trên web miễn phí trước; Rigging
  Check trước khi rig; ghép tối đa 10 action/file; rig web khi không cần
  tự động hoá.
- **Hàng đợi task:** chuỗi job nối bằng task_id (rig → motion →
  animation), trạng thái queued/processing/succeeded/failed, poll trạng
  thái, giới hạn đồng thời 2, retry tối đa 3 lần, timeout 300s, nhật ký
  task_id để kiểm tra thủ công.
- **Bảng Rig (validate đúng mã lỗi):** animation_type, 9 skeleton_template,
  include_fingers, height_meters (biped mặc định 1.7, âm → 400; quadruped
  giữ kích thước gốc), 380.000 tris, GLB bắt buộc, 400 MB URL / 100 MB data
  URI, file >100 MB tối đa 10.000.000 face, không Draco, mặt +Z, asset bị
  từ chối (bas-relief/untextured/multi-character → 403; chi không rõ →
  422). Template/fingers kèm quadruped → 400. Lỗi 422 (skeleton không khả
  dụng) không tính credit; lỗi validate trước khi task chạy cũng không tính
  credit. Trong pipeline local, lỗi 422 + untextured (403) là cảnh báo (vẫn
  rig best-effort), lỗi 400 và 403 bas-relief/multi-character thì dừng.
- **Bảng Animation (validate đúng mã lỗi):** rig_task_id bắt buộc + phải
  SUCCEEDED; action_ids 1–10, không trùng, rig_type khớp (biped anim chỉ
  lên biped rig; quadruped anim dùng được trên mọi quadruped rig bất kể tên
  loài); motion_task_id copy-on-create, clip đầu ra retarget_clip, hết hạn
  3 ngày; post_process change_fps mặc định 30.

## Đo kiểm chứng (Node test, 234/0)

- Giới hạn cứng: 380.001 tris → chặn + gợi ý remesh; 379.999 → qua.
- Facing: +z/−z/+x/−x → đúng góc xoay; soidown thật quay −z → cần xoay 180°.
- Chân Y=0, Rigging Check 7 điều kiện (biped tốt pass 7/7; tay dính →
  limbs_not_separated; bệ → on_platform; 400k tris → too_many_faces).
- 3 loại skeleton: humanoid 64 xương, quadruped 26 xương, smart rig sinh
  28 xương cho sinh vật 6 chi (Beta).
- Text-to-motion: 3 câu mẫu sinh đúng clip (jump+spin, run, walk+wave);
  prompt 401 ký tự → 400; duration sai bước → 400; quadruped → từ chối.
- Merge 10 preset → 10 clip / 1 file; FPS 24→30/60 đúng số frame.
- 9 template map đúng tên xương + chuỗi parent hợp lệ; cm/m đúng.
- Task queue: chain task_id, concurrency 2, retry, timeout 300s.
- File thật: nv2_1 50.000 tris, mặt +z, cổ không dùng được (neck max 0);
  NeckFix cổ dùng được (306); NeckFix Rigging Check fail limbs_not_separated
  (áo choàng che chân — kết quả trung thực kiểu Meshy, không phải bug);
  soidown quadruped 4 chi, mặt −z.

## Bổ sung 3 — mã lỗi đầy đủ + finger sâu + MeshyRig (2026-11-30 ~06:3x)

- **Bảng mã lỗi đầy đủ trong trang** (mục "Bảng mã lỗi — tra cứu", render từ
  `ERROR_CODE_TABLE` nên luôn khớp validator): Rigging API 22 mã (400: thiếu
  model_url/input_task_id, URL không tải được, file không phải .glb, >400 MB
  URL / >100 MB data URI, >100 MB có >10.000.000 face, header không đọc được
  (Draco) / quá phức tạp, texture_image_url >20 MB, ảnh không phải PNG,
  height_meters âm, template không hợp lệ, fingers kèm quadruped /
  texture_image_url / quad topology, template humanoid kèm quadruped, mặt
  không +Z; 422: không tìm thấy humanoid body, chỉ rig được không có finger
  bone, chi không rõ, template không khả dụng — 422 không tính credit; 429:
  vượt rate limit + header Retry-After). Rigging Check API (ra mắt
  25/11/2026) 10 mã: 400 (thiếu input_task_id, task không tồn tại, task chưa
  SUCCEEDED), 401 (API key không hợp lệ), 402 (không đủ credit / gói Free
  không được dùng check), 403 (bas-relief), 404 (không tìm thấy preview /
  task hết hạn), 429 (rate limit / quá nhiều task chờ).
- **Finger bones sâu:** tên bone theo Mixamo (vd `LeftHandThumb1`, 10/tay);
  `assessHandTopology` đo topology bàn tay thật từ geometry (gom cụm đầu
  ngón bằng union-find, eps 0.012 m): 5 ngón tách rõ → full (20 bone),
  2 ngón → partial (8 bone, animate cả bàn tay như 1 khối), tay mitten
  1 khối → block (0 bone, 422, không tính credit). Bảng 5 trường hợp bị
  từ chối (fingers+quadruped / +texture_image_url / +quad topology → 400;
  chỉ rig được không finger bone → 422; không rig được bàn tay có ngón →
  fail, thử lại include_fingers=false) — tất cả không tính credit. Ghi chú:
  skeleton có thể có thêm bone phụ cho tóc/quần áo. Lưu ý thuật toán: gom
  cụm kiểu tâm cố định làm khối mitten liền mạch bị tách thành nhiều cụm —
  đã sửa sang union-find nối chuỗi (lỗi thật, test bắt được).
- **Quadruped sâu:** `quadrupedBonusClips` — tặng kèm walking + running; nếu
  Meshy không tạo được 1 trong 2 thì URL tương ứng rỗng nhưng task vẫn thành
  công (đã nối vào export GLB: bonus fail → ghi chú rõ trong kết quả xuất).
  Animation quadruped dùng được trên mọi rig quadruped bất kể tên loài.
- **Smart Rig (Beta) — giới hạn rõ:** `SMART_RIG_LIMITS` + validator —
  KHÔNG dùng được animation library (cả preset lẫn Text-to-Motion), chỉ tải
  xuống dạng GLB; trang chặn nút Phát/Thêm/T2M khi rig là Smart Rig và hiện
  banner cảnh báo ở Bước 4; muốn animate phải export sang DCC.
- **MeshyRig — nghiên cứu (công bố 27/10/2026):** mục kiến thức ghi rõ đây là
  nghiên cứu, chưa phải sản phẩm thương mại — agent-driven dùng
  vision-language model, 3 cấp (template → skeleton primitives đặt bone
  trực tiếp → custom algorithm viết code trong sandbox); cấu trúc cuộn dùng
  geodesic dọc bề mặt thay vì đường thẳng; skinning tính độ dày cục bộ +
  vật cản hình học. Demo đo được trong trang: ống cuộn helix (R=0.1 m,
  bước 0.02 m) — đường thẳng 0.020 m vs geodesic 0.629 m, gấp 31,4×.
- **Chẩn đoán & khắc phục:** 4 lỗi với triệu chứng + nguyên nhân + cách sửa,
  mỗi lỗi gắn nút kiểm tra trong trang (vật thể dính như 1 khối / lơ lửng
  có tự sửa bằng auto-fix / mesh rách ở khớp / đặt rig point sai kèm preview
  đi bộ 2 giây; sai 2 lần thì sửa mesh, đừng đặt lại point trên mesh hỏng).
  `diagnoseCharacter` map số đo thật (extraMeshes, flareRatio, chân Y=0,
  tris, unweighted, maxDev, mapping, testRigPoses) → lỗi áp dụng.
- **So sánh 5 công cụ** (`COMPARE_TABLE`, render từ dữ liệu): Meshy /
  AccuRIG / Mixamo / Rigify / Auto-Rig Pro trên 7 mặt — Meshy thắng
  cloud/tự động, quadruped, template, thư viện; Mixamo thắng miễn phí +
  thư viện; Auto-Rig Pro thắng chỉnh sâu + production/facial; Rigify thắng
  chỉnh sâu + production.
- Test bổ sung 3: 297 PASS / 0 FAIL (63 check mới: mã lỗi 400/422/429,
  Rigging Check API 400/401/402/403/404/429, finger full/partial/block,
  quadruped bonus URL rỗng, Smart Rig từ chối, geodesic 31,4×, chẩn đoán
  4 lỗi, so sánh 5 công cụ).

## Bổ sung 4 — ví dụ tốt/xấu + Transform + Marker (theo ảnh chụp giao diện Meshy thật, nhân vật Orc đội mũ giáp có sừng, bước Áp rig) (2026-11-30 ~06:4x)

- **Ví dụ tốt / xấu (Bước 1):** 2 silhouette vẽ bằng canvas + danh sách đặc
  điểm. TỐT: không áo, quần ngắn, tay dang A/T-pose, ngón mở tách khỏi thân.
  XẤU: áo choàng trùm kín đầu–chân, tay chắp trước bụng. `evaluatePoseQuality`
  tự đánh giá file import theo 4 tiêu chí đo được (khoảng trống tay–thân ở
  lát cắt khuỷu ≥3 cụm; ngón tay tách nhau; chân tách + hem/torso < 1.0;
  không chắp tay trước bụng) → verdict good/mixed/bad (100/50/0) + cách sửa
  từng tiêu chí. Đo trên pose tổng hợp: tốt 100 điểm, xấu 0 điểm.
- **Bước 2A — Căn chỉnh (Transform) thật:** xoay Y preset 0/90/180/-90 +
  thanh trượt tinh chỉnh ±180°, xoay X/Z ±30°, Offset X/Y (chỉ humanoid),
  Height mặc định 1.7 m (quadruped giữ nguyên kích thước gốc). Áp dụng bake
  vào geometry (T·R·S), xem trước trực tiếp trong viewport kèm bóng
  silhouette mờ dưới chân. Kiểm tra 3 điều kiện (giữa Origin, mặt +Z, chân
  Y=0) rồi mới mở nút "Tiếp theo". Cảnh báo Orc: `detectOrcArmor` phát hiện
  sừng mũ (đỉnh > 0.92H lệch trục) + gai giáp vai → cảnh báo nhầm khớp
  vai/cổ + gợi ý tách giáp vai, gắn lại bằng tay trong Blender sau khi rig.
- **Bước 2B — Đặt Marker thật:** 7 nhóm = 5 cặp + 2 điểm giữa = 12 marker,
  màu đúng Meshy (vai vàng #FFD400, khuỷu xanh lá #00C853, cổ tay hồng
  #FF4081, háng cam #FF6D00, cằm xanh dương #2962FF; gối tím + cổ chân cyan
  là màu trang tự gán). AI tự đặt (cổ tay/khuỷu đo từ hình học thật, còn lại
  snap về đỉnh gần nhất ≤ 0.15 m), kéo-thả marker trên viewport (overlay 2D
  + raycast mặt phẳng vuông góc camera), Symmetry mặc định (kéo 1 bên,
  bên kia gương theo). Hướng dẫn giải phẫu từng marker (khuỷu = nếp gấp,
  vai = tiếp giáp tay–thân bỏ qua giáp vai, cằm = ngay dưới cằm không bị mũ
  che). Nút "Xem trước đi bộ" (tự rig nhanh nếu chưa rig, phát 2 giây).
  Lỗi "Marker nằm ngoài mô hình" (> 0.05 m) → đặt lại tất cả. Quy tắc dừng
  sau 2 lần thất bại: lần 2 vẫn tệ → khóa nút đặt marker, hướng về sửa mesh
  (Remesh/tách phụ kiện/A/T-pose). Marker hợp lệ được áp vào khớp rig
  (`applyMarkerAdjustments` — tìm khớp theo keyword + bên, gán vị trí).
- **Chẩn đoán rig 5 lỗi:** vai/hông sụp (tư thế không chuẩn — tạo lại
  A/T-pose, pose khóa thì không sửa được); một bên tốt một bên rách (mất cân
  đối — thêm "symmetrical" khi tạo model); mesh rách ở khớp (topology —
  Remesh ≤300.000/≤150.000 quad, vẫn lỗi thì retopology Blender); áo/vũ khí
  dính 1 khối (dính thân — prompt tách biệt / tách geometry); chạy trên/dưới
  sàn (root bone sai — chỉnh lại Center/Face forward/Feet on Ground ở
  Transform). Đo được: đối xứng trái/phải (`measureSymmetry`, lệch > 0.15),
  tư thế A/T-pose (`detectPoseStandard`, lát cắt khuỷu + tay không buông
  dưới 0.5H).
- **Ghi chú Animate:** preset tự co giãn theo tỉ lệ Orc; Text-to-Motion
  tiếng Việt hoặc tiếng Anh ≤ 400 ký tự; quadruped chỉ đi bộ; KHÔNG có
  facial rig (nhíu mày/gầm gừ → export Blender/Maya làm blendshape).
- Test bổ sung 4: 354 PASS / 0 FAIL (57 check mới). 3 lỗi thật tìm ra và
  sửa: (1) `checkGroundAndOrigin` trả `feetY` không phải `feetMinY` — check
  chân luôn pass; (2) gom cụm đầu ngón 2D chiếu làm ngón xẹp → đổi sang gom
  3D (eps 0.008 m); (3) dữ liệu mitten tổng hợp quá thưa (69 điểm đầu ngón)
  → tăng lên 900 điểm cho đúng mật độ tay thật.

## Giới hạn trung thực

- Trang là pipeline Meshy tái hiện trong trình duyệt, không phải Meshy.ai thật.
- Không Text-to-3D/Image-to-3D thật, không gọi API Meshy (cần key + credit),
  không hỏi key trong chat.
- Không xuất FBX/USDZ trong trình duyệt (chỉ GLB + BVH + script Blender).
- Không facial rig. Smart Rig là Beta. Chưa thử trên điện thoại thật.
- Clip procedural — không phải mocap thật; Text-to-Motion trong trang là
  tổng hợp theo luật + Motion Matching, không phải model Meshy.
- Giá Animation/action (1 credit) là giả định cho máy tính — phân tích chỉ
  nói "tính riêng từng action", không ghi số; xem bảng giá Meshy hiện tại.
- 2 xương còn lại của MeshyRig v1 (24 − 22 lõi) không được đặt tên trong tài
  liệu công khai — ghi rõ là chưa xác minh.
- Bệ hẹp 1 chiều (ván dài) có thể không phát hiện bằng kiểm tra bệ.
- File Meshy_AI_nhanvat2_20261128_texture.glb KHÔNG có trên máy — chưa thử
  file Meshy thật.
- MeshyRig là nghiên cứu (27/10/2026), chưa phải sản phẩm thương mại — demo
  geodesic trong trang chỉ minh hoạ nguyên lý, không phải thuật toán Meshy thật.
- Smart Rig (Beta) không dùng được animation library (preset + Text-to-Motion),
  chỉ tải xuống dạng GLB — muốn animate phải export sang DCC.
- Màu marker gối (tím) + cổ chân (cyan) là màu trang tự gán — Meshy chỉ
  công khai màu 5 nhóm đầu trong ảnh chụp giao diện; kéo-thả marker là
  overlay 2D trên viewport (không phải gizmo 3D thật).

## Mở rộng tối đa (2026-11-30, 12 mục)

1. **Trình tạo nhân vật mẫu mở rộng** (`js/meshy-generator.js`): 6 loài
   (Người/Orc/Elf/Robot/Mèo/Sói) + tham số chiều cao, tỉ lệ đầu, màu áo,
   phụ kiện (sừng/tai dài/tai nhọn/đuôi/gai vai/nanh/ăng-ten/đèn ngực),
   tư thế A/T/thả lỏng. Orc vai rộng hơn người, tay xoay theo góc pose.
   Sinh vật Smart Rig: nhện 8 chân (ước 30 xương), chim, rồng.
2. **Auto Pipeline** (1 bấm, 7 bước): Rigging Check → remesh nếu cần →
   Auto-Rig → 3 preset → Text-to-Motion → xuất GLB → tổng kết credit.
   Thanh loading + hủy dừng sạch sau bước hiện tại. Tổng credit ước tính
   ghi rõ theo giá API mô phỏng.
3. **Remesh thật** (`js/meshy-remesh.js`, vertex clustering + tìm cell
   size sát target nhất): slider 5.000–300.000 (cap 150.000 nếu quad).
   Đo: NeckFix thật 50.000 → 20.148 tris (target 25.000), giữ silhouette
   98,6%, bbox lệch < 5%. Từ chối remesh sau khi rig (phá skin).
4. **Texture mở rộng** (`js/meshy-texture.js`): vẽ texture procedural
   (màu nền/chi tiết vải-vảy-kim loại-trơn/biến thiên roughness, kênh
   alpha = roughness map), gán lên model; UV islands (union-find) +
   heatmap chồng lấn UV (ô đỏ = nhiều triangle chồng).
5. **API code generator** (`js/meshy-codegen.js`): sinh curl/Python/JS
   chạy được theo ĐÚNG cấu hình đã chọn (template/fingers/height,
   action_ids, prompt/mode/duration) + nút copy. Trang KHÔNG BAO GIỜ
   hỏi/lưu API key — code dùng placeholder `MESHY_API_KEY` + cảnh báo.
6. **Credit optimizer + ngân sách tháng** (`js/meshy-optimizer.js`):
   so sánh 3 phương án (API đầy đủ / web-first / Swift prototype) +
   theo dõi Free 100 credit/tháng (cảnh báo ≥80%, vượt → báo số thiếu).
   Ví dụ đo: 2 char × 3 action + 1 Prime → API 28, web-first 16
   (rẻ nhất), tiết kiệm 12.
7. **Thư viện animation đầy đủ:** 5 category + subcategory + tìm kiếm
   theo tên + lọc rig_type/thời lượng + yêu thích (★, trong phiên) +
   hàng đợi tối đa 10 action kèm tổng credit. 82 preset
   (81 biped + 1 quadruped Meshy) + 5 clip quadruped extra của clone.
8. **Quadruped mở rộng:** preset loài chó/mèo/sói/ngựa (tỉ lệ thân scale
   theo chiều cao thật của model) + trot/gallop/idle/sit procedural.
   GHI RÕ: Meshy thật chỉ có walking cho quadruped — trot/gallop/idle/
   sit/run là extra của clone. Trot đo được: cặp chân chéo đồng pha.
9. **Smart Rig creature:** nhện/chim/rồng → skeleton best-effort +
   CHỈ xuất GLB (BVH/Blender script bị từ chối rõ ràng) + ghi rõ KHÔNG
   có animation library (preset + Text-to-Motion).
10. **So sánh 3 template** (meshyrig/mixamo/ue5_mannequin) trên cùng 1
    model: đo lại Bone Heat + Test Rig cho từng template bằng hàm pure
    (không đụng scene — bind thật thay mesh nên không chạy 3 lần được).
    Bảng: số xương, Test Rig, mapping, đơn vị cm/m. Ghi rõ template chỉ
    đổi tên xương + đơn vị nên Test Rig thường bằng nhau.
11. **Blend 2 preset** (`js/meshy-blend.js`): trượt trọng số 0–100%,
    đo độ lệch góc khớp tối đa so với 2 clip gốc (w=0 → bằng A đúng 0°,
    seam giữ 0). **Lịch sử task trong phiên**
    (`createTaskHistoryLog`): mọi task_id, trạng thái, credit đã dùng +
    tải log JSON.
12. **Cầu nối video-mocap:** tái dùng `extractFromVideoFile` +
    `landmarksToClip` của repo (MediaPipe, fps 5, model lite) → clip
    thật (không procedural) áp lên rig Meshy, thêm vào danh sách ghép.
    **Demo MeshyRig mở rộng** (`js/meshy-thickness.js`): skin theo độ
    dày cục bộ — bụng dày r=0.15 vs chân mỏng r=0.03.

- Test mở rộng: 431 PASS / 0 FAIL (77 check mới). 4 lỗi thật tìm ra và
  sửa: (1) `FREE_PLAN.monthlyCredits` không tồn tại (đúng là
  `creditsPerMonth`) — optimizer + Auto Pipeline tính NaN; (2) key giá
  T2M là `text2motionPrime/Swift` (có số 2), optimizer/controller viết
  `textToMotionPrime/Swift` → NaN; (3) `priceItem` dùng `count || 1`
  nên count=0 vẫn tính 1 task (thừa 3 credit) → đổi `?? 1`;
  (4) `thicknessSkinDemo` lặp mảng positions flat như mảng triple
  (total 1200 thay vì 400, mọi khoảng cách NaN) → lặp theo đỉnh;
  cộng (5) decimator dừng ở 7.744 tris thay vì sát target 25.000 →
  tìm cell size sát target nhất (nay 20.148, giữ silhouette 98,6%).

## Giới hạn trung thực (bổ sung cho mở rộng)

- Nhân vật mẫu/sinh vật là procedural (primitives), không phải
  Text-to-3D/Image-to-3D của Meshy thật.
- Remesh là vertex clustering (gần đúng), không phải thuật toán remesh
  của Meshy; UV cũ bị bỏ khi remesh (vertex remap).
- Code generator sinh code theo tài liệu API công khai — chưa chạy thật
  (cần key + credit Meshy thật); trang không hỏi/lưu key.
- Quadruped trot/gallop/idle/sit/run là extra của clone, KHÔNG phải
  preset Meshy (Meshy thật chỉ có walking cho quadruped).
- So sánh template: Test Rig thường bằng nhau vì template chỉ đổi tên
  xương + đơn vị — bảng ghi rõ, không bịa số khác nhau.
- Blend là nội suy tuyến tính giữa 2 clip procedural, không phải
  blending của engine animation thật.
- Video-mocap dùng MediaPipe (người thật) — chibi vs người thật vẫn
  lệch tỉ lệ; similarity thấp là giới hạn của mesh.
- Demo thickness/geodesic minh hoạ nguyên lý nghiên cứu MeshyRig,
  không phải thuật toán Meshy thật.

## Lỗi thật tìm ra ở kiểm chứng trình duyệt (2026-11-30, probe3c)

- **BUG NGHIÊM TRỌNG — `Prog.snapshot is not a function`:** mọi nút dài
  (Remesh, Auto-Rig, Auto Pipeline, Video-mocap...) đều chết ngay ở
  `Prog.start()` vì `Prog.paint()`/`finish()` trong controller gọi
  `this.tracker.snapshot()` nhưng `createProgressTracker` trong
  `js/meshy-progress.js` KHÔNG có method `snapshot()` (chỉ có getter
  `percent/elapsedSec/etaSec/currentLabel/step`). Hậu quả: progress bar
  kẹt 0%, không có result text, promise reject không catch — probe chờ
  timeout (Remesh 180s, Auto Pipeline 300s, Quad Rig 241s) trong khi tab
  idle 0% CPU. Node test không bắt được vì không chạy controller; probe
  cũ cũng không bắt được vì chưa bao giờ bấm được nút nào (CDN/WebGL).
  SỬA: thêm `snapshot()` vào tracker (trả `{pct, stepIndex, stepLabel,
  elapsedSec, elapsedText, etaText}` — etaText là duration trần, không
  có tiền tố "còn ~" vì bar tự thêm) + 4 check Node mới. Test sau sửa:
  435 PASS / 0 FAIL.
- **Tối ưu remesh (phòng ngừa, đo được ở Node):** decimator dùng key
  string template (`"ix,iy,iz"`) → key số nguyên (`ix + iy*nx +
  iz*nx*ny`, fallback string khi lưới quá lớn); Hausdorff cap 1.500 mẫu
  (từ ~5.400); attempts 24 → 16. Node: 2.515 ms → ~700–1.000 ms, cùng
  kết quả (50.000 → 20.148 tris, retention 98,8% vs 98,6% trước).
  Thời gian remesh trong trình duyệt thật vẫn CHƯA đo được (lần chạy
  trước bị lỗi Prog chặn trước khi remesh chạy) — đo lại ở probe sau sửa.
- **Chẩn đoán probe (ghi lại để lần sau không mất công):** (1) probe2
  sai ưu tiên toán tử trong waitFor (`text || ''.includes(x) ? a : b`
  parse thành `text || (''.includes(x) ? a : b)`) → mọi wait trả ngay
  với text cũ; (2) Chrome headless trong VM: một số request jsdelivr
  `ERR_TUNNEL_CONNECTION_FAILED` → intercept CDN bằng CDP Fetch, trả
  file local tải bằng curl; (3) `--disable-gpu` làm
  `new THREE.WebGLRenderer()` throw → cả module chết → bật SwiftShader
  (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`);
  (4) waitFor import phải xóa text kết quả cũ trước (stale text khớp
  ngay); (5) runtime restart xóa /tmp — probe + vendor phải tái tạo.

## Lỗi thật tìm ra ở kiểm chứng trình duyệt, đợt 2 (2026-11-30, probe3d)

- **BUG rig-type 'humanoid' vs 'biped':** trang lưu `S.rigType =
  'humanoid'` cho rig người, nhưng validator API nói 'biped' — mọi preset
  biped bị từ chối `rig_type_mismatch`, Text-to-Motion cũng vậy. Hậu quả
  đo được: Auto Pipeline rig xong 64 xương, Test Rig 85/100 trong 6,0s
  nhưng thêm được 0 preset, T2M +0 clip, Export THẤT BẠI (validation);
  hàng đợi bấm 60 lần vẫn 0 clip. SỬA: thêm `normalizeRigType()` trong
  `js/meshy-cloud.js` ('humanoid' → 'biped') dùng ở `includeFingers`,
  `validateTextToMotion`, `validateAnimationApi` + 5 check Node mới
  (humanoid chấp nhận biped/T2M, vẫn từ chối quadruped). Test sau sửa:
  439 PASS / 0 FAIL.
- **BUG video-mocap destructure:** `doVideoMocap` truyền cả object
  `{frames, report}` từ `extractFromVideoFile` vào `landmarksToClip`
  → lỗi `Cannot read properties of undefined (reading 'time')` ở
  `usedFrames[0].time` (log trang 01:14:24). SỬA: destructure
  `const { frames, report } = await extractFromVideoFile(...)` trong
  controller + guard `Array.isArray` trong `js/mediapipe-map.js`
  (module dùng chung — chỉ thêm 1 check, không đổi hành vi với input
  đúng) để lần sau lỗi hiện rõ cách sửa + 2 check Node mới. Test sau
  sửa: 441 PASS / 0 FAIL; suite videomocap-autogen 52/0 + expanded
  39/0 không đổi.
- **BUG hiển thị progress video:** `detail` của `onProgress` là object
  `{sampled, total, withPose, ...}` nhưng controller nội suy thẳng vào
  chuỗi → label hiện "[object Object]" (thấy ở ảnh 390px). SỬA: format
  thành `khung sampled/total · có pose withPose`.
- **BUG hiển thị bảng so sánh template:** cột "Đơn vị" in chiều cao
  16 chữ số thập phân (`100.26007874985225 cm`). SỬA: đổi tiêu đề thành
  "Chiều cao file", làm tròn 1 chữ số (`100.3 cm` / `1.0 m`).
- **Tối ưu remesh (đo Node):** key số nguyên thay cho string template,
  Hausdorff cap 1.500 mẫu, attempts 24 → 16: 2.515 ms → ~700–1.000 ms,
  cùng kết quả (50.000 → 20.148 tris, retention 98,8%).
- Số đo trình duyệt thật sau sửa Prog (probe3d, trước các sửa đợt 2):
  Remesh 1,69s (50.000 → 20.148 tris, giữ silhouette 98,8%); Rigging
  Check NOT RIGGABLE (limbs_not_separated — áo choàng che chân, trung
  thực); Quadruped sói 26 xương trong 7,3s, Test Rig 54/100, mapping
  21/23; Smart Rig nhện 31 xương trong 0,9s, Test Rig 67/100, mapping
  4/23 (log trang — text probe đọc là stale); So sánh 3 template
  meshyrig/mixamo/ue5 đều 80/100, mapping 19/19/18; Codegen đúng
  template/key/height; Blend 2 clip melee @50% lệch 0,0° (2 clip gốc
  gần giống nhau — cần kiểm chứng thêm với 2 clip khác nhau);
  Video-mocap 10s chưa xong trong 485s (MediaPipe wasm trên VM tải nặng
  — basicAI từng đo cùng video 609s; lỗi destructure trên mới là lỗi
  thật, tốc độ là giới hạn máy).

## Kiểm thử lại C1 + sửa M3/M4 (2026-11-30 ~08:19–01:52 +07)

Đợt kiểm thử liên tục (docs/TEST-4-PAGES-CONTINUOUS.md) báo C1 Critical
(`tracker.snapshot is not a function` — Auto-Rig/Auto Pipeline chết,
thanh tiến độ đóng băng 0%) trên bản cũ; parent kiểm lại trên đĩa thì
`snapshot()` đã có từ 08:03 + test hồi quy từ 08:16. Đợt này kiểm thử
lại trong trình duyệt thật sau sửa + sửa 2 lỗi Medium M3/M4.

### C1 — HẾT trong trình duyệt thật (probe4m, Chromium headless + CDP + SwiftShader)

- **Auto-Rig NeckFix:** thanh tiến độ lấy mẫu thật 25% (0,1s) → 63%
  (5,3s) → 100% (13,5s) — chạy % thật, KHÔNG đóng băng 0%. Rig xong
  trong 12,4s: Humanoid Standard 64, 64 xương, 39.753 đỉnh, 0 đỉnh chưa
  gán, Bind Bone Heat 5.484 ms, mapping 19/23, Test Rig 80/100 PASS,
  14/14 pose. 0 console error.
- **Auto Pipeline NeckFix:** 29% (0,1s) → 71% (27,4s) → 100% (29,6s).
  Xong trong 29,7s: Rigging Check NOT RIGGABLE (limbs_not_separated,
  trung thực) · Remesh không cần · Auto-Rig 64 xương Test Rig 80/100
  trong 13,9s · Animation +3 preset (3/10) · Text-to-Motion prime +0
  clip (xem bug `a.clip` dưới — bản trang lúc probe chạy chưa có sửa)
  · Export 1 file GLB, 3 clip, 3,16 MB, 19 credit ước tính. File tải về
  `meshy-pipeline-nhanvat2_NeckFix.glb` 3.313.800 B.
- **Soidown quadruped:** Auto-Rig xong 11,4s, 26 xương, loài Sói, Test
  Rig 54/100 FAIL (trung thực — quadruped chấm thấp hơn), mapping 21/23.
  Lưu ý: lần lấy mẫu % của lượt này không có giá trị (probe không xóa
  text kết quả cũ trong `#mp-step3-result` nên `sampleProgress` trả về
  ngay — lỗi của probe, không phải của trang; thanh tiến độ đã chứng
  minh chạy đúng ở 2 lượt trên, cùng 1 đường code `Prog`).
- Ảnh chụp 390px + 1919px (shot4-*.png): soidown + overlay rig cyan,
  badge "Đã rig: 26 xương · Test Rig 54/100", không nút chồng.
- Lưu ý: probe3e trước đó (chạy 01:17–08:19) cũng đã chứng minh C1 hết
  (Auto Pipeline 17,9s + GLB 1.302.116 B) nhưng KẸT ở bước video-mocap:
  extraction dừng ở khung 24/51 từ ~01:19 đến 08:19 không tiến thêm —
  probe bị kill để dọn; **video-mocap bridge vẫn chưa kiểm chứng xong
  trong trình duyệt** (mục mở, không thuộc đợt này).

### M3 — Text-to-Motion cắt đúng thời lượng yêu cầu (đã sửa + kiểm chứng)

- Vấn đề: kế hoạch thô = sum(clip.duration / speed). Câu "đi bộ rồi vẫy
  tay" cho kế hoạch 7,17s trong khi user yêu cầu 3s; trang in cả 2 số
  mà không cắt, không nói clip thực tế dài bao nhiêu.
- Sửa (`js/meshy-text2motion.js` + controller): `fitPlanToDuration`
  cắt từ cuối — giữ nguyên action vừa, rút ngắn action cuối cho vừa
  khít, bỏ phần còn lại (ghi rõ tên action bị bỏ); kế hoạch ngắn hơn
  yêu cầu thì giữ nguyên, không kéo dài giả. Controller dùng
  `fittedDuration` làm duration thật của preset/clip đã sinh và in:
  kế hoạch gốc → đã cắt còn bao nhiêu → tổng clip thực tế đã tạo +
  khớp/không khớp yêu cầu.
- Kiểm chứng Node (test mới): fit 7,17s → đúng 3,0s (walk 1,2 + wave
  1,8); fit → 1s thì walk rút còn 1,0 + wave bị bỏ; kế hoạch 0,6s giữ
  nguyên, không trim.
- Kiểm chứng trình duyệt thật (probe4t, sau sửa): T2M Prime "đi bộ rồi
  vẫy tay" @3s → "Kế hoạch gốc 7.2s dài hơn yêu cầu 3s — đã cắt còn
  3.0s", "Đã thêm 2 clip: Đi bộ (T2M prime), Vẫy tay (T2M prime)",
  "Clip thực tế đã tạo: tổng 3.0s — khớp yêu cầu ✓". Merge list:
  1. Đi bộ 1,2s · 2. Vẫy tay 1,8s · Tổng 2/10 preset · 3,0s.
  Bấm lại cùng câu → 0 clip, báo đúng "(2 clip trùng đã có — bỏ qua)",
  merge list giữ nguyên 2 clip.
- **BUG thật tìm ra nhờ probe (không nằm trong M3): `a.clip` thiếu.**
  `synthesizeMotionPlan` chỉ trả `clipId/clipName/duration` mà KHÔNG
  trả object `clip`; controller kiểm `if (!a.clip) continue` nên
  **Text-to-Motion LUÔN thêm 0 clip — từ trước tới giờ** (probe3d/3e
  đều ghi "+0 clip" mà không ai để ý). Đã sửa: plan action mang theo
  `clip` + test hồi quy Node (action nào cũng có `clip.id ===
  clipId`). Đã sửa thêm text fallback gây hiểu lầm: trước đây khi 0
  clip được thêm, trang luôn in "(trùng clip đã có — bỏ qua)" dù merge
  list đang trống — giờ đếm `dupSkipped` thật và chỉ báo trùng khi
  đúng là trùng.

### M4 — UV overlap 100% → 0,0% thật (đã sửa + đối chiếu + kiểm chứng)

- Vấn đề: Texture check báo "UV overlap (ước lượng): 100%" trên file
  thật có texture. Bộ ước lượng cũ đếm số đỉnh rơi vào mỗi ô lưới
  16×16, ô nào >3 đỉnh thì tính là chồng — trên mesh dày (39.753 đỉnh
  / 256 ô ≈ 155 đỉnh/ô) MỌI ô đều vượt ngưỡng → luôn 100%. Nó đo mật
  độ mesh, không đo overlap.
- Sửa lần 1 (sai — đã đối chiếu và bắt được): rasterize triangle lên
  lưới 64×64, ô bị ≥2 vùng 3D khác nhau phủ thì tính là chồng, cộng
  fallback "tam giác nhỏ hơn ô thì vote theo centroid". Kết quả 71,5%
  trên NeckFix — vẫn sai. Đối chiếu độc lập chứng minh sai: diện tích
  phủ raster ở lưới 256×256 = 0,509 = đúng diện tích UV cộng dồn 0,509
  → overlap diện tích thật = 0,000. Lỗi là ở fallback centroid: tam
  giác chỉ "ở gần" cùng 1 ô cũng bị tính là chồng.
- Sửa lần 2 (bản cuối, `js/meshy-texture.js`): số headline đo bằng
  DIỆN TÍCH — `overlapPct = 100 × max(0, 1 − diện tích phủ / diện
  tích UV cộng dồn)`, diện tích phủ raster bằng lấy mẫu tâm ô ở lưới
  256×256, diện tích cộng dồn tính chính xác từ `analyzeUVIslands`.
  Heatmap theo ô chỉ dùng vote point-in-triangle chính xác (KHÔNG còn
  fallback centroid); tam giác nhỏ hơn ô mà không phủ tâm ô nào thì
  không vote — hàm trả `votedTris/triCount` để biết lưới phân giải
  được bao nhiêu mesh. Giao diện ghi rõ phương pháp + độ phủ đo bên
  cạnh con số, và lưu ý mirroring (tay/chân đối xứng dùng chung vùng
  UV là chủ đích, không nhất thiết là lỗi).
- 2 bug phụ tìm ra khi sửa (đều có test hồi quy):
  1. `wrap01(1) = 0`: UV = 1,0 (mép không gian UV) bị wrap thành 0 →
     quad phủ [0,1] sụp thành đường thẳng thoái hóa, không vote → diện
     tích phủ 0 → overlap 100% giả. Sửa: chỉ wrap phần lẻ (1,5 → 0,5),
     số nguyên > 0 giữ ở 1.
  2. `pointInTri` strict (`> 1e-7`): thu nhỏ mọi tam giác một chút, ở
     lưới mịn diện tích phủ thiếu → 2,28% overlap giả trên file sạch.
     Đã hoàn lại inclusive (`>= -1e-9`) — diện tích phủ lại đúng
     0,509. Tác dụng phụ chỉ ở heatmap: 2 tam giác của 1 quad cùng
     nhận tâm ô nằm đúng trên đường chéo chung của chúng → vài % ô bị
     gắn cờ oan trên dữ liệu tổng hợp (test nới thành < 5% + ghi rõ
     lý do); trên file thật chỉ 0,01%.
- Kiểm chứng Node: quad UV riêng → 0%; 2 quad chồng hoàn toàn (cùng
  1 ô UV) → 50% diện tích + >90% ô heatmap; không có positions thì
  overlap diện tích vẫn 50% (phương pháp island); file thật NeckFix
  (lưới 256, 24.801/50.000 triangle tham gia đo) → overlap 0,0%,
  union 0,509 = summed 0,509.
- Kiểm chứng trình duyệt thật (probe4m): Texture check **ĐẠT 100/100**
  (trước đây 50/100) — UV coverage 100%, overlap 0,0%, 1 texture
  1024px; ghi rõ phương pháp + mirroring ngay dưới con số (1,2s).
  UV analysis: 1.228 islands, coverage 50,9%, Overlap 0,0% (phủ
  0,509/cộng dồn 0,509, lưới 256×256), heatmap 4/33.375 ô đỏ (2,5s).
- Test Node trang này sau đợt sửa: **453 PASS / 0 FAIL** (thêm 12
  check M3/M4 + 1 check hồi quy `a.clip`).
- **Toàn cây sau đợt sửa: 49 suite, 4.342 PASS / 0 FAIL, 0 suite thiếu
  dòng tổng kết** (chạy `node test/test-*.js` từng suite, chỉ cộng dòng
  tổng kết cuối mỗi suite; lưu ý: vòng chạy đầu bị sai mẫu grep nên
  3 suite basicaccurig báo NO-SUMMARY oan — đã sửa mẫu và chạy lại).

## Thiết kế lại bố cục (2026-11-30) — grid 3 cột, viewer trong luồng

- Lý do: ảnh user gửi (mockup Gemini) cho thấy viewer 3D nổi đè lên các
  panel, cột phải tràn khỏi mép màn hình, nhiều panel trùng nhau, chữ lỗi.
  Kiểm tra code thật: các chuỗi lỗi trong ảnh ("7 colorre", "sackyse",
  "60F / F:X") và các panel trùng (Bước 2A/2B/5 ×2, "Polygon optimization"
  ×2, "Material" ×3) KHÔNG có trong code — ảnh là mockup, không phải chụp
  trang thật. Trang thật trước đây là 1 cột hẹp (max-width 1100px), không
  có lỗi đè nhau nhưng không giống dashboard Meshy và bảng rộng vẫn có thể
  tràn ở màn hẹp.
- Đổi (chỉ `tools/meshy-pipeline.html` + `css/meshy-pipeline.css`, KHÔNG
  sửa JS, KHÔNG đổi id/handler/nút nào):
  - `.mp-grid` 3 cột `repeat(3, minmax(0,1fr))`: trái Bước 1/1B/2, giữa
    viewer + log, phải Bước 2A/2B/3/4/5; trang width 100%, bỏ cap 1100px.
    ≤1279px: 2 cột, viewer chiếm trọn hàng trên. ≤767px (390 portrait):
    1 cột xếp chồng, viewer trong luồng sau nhóm Bước 1.
  - Viewer trong luồng: `.mp-viewport` dùng `aspect-ratio: 4/3` (16/9 ở
    2 cột) thay vì `height: 420px` cố định; canvas lấp đầy ô; nút Phát/
    Dừng + progress + log nằm dưới canvas trong cùng panel; stage
    `position: static` — không absolute/fixed, không modal tự mở.
  - Chống tràn: `box-sizing: border-box` toàn trang, `min-width: 0` trên
    mọi cột/panel/form, bảng `.mp-table` cuộn ngang trong panel của nó,
    label trong form được `flex-wrap: wrap` (lỗi thật tìm ra: hàng "Xoay
    Y" của Bước 2A không wrap nên tràn 31px ở 390px và 39px ở 768px —
    đã sửa bằng cách cho label + preset wrap và slider co giãn).
  - Dòng "Gói Free: 100 credit / tháng" nay chỉ còn đúng 1 lần (hàng
    trong bảng credit); ghi chú ở máy tính credit đã bỏ số lặp. Dòng kết
    quả ngân sách do JS sinh ("Ngân sách tháng (Free 100 credit)...")
    vẫn giữ — đó là số liệu tính được, không phải nhãn trùng, và có test
    Node giữ nguyên kỳ vọng (`opt: rẻ nhất vừa gói Free 100`).
  - Tracking Log giữ `max-height: 220px` + `overflow: auto` trong luồng.
- Kiểm chứng trình duyệt thật (headless Chromium, bằng chứng ở
  `~/workspace/meshy-redesign-test/` — NGOÀI repo): **26/26 PASS, 0
  console error** — 390/768/1280/1919px đều không tràn ngang
  (`scrollWidth == innerWidth`), 139 nút kiểm tra không nút nào chồng
  nhau, 14 section id mỗi cái đúng 1 lần, viewer không che panel nào,
  canvas lấp đầy ô viewer, log có max-height + thanh cuộn riêng. Tạo
  nhân vật mẫu Orc ở 1280px: render được (canvas 379×284).
- Test Node sau thiết kế lại: **453 PASS / 0 FAIL** (không đổi kỳ vọng —
  test này không kiểm tra DOM, chỉ kiểm tra module thuần).
- Giới hạn còn lại: bảng nhiều cột (so sánh 6 cột, bảng Rig) cuộn ngang
  trong panel ở màn hẹp — nội dung xem được hết nhưng phải vuốt ngang
  trong panel; cột giữa ngắn hơn 2 cột bên nên có khoảng trống dưới
  viewer ở desktop (cố ý, `align-items: start`); trang 1 cột ở 390px
  rất dài (~32.700px) — là bản chất của trang nhiều nội dung; chưa thử
  trên điện thoại thật.
