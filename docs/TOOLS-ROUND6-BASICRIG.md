# Basic Rig — trang rig/animation kiểu Blender (vòng 6, mới)

Trang mới `tools/basicrig.html` — wizard 6 bước rig + animation ngay trong trình duyệt,
kiểu Blender (Rigify / Parent Armature Deform / Weight Paint / Pose Mode / Graph Editor),
cộng nút **Auto Gen** 1 bấm chạy hết 6 bước. Trang độc lập, không sửa code cũ của
Animation tool; chỉ dùng lại các module ổn định đã push.

## File

| File | Vai trò |
|---|---|
| `tools/basicrig.html` | Trang: header (Import + Auto Gen), viewport + playback bar, 6 panel bước, panel log Auto Gen |
| `css/basicrig.css` | Grid 2 cột desktop, 1 cột ≤ 900 px; mọi control trong normal flow (flex-wrap), không absolute |
| `js/basicrig.js` | Toàn bộ logic trang: import, prepare, rig, bind, paint, pose/clip, export, Auto Gen |
| `js/basicrig-ik.js` | Two-bone IK solver (pure) |
| `js/basicrig-weights.js` | Bone Heat tự viết (pure) + `boneHeatWeightsChunked` (theo lô, hủy được) |
| `js/basicrig-progress.js` | Toán tiến độ pure: `%` theo bước, ETA từ tốc độ thật, format thời gian |
| `js/basicrig-keys.js` | Keyframe + nội suy linear/smooth/step (pure) |
| `js/basicrig-prepare.js` | Bake check, topology, phân loại T/A-Pose (pure) |
| `test/test-basicrig.js` + `.json` | 90 check Node, chạy ×2 |
| `index.html` | +1 thẻ link tới `tools/basicrig.html` trong mục "Tất cả công cụ" (plain text, không `data-i18n`; tiêu đề vẫn ghi 13 cho tới khi đồng bộ i18n) |

Module dùng lại (chỉ đọc, không sửa): `js/rig.js` (`generateRig`, `skinWeights`),
`js/import.js` (`loadCharacterFile`), `js/neck-autofix.js` (`computeNeckAutofix`),
`js/testrig-measure.js` + `js/testrig.js` (đo + chấm Test Rig), `js/packs.js`
(5 gói / 81 clip procedural), `js/mapping.js` (`autoMap`), `js/mocap-bvh.js`
(`parseBVH`, `fuzzyBoneToRole`). Không import file Auto Rig đang làm dở
(`js/auto-rig-bind.js`, `js/auto-weights.js`); Bone Heat ở đây tự viết lại.

## 6 bước

### Bước 1 — Chuẩn bị mô hình
- Import GLB/FBX qua `loadCharacterFile` (file mesh-only được bake transform vào
  geometry: scale → 1, rotation → 0; file đã rig giữ nguyên skeleton, không bake
  để khỏi phá bind). Báo số đo trước/sau.
- Kiểm tra cổ: `checkNeckHeadGeometry` trên vị trí rig-space; nếu thiếu, tự sửa
  bằng `computeNeckAutofix` (trụ cổ + đầu, ≥ 50 đỉnh/điểm kiểm tra) rồi tiếp tục,
  không dừng.
- Topology ở khớp: đếm đỉnh quanh khuỷu tay / đầu gối bằng định nghĩa "slab"
  (|y − y_khớp| ≤ 0.04H, ngang ≤ 0.18H) — hình cầu 0.05 m đọc 0 đỉnh trên file
  áo choàng che khớp, nên slab là định nghĩa đúng ở đây.
- Tư thế T/A-Pose: đo góc tay từ vị trí đỉnh; ~90° = T, ~45° = A, khác thì cảnh báo.
  Tay xuôi sát thân (< ~20°) không phân biệt được với thân nên báo trung thực
  `unknown` thay vì đoán.

### Bước 2 — Thiết lập xương (2 cách, như Blender)
- **Rigify-style:** `generateRig('standard64', height)` (64 khớp) hoặc Basic 35 /
  Advanced 133 → marker cam kéo được, X-Axis Mirror (kéo khớp trái thì khớp phải
  mirror theo; có nút tắt) → "Generate" control rig: tạo `THREE.Bone` thật +
  IK cho tay/chân (kéo chấm xanh lá).
- **Thủ công:** Single Bone + Extrude, tự xây phân cấp cột sống → tay chân, thêm
  IK thủ công. IK = two-bone solver tự viết (`js/basicrig-ik.js`): khuỷu/gối gập
  theo pole hint (khuỷu ra sau −z, gối ra trước +z), sai số vị trí bàn tay/bàn
  chân < 1 mm trong tầm với; ngoài tầm thì duỗi thẳng và báo ngoài tầm.
- File đã rig sẵn: giữ nguyên xương gốc, không tạo lại.

### Bước 3 — Liên kết da (Parenting)
- Nút "Parent — Armature Deform / With Automatic Weights", đúng thứ tự Blender
  (mesh trước, armature sau). Bone Heat tự viết: khoảng cách đỉnh → đoạn xương,
  Gaussian falloff (sigma mặc định 0.08×chiều cao), top 4 xương/đỉnh, chuẩn hóa
  tổng = 1, Laplacian 3 vòng. `skinWeights()` của `js/rig.js` làm fallback so sánh
  (chế độ nearest-bone trong select).
- Sau Bind: xoay thử UpperArm 30°, đo da dịch chuyển (CPU skinning với
  `skeleton.boneInverses`), trả về sai số ~0; chạy Test Rig và hiện điểm.

### Bước 4 — Sửa trọng số (Weight Paint)
- Chọn xương → mesh hiện màu trọng số (đỏ = cao, xanh = thấp, qua
  `weightColor`: 1 = đỏ, 0.5 = xanh lá, 0 = xanh dương).
- Tô bằng chuột: Add / Subtract / Smooth, chọn cỡ cọ + độ mạnh; xong chuẩn hóa
  lại tổng = 1 và cập nhật skin đã Bind. Reset = chạy lại Bind (Bone Heat).

### Bước 5 — Tạo Animation
- Pose Mode: chọn control bone, xoay/di chuyển bằng slider; bấm `I` hoặc nút
  "Chèn keyframe" để ghi keyframe tại khung hình hiện tại; timeline + danh sách
  keyframe, nội suy giữa keyframe đầu/cuối.
- Clip sẵn: 81 clip procedural của repo (5 gói; nhãn procedural đầy đủ).
- Nhập BVH: parser `parseBVH` đã ổn định (đã push trong Animation tool); map
  xương BVH → vai trò bằng `fuzzyBoneToRole`; **root motion bỏ qua — clip phát
  tại chỗ**.

### Bước 6 — Tinh chỉnh và xuất
- Graph Editor đơn giản: chọn kiểu nội suy linear / smooth / step cho từng
  keyframe, nút "Smooth tất cả", xem trước.
- Xuất GLB (xương + skin + animation) bằng `GLTFExporter` trên export root tạm
  rồi khôi phục scene.
- **TRUNG THỰC: xuất FBX trong trình duyệt KHÔNG làm được** — ghi rõ trong docs
  và UI; FBX chỉ làm được trong Blender/Unity.

## Nút Auto Gen
Một bấm chạy hết 6 bước: chuẩn bị (tự sửa cổ nếu cần) → Standard 64 → Bind Bone
Heat → Test Rig, nếu < 70 thì thử lại Basic 35 và giữ bản điểm cao hơn → gắn clip
mẫu Idle → sẵn sàng xuất. Báo tiến độ từng bước + số đo trong panel log.

## Kiểm chứng

- Node `test/test-basicrig.js`: **90 PASS / 0 FAIL** (chạy ×2, sau khi thêm
  23 check cho thanh tiến độ).
  - IK: target trong tầm → sai số < 1 mm; ngoài tầm → duỗi thẳng, báo ngoài tầm;
    pole ngược → khuỷu đổi hướng đúng; target trùng root → không NaN.
  - Bone Heat: đỉnh khuỷu tay chia ~50/50 hai xương kề; đỉnh gần xương trên → trọng
    số trội > 0.9; tổng = 1 (lệch < 1e-9); 0 đỉnh chưa gán; tối đa 4 xương/đỉnh;
    mượt hơn nearest-bone qua khuỷu (theo `weightsMaxDiff`).
  - Keyframe: linear 0°→90° giữa = 45°; smooth tại u=0.25 → 14.0625°; step giữ nguyên.
  - Step 1 trên file thật (nhanvat2_NeckFix.glb 39.753 đỉnh / 52.016 tris; nhanvat2_1.glb
    37.613 đỉnh / 50.000 tris): file1 lỗi cổ đúng y như trang thật, neck counts
    [0,0,0]; autofix → ok, minCount ≥ 50; Standard 64 = 64 khớp, 64/64 trong bbox
    file3; topology file3 khuỷu 1.094 / gối 1.504 đỉnh; cả 2 file thật phân loại A 44.2°.
  - BVH thật CMU 02_01.bvh parse được: 32 track, 2.86 s, có Hips.
  - Test Rig khói (file3 + Bone Heat): **89/100, 14/14 tư thế** (nearest-bone 83;
    không skin 73).
  - Thanh tiến độ (pure, `js/basicrig-progress.js`): bước 3/6 ở 50% → 41.67%;
    ETA từ tốc độ thật (20k/40k đỉnh trong 2 s → còn ~2 s), null khi chưa có tốc
    độ (không bịa ETA); `boneHeatWeightsChunked` khớp bản sync (maxDiff 0),
    event tiến độ đơn điệu 0→63/63, phase start→falloff→smooth→done; hủy giữa
    chừng dừng ở done=10/63, không trả weights.
- Trình duyệt thật (headless Chromium + CDP, mirror three r160 local):
  - **Auto Gen 3 file:** nhanvat2_NeckFix — xong, Test Rig **76/100 PASS,
    14/14**, 64 xương, 2 skinned mesh, clip `basic_idle`, phát clip da dịch
    30.7 mm, GLB round-trip 3.294.788 B (64 xương, 2 skinned, 1 anim 2 s);
    nhanvat2_1 — tự sửa cổ (+1.024 đỉnh) rồi xong, Test Rig **79/100 PASS,
    14/14**, phát 30.0 mm, round-trip 3.223.772 B; nhanvat2_Rigged — giữ 21
    xương gốc, xong, Test Rig **75/100 PASS, 13/14**, phát 24.7 mm, round-trip
    2.997.348 B (21 xương, 1 skinned, 1 anim).
  - **Thanh tiến độ trực tiếp:** lấy mẫu giữa lúc Bind hiện `Bước 3/6: Bind —
    Bone Heat`, 34%, elapsed 1.0 s, ETA `còn ~15 s`, nút Hủy bật; mobile 390 px
    lúc bar chạy cũng 34% + ETA `còn ~8 s`. Ảnh chụp 390 px / 1919 px (lúc bar
    đang chạy) thấy panel rõ, không che nút nào.
  - **Hủy giữa Bind:** bấm Hủy lúc đang Bind → Auto Gen dừng (`cancelled:
    true`, log `Đã hủy Auto Gen — dừng ở bước 3/6`), `autogenRunning: false`,
    nút Auto Gen mở lại, **skin không đổi (0 skinned mesh)**; chạy lại Auto Gen
    ngay trên cùng trang → xong, Test Rig 76/100 — dừng sạch, không treo.
  - **Nút không chồng nhau:** desktop 1919 px 41 nút 0 chồng, mobile 390 px
    41 nút 0 chồng (lúc bar ẩn) và 44 phần tử 0 chồng lúc bar hiện (kể cả panel
    tiến độ), không tràn ngang (scrollWidth 390 / 1904).
- `node --check` sạch cho mọi file JS mới.

## Sửa sau kiểm chứng trình duyệt (2026-11-29 ~21:5x)

Kiểm chứng trình duyệt lần đầu phát hiện 2 lỗi thật (đã sửa, chạy lại harness):

1. **File GLB nhiều primitive → xuất GLB hỏng.** `nhanvat2_NeckFix.glb` có 1 mesh
   glTF nhưng **2 primitive** nên `GLTFLoader` tạo **2 THREE.Mesh** (tên
   `tripo_mesh_…` và `tripo_mesh_…_1`). Code cũ parent cây xương dưới 1 mesh duy
   nhất (`sk.mesh.add(roots[0])` trong vòng lặp → xương bị reparent sang mesh cuối,
   mesh đầu trơ trụi) và chỉ xuất mesh lớn nhất → `skin.joints` toàn `null`,
   file xuất ra không mở lại được (`GLTFLoader._markDefs` throw
   "Cannot set properties of undefined (setting 'isBone')"). Sửa: cây xương
   đặt dưới `charGroup` (cha chung), `bind()` sau `updateMatrixWorld(true)`
   (vì `calculateInverses()` đọc `matrixWorld` trực tiếp), xuất GLB gồm **tất
   cả** skinned mesh + gốc xương (tạm move vào export root rồi khôi phục).
2. **Đo displacement đọc 0 mm do lấy mẫu đúng điểm zero.** Clip procedural là
   sine 1 chu kỳ nên t=0 và t=duration/2 đều là điểm zero của mọi track
   (đã xác nhận: `vMid ≈ 3e-16` trên cả 4 track Idle). Đổi
   `measureClipDisplacement` lấy mẫu ở duration/4 (đỉnh sine).
3. **Weight Paint nhiều mesh:** giữ trọng số theo từng mesh (`S.skinMeshes`),
   raycast tất cả skinned mesh, tô đúng mesh chạm vào; file rig sẵn đọc trọng
   số live từ skin attributes (cache trên `mesh.userData.brWeights`).
4. **Test Rig đo sai trên file rig sẵn (phát hiện nhờ harness, đã sửa).**
   `runTestRig()` tính đúng `jointPositions` từ vị trí xương live của file rig
   sẵn nhưng lại truyền `S.worldJoints` (chỉ được gán khi tạo rig mới, file rig
   sẵn để `{}`) vào `measureTestRig` → kiểm tra tư thế không chạy được (0/14
   tư thế, điểm 65/100 FAIL). Sửa: truyền biến cục bộ `jointPositions` /
   `jointNames`. Chạy lại: file rig sẵn Test Rig **75/100 PASS, 13/14 tư thế**,
   vẫn giữ 21 xương gốc.

## Thanh tiến độ + nút Hủy (bổ sung 2026-11-29 ~21:5x)

Một panel tiến độ duy nhất (`#br-progress`, ngay dưới ghi chú đầu trang, full
width, normal flow — thấy ở cả mobile 390 px lẫn desktop, không đè nút nào)
cho mọi thao tác lâu: Auto Gen 6 bước, Bind riêng, xuất GLB, nét tô Weight
Paint chậm. Panel hiện: thanh bar 0–100% + tên bước hiện tại (`Bước n/6: …`)
+ % số + thời gian đã chạy + ETA khi đo được + nút **Hủy**.

- **% thật theo tiến độ:** `% = (số bước đã xong + phần của bước đang chạy) /
  tổng số bước` (`js/basicrig-progress.js`, pure, có test Node). Bind đo thật
  theo đỉnh đã xử lý (`boneHeatWeightsChunked`, theo lô 4.000 đỉnh, báo cáo
  sau mỗi lô); bước nhanh (chuẩn bị, tạo xương, gắn clip…) thì % theo số
  bước đã xong.
- **ETA chỉ khi đo được:** tốc độ xử lý (đỉnh/giây) trong lúc Bind → `còn
  ~X s`. Không có tốc độ đo được thì ô ETA để trống, chỉ hiện thời gian đã
  chạy — **không bịa ETA**. Xuất GLB là 2 sub-step thật (tạo clip 50%, ghi
  file 100%) vì `GLTFExporter.parseAsync` là 1 lần gọi, không có callback
  tiến độ từng phần.
- **Nút Hủy — dừng sạch giữa các bước/lô, không treo:** công việc chia lô có
  `await` giữa các lô nên click Hủy chạy được giữa các lô. Hủy trong lúc Bind
  thì **không đổi skin** (trọng số tính xong hết mới áp dụng — phase 1 tính,
  phase 2 áp dụng; hủy ở phase 1 thì scene giữ nguyên). Hủy Auto Gen thì
  dừng sau bước/lô hiện tại, giữ nguyên trạng thái các bước đã xong, nút bấm
  mở lại, chạy lại Auto Gen được ngay. Nét tô Weight Paint hủy thì bỏ cả nét
  tô đó. **Xuất GLB không hủy được giữa chừng** (1 lần gọi `parseAsync`,
  không có abort hook) — nút Hủy tắt trong lúc xuất, panel ghi rõ.
- **Weight Paint:** nét tô nhanh (vài ms) không hiện panel; nét tô chậm
  (>150 ms, mesh lớn) mới hiện panel với % quét đỉnh thật.

Kiểm chứng: test Node 90 check (xem dưới); harness trình duyệt lấy mẫu %
trong lúc Auto Gen chạy, bấm Hủy giữa Bind rồi chạy lại Auto Gen tới cùng
để chứng minh dừng sạch, ảnh chụp 390 px / 1919 px lúc thanh bar đang chạy
+ kiểm tra nút không chồng nhau (kể cả panel tiến độ).

## Giới hạn trung thực

- FBX không xuất được trong trình duyệt (chỉ GLB); FBX làm trong Blender/Unity.
- IK chỉ two-bone (tay/chân); không IK toàn thân, không pole vector tùy chỉnh sâu.
- Bone Heat là xấp xỉ (Gaussian + Laplacian), không phải bộ giải heat-diffusion
  chính xác của Blender.
- Weight Paint cơ bản: tô theo hình cầu quanh điểm chạm, không có falloff hình cọ
  nâng cao, không mirror paint.
- BVH: root motion bỏ qua, clip phát tại chỗ; không có ngón tay.
- Clip procedural (sine-based), không phải mocap — đã ghi nhãn.
- Chưa thử trên điện thoại thật.
