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

## Humanoid Nâng cao — mở rộng rig người (2026-11-30)

Panel mới `#br-human` trong `tools/basicrig.html` (16 mục, chỉ sửa file basicrig),
mở rộng tối đa phần rig cho nhân vật NGƯỜI trên đúng trang này. Mọi số đo đều
tính từ mesh/rig thật, không bịa.

| File | Vai trò |
|---|---|
| `js/basicrig-human.js` | Module pure: tỷ lệ, preset, skeleton, mặt, bulge, accessory, IK, pose, locomotion, retarget, paint, corrective, thở, tay, cột sống, báo cáo, xuất (971 dòng) |
| `test/test-basicrig-human.js` + `.json` | 141 check Node, chạy ×2 (kể cả 2 file GLB thật) |
| `tools/basicrig.html` / `css/basicrig.css` / `js/basicrig.js` | Panel `#br-human` (16 mục), style `.br-sub`, handler + nối vào `applyPoseAt` (lớp thở) / `applyPaintStroke` (falloff) / `exportGLBBytes` (xuất theo preset) |

Module dùng lại: `js/rig.js` (`generateRig` — Advanced 133 đã có sẵn), `js/rig-ik.js`
(`solveTwoBoneIK`, `CHAINS`), `js/rig-spring.js` (spring chain), `js/autogen-face.js`
(`faceBones`), `js/autogen-locomotion.js` (`generateLocomotionClip`, `measureFootSlide`),
`js/mapping.js` (`autoMap`), `js/basicrig-weights.js` (blur/paint), `js/auto-weights.js`
(`neighbourWeightVariance`), `js/packs.js` (clip procedural), `js/bvh-export.js`,
`js/rig-blender-export.js`.

### 16 mục (số đo trên nhanvat2_NeckFix.glb, trình duyệt thật)

1. **Preset tỷ lệ** (nam/nữ/trẻ em/người già/chibi/cơ bắp): đo đầu 6.33 đơn vị
   đầu · sải tay 0.62× · vai/hông 1.06 · chân 0.47× → gợi ý **Trẻ em** (khoảng
   cách 9.724). Áp **Chibi đầu to**: scale vai ×1.17 (theo số đo mesh) · scale
   đầu ×1.58 (đã giới hạn ở đỉnh đầu mesh) · 85 khớp dời.
2. **Skeleton**: Advanced 133 — **133 xương** (ngón tay 40, ngón chân 6, twist 18,
   mặt 14). Phủ mesh: 19% đỉnh trong 5 cm · 57% trong 10 cm · 80% trong 15 cm ·
   trung vị 91 mm (áo choàng rộng nên đỉnh xa xương là thật). Ngón tay = 3
   (chỉ giữ Ngón cái/Trỏ/Giữa): còn 24 xương ngón, bỏ 16.
3. **Facial rig ước lượng**: 14 xương mặt (hàm, mắt, lông mày, má, môi…).
   Biểu cảm **Giận: xoay 7 xương mặt** (hàm mở 3°). UI ghi rõ: xương ước lượng
   từ hình học, không phải blendshape thật.
4. **Muscle bulge** (mô hình trụ gập): gập 90° — elbow xẹp 17.77% → bulge
   10.25 mm → còn 0%; knee 13.51% → 13.18 mm → 0%; shoulder 22.7% → 16.11 mm
   → 0%; hip 19.51% → 19.04 mm → 0%. Có nút gập khuỷu 90° xem thử + trả về.
5. **Xương phụ tóc/váy/áo choàng**: chain skirt 4 khớp spring (neo Pelvis,
   link 70 mm), vùng mesh 1.235 đỉnh (mẫu 4.000 đỉnh) → đung đưa tối đa
   **174 mm / 37.4°** (neo dao động ±0,1 m, 2 Hz, 2 s). Thêm chain xong phải
   **Bind lại ở Bước 3** để chain gắn da (trang tự ghi).
6. **IK toàn thân**: spine FABRIK nghiêng trước — sai số cuối **0.09 mm ·
   1 vòng · đã tới**; foot-roll gót 20° · bàn 30° · ngón 10° (tổng 60°, xoay
   6 xương); head look-at phải yaw −90°; báo cáo IK 4 chi: mục tiêu gần
   **0 mm (trong tầm)** cả 4 chi, mục tiêu xa 0,9 m ngoài tầm (tay 727.24 mm).
7. **Pose Library**: 21 tư thế (T/A, nghiêm, chào, ngồi, ngồi xổm, ngắm bắn,
   vẫy, cúi chào…) + lưu/tải pose JSON. Chào: áp 2 khớp, ghi vào keyframe Bước 5.
8. **Locomotion**: chạy 3 m/s — trượt chân tối đa **0.0 mm** (giới hạn 20 mm)
   — ĐẠT · stance 4 frame · hở chân tối thiểu −46 mm (xem giới hạn). Đi 1,2 m/s
   cũng 0.0 mm (Node).
9. **Retarget Mixamo**: Basic 35 → Advanced 133: **20/23 vai trò** khớp
   (chưa map: spine, chest, upperChest — thiếu ở nguồn Basic 35). Lệch góc
   khớp sau retarget (FK, 3 tư thế mẫu): tối đa **2.098°**. Đang phát clip
   `wave_hello` (procedural, 5,97 s).
10. **Weight Paint nâng cao**: Blur 3 lượt trên 2 mesh: độ lệch trọng số kề
    **0.3132 → 0.2937 (giảm 6%)**; Mirror trái ↔ phải: **38.638 đỉnh** đã
    mirror, 1.115 đỉnh không đối xứng (áo choàng lệch tâm, giữ nguyên). Cọ
    Add/Subtract dùng falloff chọn được (smooth/linear/none).
11. **Corrective Shape Keys** 90°: cùng số đo mục 4 (elbow 17.77% → 0%…).
12. **Lớp thở/idle**: 12 nhịp/phút · ngực ±2° · hông ±4 mm · tay ±1°, cộng
    additive vào clip đang phát (keyframe gốc không đổi); clip gộp kiểm tra:
    5 track, seam 0.00.
13. **Tay chi tiết**: Nắm đấm — xoay 12 xương ngón 2 tay (Ring/Pinky thiếu
    do đã lọc ngón tay = 3, báo trung thực). Finger IK ngón trỏ phải (mục tiêu
    lệch 0.01, 0.01 m): sai số chạm **0 mm · trong tầm** · gập 158.7°.
14. **Cột sống nhiều đốt**: gập 15° + xoắn 10° — chia đều 4 đốt (3.8° gập +
    2.5° xoắn mỗi đốt).
15. **Báo cáo tỷ lệ người**: đầu 6.33 vs 7.5 TB (lệch) · sải tay 0.62 vs 1
    (lệch) · vai/hông 1.06 vs 1.25 (lệch) · chân 0.47 vs 0.53 (lệch) · thân
    0.26 vs 0.3 (chuẩn). Preset khớp nhất: Trẻ em.
16. **Xuất**: GLB Mixamo **3.311.536 B** (magic `glTF`) · BVH **18.834 B**
    (`HIERARCHY`, kèm clip) · script Blender **14.242 B** (`import bpy`).
    GLB theo preset đổi tên xương nên **không kèm animation** (tên track
    không khớp sau khi đổi tên) — UI ghi rõ; BVH + script Blender có đủ tên
    đã đổi.

### Kiểm chứng

- Node `test/test-basicrig-human.js`: **141 PASS / 0 FAIL** (chạy ×2).
  - Walk 1,2 m/s slideMax 0.0000 m; run 3,0 m/s slideMax 0.0000 m; jump hông
    nâng 0,25 m. Retarget standard64→basic35: 20/23 vai trò, lệch FK tối đa
    0,00°; chiều ngược basic35→advanced133 cũng 0,00°.
  - Blur trên lưới tổng hợp: phương sai kề 0,3214 → 0,2537. Mirror 2 lần
    trả về ban đầu (involution).
  - Bend 90° (L=0,13, r=0,035): giữ 82,23% thể tích, bulge 10,25 mm;
    120°: 72,45%.
- Trình duyệt thật (headless Chromium, three r160 local, driver
  `~/workspace/basicrig-human-test/driver.mjs`): **41 PASS / 3 FAIL** —
  3 FAIL đều là lỗi harness, không phải lỗi trang (check script Blender chỉ
  đọc 200 ký tự đầu — `import bpy` nằm sau header comment, file 14.242 B đã
  xác nhận bằng tay; chụp ảnh element timeout do panel quá cao — đã chụp lại
  bằng viewport shot, xem dưới).
  - Bind NeckFix: **117 xương · 39.753 đỉnh · 0 chưa gán · Test Rig 69/100,
    14/14** (sau preset chibi; xem giới hạn). Bind lại sau khi thêm chain:
    **121 xương · 39.753 đỉnh · 2 mesh · 173,8 s**. nv2_1 (không preset):
    **133 xương · 38.637 đỉnh · Test Rig 84/100**.
  - 0 console error trong toàn bộ lần chạy. Nút không chồng: **66 control,
    0 chồng** ở cả 1919 px và 390 px (đo bounding box + ảnh chụp
    `~/workspace/basicrig-human-test/shots/`).

### Lỗi thật tìm ra và sửa (vòng Humanoid)

1. **Preset dùng landmark khớp rig** (tỉ lệ clavicle/thigh ~1,9) → áp "Trẻ em"
   kéo vai ×0,65 (sai hướng). Sửa: scale vai theo **số đo mesh** (vai/hông đo
   từ silhouette), fallback sang rig khi không có số đo.
2. **Scale đầu không giới hạn** (chibi ×1,81) đẩy xương lông mày lên 1,03H,
   vượt đỉnh đầu mesh. Sửa: giới hạn sao cho khớp đầu cao nhất ≤ đỉnh đầu đo
   được (×1,58, UI ghi "(đã giới hạn ở đỉnh đầu mesh)").
3. **Retarget đo lệch 92,098°**: `retargetDeviation` truyền rotation tên
   standard64 thẳng cho nguồn basic35 → bị bỏ qua lặng lẽ (không có khớp đó).
   Sửa: map tên rotation theo từng rig (cả 2 chiều) → **2,098°** (phần dư là
   do preset chibi đã dời khớp đích).
4. **Biểu cảm thiếu 4 xương**: `EXPRESSIONS` dùng `BrowL/EyeL` (không gạch
   dưới) trong khi rig dùng `Brow_L/Eye_L` → Giận chỉ xoay 3 xương. Sửa:
   đổi tên trong `EXPRESSIONS` + `faceBonesForRig` map tên xương ước lượng
   về cùng quy ước → xoay đủ 7 xương.
5. **Mục tiêu gần của báo cáo IK ngoài tầm** (+0,15 m thẳng trước — tay đã
   duỗi hết cỡ): 36,72 mm. Sửa: mục tiêu gần = lên 4 cm + trước 6 cm → **0 mm**.
6. **Mục tiêu nghiêng cột sống ngoài tầm** (+0,05 m ngang thuần — chuỗi
   cột sống gần thẳng đứng): 6,92 mm sau 12 vòng. Sửa: mục tiêu nghiêng
   trước + hơi xuống (cúi thật thì đầu vừa tiến vừa hạ) → **0,09 mm, 1 vòng**.
7. **Bind lần 2 (re-Bind) gắn 0 đỉnh** — lỗi nặng nhất: `onBind` lọc
   `!m.isSkinnedMesh` nên lần Bind thứ 2 không tìm thấy mesh nào (mesh đã
   thành SkinnedMesh từ lần 1) → 0 đỉnh, `S.skinnedMeshes = []` → mọi nút
   cần bind bị disable, mesh cũ kẹt trên skeleton cũ. Sửa: Bind gồm cả mesh
   đã skin (tái dùng SkinnedMesh, cập nhật skin attributes + bind lại vào
   skeleton mới) và gỡ cây xương cũ khỏi `charGroup` trước khi thêm cây mới
   (khỏi export thừa khớp). Sau sửa: re-Bind 39.753 đỉnh, 121 xương, 2 mesh.
8. Mục tiêu Finger IK cũ (0,05, −0,02) m ngoài tầm chuỗi ngón (~3,6 cm):
   23,49 mm. Đổi mặc định (0,01, 0,01) m → **0 mm**.

## Giới hạn trung thực

- FBX không xuất được trong trình duyệt (chỉ GLB); FBX làm trong Blender/Unity.
- IK tay/chân chỉ two-bone; đã có thêm IK cột sống (FABRIK), foot-roll, head
  look-at — vẫn không IK toàn thân, không pole vector tùy chỉnh sâu.
- Bone Heat là xấp xỉ (Gaussian + Laplacian), không phải bộ giải heat-diffusion
  chính xác của Blender.
- Weight Paint: đã có blur, mirror L↔R, falloff chọn được — vẫn tô theo hình
  cầu quanh điểm chạm, không có falloff hình cọ nâng cao.
- BVH: root motion bỏ qua, clip phát tại chỗ; không có ngón tay.
- Clip procedural (sine-based), không phải mocap — đã ghi nhãn.
- **Humanoid Nâng cao:**
  - Áp preset chibi làm Test Rig tụt **84 → 69/100** (rig dời khỏi hình học
    mesh; preset đổi rig, không đổi mesh). Phủ mesh 19% trong 5 cm là thật
    (áo choàng rộng, trung vị đỉnh–xương 91 mm).
  - Xương mặt ước lượng từ hình học, không phải blendshape thật; biểu cảm
    production phải làm trong DCC.
  - Cơ bắp / corrective dùng mô hình trụ gập (LBS-style), không phải mô phỏng
    cơ Blender.
  - Locomotion procedural, không phải mocap; chân swing hở tối thiểu −46 mm
    (không có vai trò calf → chân swing gần như không nhấc, đã báo trung thực).
  - Finger IK gập 158,7° cho mục tiêu lệch 1 cm — lớn vì chuỗi ngón chỉ dài
    ~3,6 cm (1 cm ≈ 28% chiều dài chuỗi).
  - GLB xuất theo preset đổi tên xương nên không kèm animation; BVH + script
    Blender có đủ tên đã đổi.
- Chưa thử trên điện thoại thật.

## Thiết kế lại bố cục (2026-11-30, chưa đẩy)

- Grid 3 vùng ở desktop: trái viewport + thanh phát + Nhật ký Auto Gen,
  giữa Bước 1/2/3, phải Bước 4/5/6 + Humanoid Nâng cao. Bỏ cap 1240px
  (trang width 100%, mọi cột minmax(0,1fr)). 768–1199px: 2 cột, viewport
  chiếm trọn hàng trên (aspect 16/9). ≤767px: 1 cột xếp chồng, viewer trong
  luồng sau header. Viewport dùng aspect-ratio 4/3 thay cho height cố định
  460px (resizeViewport() đọc clientWidth/clientHeight + ResizeObserver nên
  tương thích). Nhật ký chuyển từ cuối cột wizard (phải cuộn qua hết panel
  Humanoid mới thấy) sang cột trái ngay dưới viewport.
- Chỉ đổi tools/basicrig.html + css/basicrig.css; không sửa JS nào, không
  xóa nút nào, mọi id giữ nguyên. Test giữ nguyên: test-basicrig.js 90/0,
  test-basicrig-human.js 141/0.
- Trình duyệt thật 31/31 PASS ở 390/768/1280/1919px (0 tràn ngang, 0 nút
  chồng trong 71 nút kể cả nút disabled, 8/8 section id ×1, viewer không che
  panel nào, canvas lấp đầy viewport, log max-height 240px + scrollbar
  riêng, Humanoid 49 nút nằm trọn trong trang, 0 console error). Import
  nhanvat2_NeckFix.glb thật: 39.753 đỉnh, 52.016 tris, cao 1,00 m, canvas
  746×559 ở 1919px. Bằng chứng: ~/workspace/basicrig-redesign-test/
  (report.json + shot-*.png).
- **Kiểm tra ảnh user gửi (Gemini_Generated_Image — mockup AI, không phải
  chụp trang thật):** các lỗi sau CHỈ có trong ảnh, KHÔNG tồn tại trong code
  (grep 0 kết quả trong tools/basicrig.html, css/basicrig.css,
  js/basicrig.js, js/basicrig-human.js) nên không có gì để sửa: "Skeletập
  preset", "Wọng Influence", "Thỉnh lát", "Khần kết", "Thong niễm",
  "Muti kết", "Đối xứng X", "Skeletal preset", "Influence", panel "Skeletal
  option" (Spine/Head/Arms/Legs), Bước 3 xuất hiện 2 lần (trong code
  br-step3 chỉ ×1), Head/Arms lặp. Bản làm lại lấy đúng ý đồ dashboard
  trong mockup (viewport trái, 6 bước + Humanoid bên phải) với chữ thật
  trong code ("Chuỗi IK", "Weight Paint" là thật, giữ nguyên).
- Còn chưa hoàn hảo: trang 1 cột ở 390px rất dài (~7.900px full-page, panel
  Humanoid 16 mục chiếm phần lớn) — xem hết được bằng cuộn trang nhưng phải
  cuộn nhiều; cột giữa ngắn hơn 2 cột bên nên có khoảng trống dưới log ở
  desktop (cố ý, align-items: start); chỉ kiểm chứng bằng headless Chromium,
  chưa thử trên điện thoại thật.
