# IK Studio — tools/ik-studio.html + js/ik-studio-app.js

IK Studio ghép 10 module solver `js/ik-*.js` (4 builder, đã đo + đã kiểm)
thành 1 trang chạy được. Không đẩy GitHub trong vòng này. Không API key,
không model cloud — mọi solver là toán thuần chạy local trong trình duyệt.

## File tạo / sửa

| File | Nội dung |
|---|---|
| `tools/ik-studio.html` (mới) | Trang IK Studio: importmap three 0.160.0, viewport responsive 4 cỡ, các section nhập nhân vật / IK / clip / da / xuất. |
| `js/ik-studio-app.js` (mới) | Logic trang: import TẤT CẢ module `js/ik-*.js` + `js/rigbiendang.js` (đo biến dạng) — KHÔNG copy code solver. |
| `index.html` (+1 dòng) | Card link IK Studio sau card mocap-skinbind. |
| `js/i18n.js` (+3 key × 2 ngôn ngữ) | `iksTitle`, `iksSubtitle`, `iksHonestyTitle` (vi + en). Cả 3 đều được trang tham chiếu qua `data-i18n` + `applyI18n()` — không key chết. |
| `docs/IK-STUDIO.md` (file này) | Tài liệu solver + số đo + giới hạn. |

CẤM sửa đã tuân thủ: không chạm `js/viewer.js`, `js/rig.js`, `js/mapping.js`,
`js/app.js`, `js/import.js`, `js/autorig-armaxis.js`, `js/rigalgo-fabrik.js`,
các trang/tools của nhóm khác. Không ghi file GLB vào repo.

## Cách gọi từng module (đúng contract đã đọc)

Trang áp vị trí khớp đã giải lên xương bằng MỘT phép quay duy nhất, không
viết lại solver: với mỗi xương trong chuỗi, hướng nghỉ
(khớp con − khớp cha, world) → hướng đã giải, quaternion thế giới mới =
`setFromUnitVectors(hướng nghỉ, hướng đã giải) * quat nghỉ thế giới`,
rồi đổi về local qua quat thế giới mới của xương cha. Chỉ xoay, không dời
khớp cha — độ dài đoạn xương giữ đúng. Solve luôn xuất phát từ tư thế
HIỆN TẠI (snapshot lúc solve), không phải tư thế nghỉ lúc load.

| Module | Hàm trang gọi | Dùng cho |
|---|---|---|
| `js/ik-two-bone.js` | `solveTwoBoneIK(root, mid, end, target, pole)` | IK 2-bone analytic tay/chân + pole. Trả `midPos/endPos`, `reach`, `endErrorMm`, `midFlexBefore/AfterDeg`, `poleDeviationAfterDeg`, `segmentCheck`. |
| `js/ik-limits.js` | `JOINT_LIMITS`, `checkJointAngles()`, `signedFlexionDeg()` | Bảng giới hạn (khuỷu 145° / gối 140° / cổ tay ±70° / cổ chân ±45° lệch); kiểm violation sau solve; đo cổ chân theo ĐỘ LỆCH so với nghỉ. |
| `js/ik-fabrik.js` | `detectChains()`, `solveFabrikChain()`, `solveFullBodyIK()`, `defaultLimitsForChain()` | Phát hiện chuỗi theo 3 bảng tên (boss1 `.L/.R`, Mixamo `Left/Right`, standard64); FABRIK chuỗi bất kỳ; full-body tuần tự spine → tay/chân. |
| `js/ik-spine.js` | `solveSpine()`, `solveSpineTwist()`, `solveSquat()`, `maxBendBeforeImbalance()` | Cúi/nghiêng + bù hông giữ thăng bằng; twist từng đốt; ngồi (gối chỉ ước tính); cúi tối đa còn cân bằng. |
| `js/ik-footlock.js` | `lockableCheck()`, `applyFootLock()`, `detectStanceFrames()`, `footLockSummary()` | Kiểm khóa được không + khóa chân trên clip + đo lại độc lập bằng FK. Trang gộp track cẳng theo trọng số stance (cùng định nghĩa khoảng stance + mờ 2 mẫu của `ba-real.js`). |
| `js/ik-hand.js` | `solveHandReach()`, `lookAt()` | Tay với tới target (FK kiểm chứng, residual mm); đầu nhìn target, kẹp yaw ±60° / pitch ±40°, báo residual. |
| `js/ik-blend.js` | `checkBlend()`, `blendWeights()` | Kiểm blend (nhảy tối đa °/khung, số khung yêu cầu) + chạy chuyển mượt, đo nhảy THẬT trên dãy góc đã chạy. |
| `js/ik-smooth.js` | `measureJitterMm()`, `smoothIkTargets()` | Đo jitter quỹ đạo đầu mút; One Euro (freq 24, minCutoff 1, beta 0,5, dCutoff 1) → SG cửa sổ 5 → ease 3 khung. |
| `js/ik-skin.js` | `measureDeformationFromPoses()`, `buildAdjacencyFromIndices()`, `measureWeightRoughness()`, `repairUnweighted()`, `laplacianSmoothSkin()`, `findUnweighted()` | Đo biến dạng bằng IMPORT `detectDeformation` (không copy); làm mượt da Laplacian 3 pass λ=0,5 từng pass riêng để có tiến trình thật. |
| `js/rigbiendang.js` | `DEFORM_DEG` (15°) | Ngưỡng biến dạng (qua `measureDeformationFromPoses`). |
| `js/ba-real.js` | `sampleTrackValue()` (chỉ helper nội suy) | Nội suy track khi bake Foot Lock / gộp cẳng. |
| Tái dùng (không phải IK) | `js/import.js` `loadCharacterFile()`, `js/viewer.js` `Viewer`, `js/mapping.js` `autoMapWithFallbacks()`, `js/mocap-bvh.js` + `js/mocap-import.js` + `js/clip-tracks.js` (clip CMU → THREE clip), `js/auto-rig.js` `runAutoRigPipeline()` (mesh-only), `js/export.js` `downloadBlob()` | Nhập nhân vật / viewport / mapping / CMU / Auto-Rig / tải file. Xuất GLB dùng `GLTFExporter` trực tiếp trên đối tượng nhân vật (không dùng `exportCharacterGLB` vì hàm đó nhận proc clip theo role-key, còn clip của trang đã là THREE clip). |

## Luồng trang

1. **Nhập nhân vật** (GLB/FBX, kéo-thả hoặc chọn file): `loadCharacterFile`
   → `Viewer.setObject` → snapshot tư thế nghỉ → `detectChains` →
   `autoMapWithFallbacks`. Mesh-only (0 skinned mesh hoặc < 15 xương, vd
   `thandieu-Mixamo.fbx`, `nv2_1.glb`) → nút **Auto-Rig** (đúng api của
   `runAutoRigPipeline`, như trang mocap-skinbind; khác biệt duy nhất:
   `applyNeckAutofix` của trang này chỉ gộp đỉnh fix vào positions để
   pipeline đo lại, KHÔNG gắn mesh fix vào viewer).
2. **Chạy IK**: chọn chuỗi (tay L/R, chân L/R, cột sống, toàn thân) + solver
   → target (quả cầu đỏ, kéo bằng raycast trong viewport hoặc nhập số XYZ)
   + pole (quả cầu vàng, kéo được). Solve từ tư thế hiện tại, áp lên xương,
   hiện báo cáo: tầm với, sai số đầu mút (mm), gập khớp, violation, pole,
   residual FABRIK, thăng bằng cột sống.
3. **Blend**: kiểm tra + chuyển mượt FK → IK theo số khung + ease đã chọn,
   đo nhảy thật.
4. **Clip**: phát clip trong file (THREE `AnimationMixer`) hoặc tải 1 trong
   12 clip CMU (`data/mocap/cmu-12/` → `parseBVH` → `importMocap` →
   `combineAxisTracksToQuats` + track hông). **Bake IK trên clip**: solve
   từng khung @30fps (target cố định hoặc quỹ đạo đã làm mượt) → clip mới
   chứa đủ track quaternion mọi xương + track vị trí hông. **Foot Lock**:
   lấy mẫu quỹ đạo hông/bàn chân + rotation.x đùi/cẳng → `applyFootLock` →
   bake clip mới (thay track đùi/cẳng). **Jitter**: đo rồi mới đề xuất lọc.
5. **Da + biến dạng**: Laplacian 3 pass (có nút khôi phục weight gốc);
   đo biến dạng tư thế hiện tại so với nghỉ (IMPORT).
6. **Xuất GLB**: chỉ đối tượng nhân vật + clip đang chọn (không xuất cả
   scene / lưới / gizmo); tư thế IK đang áp thành tư thế tĩnh. Nút kiểm lại
   bằng cách import lại GLB vừa xuất.

Nút dài đều có thanh tiến trình % + bước + **Hủy thật** (kiểm tra cờ hủy
giữa các chunk; riêng `GLTFExporter.parseAsync` là 1 lần gọi không hủy giữa
chừng được — UI ghi rõ). Auto-Rig hủy sau bước hiện tại (cùng cách trang
mocap-skinbind làm).

## Số đo đã dùng (từ `~/workspace/ik-expansion-test/*/measurements.json` — không bịa)

### 2-bone (`two-bone/measurements.json`, boss1 22 xương, 14 clip; nv2 21 xương)

- Nghỉ: khuỷu boss1 20,05° / nv2 12,03°; gối boss1 8,54° / nv2 8,51°;
  cổ chân tuyệt đối lúc đứng boss1 69,35° / nv2 64,0° (đứng đã ~69° là
  bình thường — vì vậy trang đo cổ chân theo ĐỘ LỆCH so với nghỉ).
- boss1 armL: T1 trong tầm (0,8R) sai số 0 mm, gập 20,05° → 75,34°,
  pole lệch 5,67° → 0°; T2 ngoài tầm (1,3R) thiếu 137,6 mm, chuỗi duỗi
  thẳng; T3 quá gần: gập 179,89° → kẹp 145°, violation +34,89° (đây là
  trường hợp clamp cứng của trang phải xử lý); T4/T5 sai số 0 mm.
  nv2 armL tương tự: T1 12,03° → 73,74°, sai số 0 mm; T2 thiếu 90,2 mm;
  T3 gập 179,97°.
- Phạm vi khớp đo trên 14 clip boss1 @12 Hz: khuỷu tối đa 85,5°
  (Attack_Punch), gối tối đa 94,5° (Sit), cổ tay 0,0° ở MỌI clip (track
  tay là hằng — không có articulation cổ tay thật), cổ chân −10°..+10°
  (chỉ Walk dùng cổ chân). Bảng giới hạn đứng vững, nhưng cổ tay/cổ chân
  CHƯA được motion thật kiểm chứng (không clip nào dùng tới).

### FABRIK + cột sống (`fabrik/measure-real-files.json`)

- boss1 tay: 4/5 target tới (residual 0,15–1,0 mm, 1–8 vòng); target thứ 5
  ngoài tầm (residual 606 mm, unreachable). Chân tương tự 4/5.
- boss1 cột sống: chỉ 2/5 tới (residual 0,87–0,91 mm); target cúi vừa
  residual 38,8 mm, cúi sâu 93,7 mm (20 vòng, không hội tụ); target xa
  753,9 mm unreachable. nv2 cột sống còn tệ hơn: 1/5 tới, cúi vừa
  37,6 mm, cúi sâu 111,5 mm.
- → Quy tắc trang: chuỗi cột sống + FABRIK mà góc cúi ngầm > 20° thì TỰ
  CHUYỂN sang `solveSpine` và ghi rõ; FABRIK cột sống chỉ cho target cúi nhẹ.
- `thandieu-Mixamo.fbx` và `nv2_1.glb` là mesh-only (rigged: false) → trang
  đưa qua Auto-Rig có sẵn và nói rõ.

### Foot Lock + Blend + Hand/Look-at (`footlock-blend/measurements.json`, boss1 Walk/Run)

- Walk L: trượt 79 → 1 mm (−98,7%), khóa 8/42 khung, **8 khung plant
  ngoài tầm với** (chân rest đã duỗi thẳng: hông → điểm plant dài hơn
  đùi + cẳng) — trang báo warning rõ, không giả vờ khóa trúng.
  Walk R: 86 → 4 mm (−95,3%), 18/42 khung, 0 khung ngoài tầm.
  Run L: 150 → 0 mm (−100%), 6/27 khung, 6 khung ngoài tầm.
  Run R: 83 → 0 mm (−100%), 6/27 khung, 0 khung ngoài tầm.
  Dự đoán nội bộ khớp đo lại độc lập (predictionGap 0 mm cả 4 trường hợp).
  nv2 có 0 clip animation → Foot Lock N/A.
- Blend: chênh thật lớn nhất 20,52° (đùi, Run). smoothstep 0,5 s (15 khung):
  nhảy tối đa 2,05°/khung — VƯỢT ngưỡng 2°/khung → cần **≥16 khung
  (0,533 s)**. Linear 0,5 s: 1,37°/khung — ĐẠT. → Trang mặc định 16 khung
  smoothstep, có điều khiển số khung + ease + cảnh báo khi vượt ngưỡng.
- Hand reach: target xa (645 mm > tầm 459 mm) thiếu 186 mm, residual 0 mm
  (dừng đúng tầm xa nhất); target gần (296 mm): vai 11,3°, khuỷu 98,1°,
  residual 0 mm.
- Look-at: trước mặt yaw/pitch 0°; trên đầu pitch cần 50,2° → áp 40° (kẹp),
  còn lệch 10,2°; sau lưng yaw 180° → áp 60° (kẹp), còn lệch 120° — đầu
  quay hết cỡ và báo đúng residual, không giả vờ nhìn trúng.

### Làm mượt + da (`smooth-skin/measurements.json`, boss1 38.764 verts / 50.000 tris)

- Jitter cổ tay (One Euro freq 24 / SG 5 / ease 3 khung): Attack_Slash
  24,35 → 12,17 mm (−50,0%); Attack_Punch 11,63 → 6,53 mm (−43,9%);
  Hit 5,33 → 2,40 mm (−54,9%). Nhưng clip đã mượt sẵn bị TỆ ĐI:
  Idle 0,094 → 0,121 mm (−28,5%, tệ hơn), Walk 0,942 → 1,154 mm
  (−22,4%), Run 6,33 → 7,04 mm (−11,2%), Crouch 3,17 → 3,56 mm,
  Taunt 1,09 → 1,48 mm. → Trang đo jitter trước, chỉ đề xuất bật lọc khi
  jitter > ~2 mm; ≤ 2 mm thì báo không nên lọc.
- Da boss1 (3 pass λ=0,5): meanGap 0,024 → 0,021; maxGap 1 → 0,456;
  cạnh vượt 0,5: 106 → 0; unweighted 0. nv2 (37.637 verts): meanGap
  0,039 → 0,027; maxGap 1 → 0,584; cạnh vượt 0,5: 810 → 6.
  maxRowDev sau làm mượt = 0 (tổng hàng = 1).
- IK maxDeg đo bằng IMPORT `detectDeformation` trên clip boss1 (vd
  Attack_Slash 143,78° raw / 156,91° smoothed — vượt ngưỡng 15° vì đó là
  góc xoay khớp của clip, không phải lỗi biến dạng; ngưỡng 15° chỉ có nghĩa
  khi so tư thế IK với nghỉ, không phải khi so clip với identity).

## Quyết định tích hợp (đã áp đúng)

- Blend mặc định 16 khung (0,533 s) smoothstep; trang có điều khiển thời
  gian blend + cảnh báo khi vượt ngưỡng 2°/khung.
- Foot Lock: warning plant ngoài tầm (boss1 chân trái Walk/Run) hiện rõ
  trong báo cáo; số khung unreachable ghi rõ.
- Cúi sâu: FABRIK cột sống + giới hạn khớp không hội tụ → cúi sâu dùng
  `solveSpine`, FABRIK cột sống chỉ cho target cúi nhẹ; trang tự chọn +
  ghi rõ.
- One Euro: chỉ bật khi jitter đo được > ~2 mm; clip đã mượt sẵn bị lag
  làm tệ đi — trang đo trước rồi mới đề xuất.
- Cổ tay ±70° / cổ chân ±45° chưa được motion thật kiểm chứng; cổ chân đo
  theo độ lệch so với nghỉ (đứng đã ~69°), không đo góc tuyệt đối.
- IK 2-bone clamp là cảnh báo sau solve, không phải clamp cứng → trang có
  toggle "clamp cứng góc solve" (mặc định bật, kẹp 145° khuỷu / 140° gối)
  bằng cách kéo target ra đúng khoảng cách cho flex = giới hạn rồi giải lại;
  violation gốc vẫn hiện.
- `thandieu-Mixamo.fbx` + `nv2_1.glb` mesh-only → trang đưa qua Auto-Rig
  có sẵn và nói rõ.

## Kiểm

- `node --check` các JS mới: `js/ik-studio-app.js`, `js/i18n.js` — OK.
- Chạy lại 8 test `test/test-ik-*.js`: **326 PASS / 0 FAIL**
  (blend 37, fabrik 30, footlock 40, limits 37, skin 52, smooth 53,
  spine 25, two-bone 52).
- Tự kiểm headless Chromium — probe `~/workspace/ik-expansion-test/studio/`
  (`probe-studio.mjs`, Playwright + three 0.160.0 local, server tĩnh local):
  **24/24 PASS, 0 console/page error** (`report.json`, ảnh `shot-*.png`).
  Kết quả đo trên trang (boss1 thật, 22 xương, 14 clip):
  - Import boss1: 22 xương, 1 skinned mesh, 38.764 verts, cao 1 m — đủ 5
    chuỗi (spine/armL/armR/legL/legR), không thiếu khớp.
  - Solve 2-bone armL: tầm với ok, sai số đầu mút 0 mm, khuỷu
    20,1° → 76,9° (nghỉ 20,1°), pole lệch 0° (trước 75,2°).
  - Kéo target bằng chuột thật: input X 0,3 → 0,7, kết quả solve đổi theo.
  - Phát clip Attack_Punch: time 0,52 / 1,00 s, hiển thị theo vòng lặp.
  - Foot Lock Walk legL: stance 8/42 khung, trượt 79 → 1 mm (−98,7%,
    dự đoán 3 mm, lệch 2 mm), đùi 0,22 m + cẳng 0,15 m, cảnh báo plant
    ngoài tầm 406 mm > 366 mm (16 khung kẹp về tầm xa nhất, không giả vờ
    khóa trúng) — khớp số đo thật của builder C; kiểm độc lập bằng phát
    lại clip đã khóa trong 3D: trượt 79,1 → 6,2 mm.
  - Jitter HandL trên clip đã khóa: RMS 0,72 mm — ≤ 2 mm nên trang khuyên
    KHÔNG bật lọc.
  - Bake IK trên clip: 42 khung @30fps, 0 khung solve lỗi, sai số đầu mút
    lớn nhất 0 mm, clip mới “Walk + FootLock legL + IK armL” (1,38 s).
  - Làm mượt da: meanGap 0,024 → 0,021, maxGap 1 → 0,456, cạnh >0,5:
    106 → 0, unweighted 0.
  - Đo biến dạng ở tư thế nghỉ: maxDeg 0,03° — không biến dạng.
  - Xuất GLB 2.978.920 B + import lại được: 1 animation (23 track,
    1,37 s), 22 xương, 1 skinned mesh.
  - nv2: solve armL tầm với ok, sai số 0 mm, khuỷu 12° → 75°.
  - 4 cỡ viewport (390/768/1280/1919): scrollWidth = innerWidth, không
    nút chồng (canvas 344×300 / 694×340 / 1206×420 / 1526×520).
  - thandieu-Mixamo.fbx mesh-only (0 xương, 125.646 verts, cao 1,8 m):
    nút Auto-Rig bật, trang nói rõ phải rig trước.

### 4 lỗi tích hợp tìm ra khi probe (đều đã sửa trong `js/ik-studio-app.js`, KHÔNG sửa module)
- **Tên xương bị three r160 sanitize:** `GLTFLoader.createUniqueName` →
  `PropertyBinding.sanitizeNodeName` bỏ dấu `.` khỏi tên node có animation
  (`UpperArm.L` → `UpperArmL` trong trình duyệt; probe Node đọc JSON GLB
  thô nên không thấy). `detectChains` của `js/ik-fabrik.js` chỉ liệt kê
  dạng có dấu chấm nên fail toàn bộ chuỗi boss1. Sửa trong trang: mở rộng
  tên bằng alias có dấu chấm trước khi gọi `detectChains`, map kết quả về
  tên xương thật. (Đề xuất vòng sau: builder B thêm bảng tên không dấu
  chấm vào `NAME_TABLES` của `js/ik-fabrik.js`.)
- **Lấy mẫu clip bằng action paused luôn ra t=0:** action paused làm
  `timeScale = 0` nên `mixer.setTime(t)` luôn đánh giá ở t=0 (three r160
  `_updateTimeScale`). Trước khi sửa: quỹ đạo bàn chân Walk đóng băng,
  stance 42/42 khung, trượt 0 mm, foot lock/bake/jitter đo số ảo. Sửa:
  lấy mẫu (bake/footlock/jitter/scrub) dùng action KHÔNG pause +
  `setLoop(LoopOnce, 1)`. (Mẫu `play(); paused = true; setTime(t)` này
  cũng có trong `js/mocap-skinbind-page.js` — trang đó ngoài phạm vi sửa
  của vòng này, cần kiểm riêng.)
- **Chuỗi 2-bone của chân lấy nhầm 3 khớp cuối:** tay lấy 3 khớp cuối
  đúng (bỏ đoạn vai ngắn) nhưng chân phải lấy 3 khớp ĐẦU (bỏ đoạn bàn
  chân ngắn) — lấy 3 khớp cuối thì root thành LowerLeg, đùi đo ra
  0,146 m thay vì 0,220 m, đầu mút thành Toe. Sửa: `twoBoneDef` chọn 3
  khớp liên tiếp có tổng độ dài 2 đoạn lớn nhất (tay 0,459 m, chân
  0,366 m).
- **Track cẳng trùng trong proc clip làm Foot Lock không sửa cẳng:**
  `applyFootLock` tự push thêm track cẳng và tìm bằng `find()` — nếu
  procClip đã có track cẳng, `find()` trả về track GỐC, cẳng không đổi
  (đã đo: lockedCalfX = walkCalfX, trượt 3D chỉ 79 → 55 mm). Sửa trong
  trang: procClip đưa vào `lockableCheck`/`applyFootLock` CHỈ có track
  đùi (đúng contract module dùng trong test của builder C); track cẳng
  gốc vẫn được lấy mẫu để gộp ngoài stance.
- **Đo biến dạng so local với world:** `restWorld` giữ quat WORLD, còn
  quat hiện tại là LOCAL — so sánh cho góc ảo 179,54°. Sửa: snapshot
  thêm `restLocal` (quat local lúc nghỉ) và đo local–local.
- **Target mặc định ngoài tầm:** đặt target ngay trước đầu mút +0,25 m
  ra ngoài tầm boss1 (0,51 m > 0,459 m). Sửa: đặt ở 0,8R dọc hướng
  root → end (như target T1 trong đo thật).

## Giới hạn thật còn lại

- FABRIK chỉ xử lý VỊ TRÍ khớp, không có twist: roll cổ tay / cẳng tay,
  twist cột sống, hướng bàn tay/bàn chân KHÔNG được giải. Twist cột sống
  của trang là góc từng đốt áp vào quaternion (xấp xỉ), không phải trục
  đốt sống thật.
- Full-body là giải TUẦN TỰ từng chuỗi (spine → tay/chân), KHÔNG phải giải
  đồng thời: tay kéo vai thì cột sống không tự bù trong cùng một lần giải.
- Giới hạn cone của FABRIK kẹp độ lệch hướng đoạn, KHÔNG phải góc gập nội
  bộ theo mặt phẳng bản lề: khuỷu vẫn có thể gập sai mặt phẳng nếu target
  kéo lệch — pole-bias chỉ giảm, không triệt.
- Foot Lock là mô hình 2D mặt phẳng dọc (sagittal): chỉ dùng rotation.x
  của đùi/cẳng; chân văng ngang không mô tả được. Clip đã khóa gộp cẳng
  theo trọng số stance — ngoài stance giữ góc gốc. Đo độc lập bằng phát
  lại 3D: trượt 79,1 → 6,2 mm (module báo 79 → 1 mm theo mô hình 2D;
  chênh do chuyển động ngang/hông mà mô hình 2D không mô tả).
- `applyFootLock` của `js/ik-footlock.js` giả định proc clip đầu vào
  KHÔNG có track cẳng (nó tự push thêm và tìm bằng `find()` — nếu đầu
  vào đã có track cẳng thì tìm trúng track gốc, cẳng không được sửa;
  xem mục Kiểm). Trang này đã né bằng cách chỉ đưa track đùi vào;
  module nên sửa `find()` thành lấy track cẳng cuối cùng nếu vòng sau
  cho phép sửa module.
- Trình duyệt KHÔNG xuất được FBX. `GLTFExporter.parseAsync` là 1 lần gọi,
  không hủy giữa chừng được.
- Cúi tối đa mặc định 45° là cap đốt sống (15°/đốt) + biên thăng bằng,
  không phải giới hạn giải phẫu thật từng nhân vật. COM là trung bình có
  trọng số của chuỗi cột sống + hông, KHÔNG phải COM thật toàn thân.
- Ngồi (squat): hông hạ nhưng bàn chân giữ nguyên là GIẢ ĐỊNH — gối chỉ là
  ước tính hình học, chân thật phải gập gối + cổ chân (muốn gối thật thì
  giải leg chain bằng FABRIK/2-bone sau).
- Làm mượt da chỉ MÔ PHỎNG dual quaternion (LBS của three.js r128) — không
  phải DQS thật; không thay được DQS thật.
- Cổ tay ±70° / cổ chân ±45° chưa được motion thật kiểm chứng.
- Trình duyệt KHÔNG xuất được FBX. `GLTFExporter.parseAsync` là 1 lần gọi,
  không hủy giữa chừng được.
- `applyNeckAutofix` của trang này (Auto-Rig mesh-only) chỉ gộp đỉnh fix
  vào positions để pipeline đo lại, không gắn mesh fix vào viewer như trang
  mocap-skinbind.
- Chưa kiểm trên điện thoại thật (chỉ headless Chromium + VM); kiểm trình
  duyệt live trên điện thoại vẫn chờ user.
