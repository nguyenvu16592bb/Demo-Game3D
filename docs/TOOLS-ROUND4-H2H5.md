# TOOLS — Vòng 4: H2 + H5 (Test Rig đo thật trên trình duyệt + pose check)

Ngày: 2026-11-29. Text-only, 0 binary, KHÔNG commit, KHÔNG đẩy GitHub
(làm trên working tree, commit `933ab033` vẫn là head).

## 1. Vấn đề (trước vòng này)

- **H2:** `js/app.js onTestRig` (bản chạy trên điện thoại) dùng hằng số:
  `jointsInsideFrac: neck.usable ? 0.95 : 0.4`, `symmetryDiff: 0.02`,
  `weightMaxDev: 0`, `unweightedFrac: 0`, stretch ước từ tỉ lệ đỉnh xa
  khớp (`farFrac`). Chỉ `feetMinY` và `neckVertsNear` là đo thật. Điểm
  user thấy trên điện thoại không phản ánh skin thật — trong khi Node
  harness (`test/test-nv2.js`) đã đo LBS thật. Hai đường điểm khác nhau.
- **H5:** `js/testrig.js` chỉ có 8 test tĩnh, không pose check nào. Tool
  thật chạy 14 pose check (NeckFix: 2/14 passed).

## 2. Cách sửa — một module đo chung cho cả hai đường

Mới: **`js/testrig-measure.js`** (pure — KHÔNG import three, KHÔNG DOM,
chạy được cả Node lẫn trình duyệt). `test/test-nv2.js` và `js/app.js
onTestRig` cùng gọi `measureTestRig(plainData)` rồi `scoreTestRig(m)` —
số trên điện thoại LÀ số harness đo. Các hàm đo thuần được tách từ
`test/test-nv2.js` sang đây, không nhân đôi logic:
`rotVec`, `applyPosePoint`, `edgeStretch`, `buildSamples`, `poseSamples`,
`neighborRatiosGrid`, `symmetryDiff` (mở rộng), cộng hàm mới
`measureTestRig`, `jointsInsideFrac`, `resolveBone`, `POSES`.

Helper GLB dùng chung cho hai harness Node: **`test/glb-read.js`**
(`parseGLB`, `readAccessor`, `nodeWorlds`, `applyMat`) — tách từ
`test/test-nv2.js`, `test/test-testrig.js` import dùng chung thay vì
copy lại code parse GLB.

### Input của `measureTestRig` (plain data, không THREE)

| Trường | Nguồn (trình duyệt) | Nguồn (Node) |
|---|---|---|
| `positions` (flat world xyz) | `geometry.attributes.position` × `matrixWorld` của từng mesh | GLB `POSITION` × node world |
| `indices` (tam giác, có thể null) | `geometry.index` (hoặc sinh tuần tự nếu mesh không index) | GLB `indices` + offset |
| `skinJoints` / `skinWeights` (n×4, có thể null) | `skinIndex` / `skinWeight` của SkinnedMesh | GLB `JOINTS_0` / `WEIGHTS_0` |
| `jointNames` | `skeleton.bones[].name` | `skin.joints` node names |
| `jointPositions` (map tên → [x,y,z]) | `bone.matrixWorld` (phần tử 12/13/14) | node world translation |
| `segments` [{a, b, joint}] | rig sinh ra (`state.generatedRig`) | rig sinh ra (`generateRig`) |
| `height`, `feetMinY` | `state.character` (đã đo lúc import) | bbox |
| `neckVertsNear` / `headVertsNear` | `state.neckCheck` | `checkNeckHeadGeometry` |
| `mapping` | `state.mapping.map` (`autoMap`) | `autoMap(...).map` |

Với rig sinh ra (không có skeleton thật trong THREE object): khớp lấy
từ rig (model space: chân y=0, x căn giữa — cùng placement Node
harness đo trên NeckFix), skin là nearest-bone từ `segments` (tái dùng
`js/rig.js skinWeights`, 2-bone inverse-distance), skin thật trong
`characterObj` được bỏ qua — vì rig sinh ra mới là đối tượng cần test.

### Cách đo từng chỉ số (8 test — thang điểm KHÔNG đổi)

| Test | Cách đo |
|---|---|
| Skin weights sum to 1.0 | `max \|sum − 1\|` trên từng đỉnh từ skin attributes thật; khi skin null thì từ nearest-bone weights (maxDev ≈ 0). |
| Unweighted verts | Tỉ lệ đỉnh có trọng số max = 0 (từ skin attributes / nearest-bone). |
| Joints inside mesh | **Point-in-mesh bằng ray casting (MỚI):** mỗi khớp bắn 3 tia +X/+Y/+Z, tia có số giao điểm lẻ = inside, đa số 2/3 quyết định. Tam giác tiền lọc bằng AABB nên vẫn nhanh trên mesh 50k tris. Gốc tia jitter ~0.1–0.3 mm ở 2 trục vuông góc — nếu không, tia đi đúng qua cạnh chung/đỉnh chung của 2 tam giác bị đếm 2 lần và lật parity (đã bắt được bằng test khối cube: tâm cube đúng (0.5,0.5,0.5) bị báo outside trước khi jitter). Nếu `indices` null → `null` + ghi vào `unmeasured`, KHÔNG đoán. |
| Feet on ground | `feetMinY` (min Y của positions). |
| Symmetry | Chênh lệch tương đối lớn nhất của độ dài segment trái/phải, trên **cả 2 cách đặt tên**: Mixamo (`LeftArm/LeftForeArm`, `LeftUpLeg/LeftLeg`, `LeftLeg/LeftFoot`) và rig tự sinh (`UpperArm_L/ForeArm_L`, `Thigh_L/Calf_L`, `Calf_L/Foot_L`). Không có cặp nào đo được → `null` (trước đây hardcode 0). |
| Neck/Head geometry | Số đỉnh trong 0.05 m của điểm ứng viên cổ/đầu (cùng điểm + bán kính với `js/rig.js checkNeckHeadGeometry`). |
| Stretch p95 / max | LBS trên pose cực trị (Head yaw 90° + pitch 20°, UpperArm_L raise 120°): edge-length trên tam giác mẫu VÀ neighbor-displacement instability (grid 0.02 m, 8 đỉnh gần nhất). Điểm lấy số neighbor, như trước. |
| (không đo được) | Trường nào không đo được trả `null` và liệt kê trong `m.unmeasured`; UI hiển thị "Chưa đo được (không ghi điểm như đo thật)" thay vì số giả. File không rig: skin/joints/symmetry/stretch đều `null`, pose 0/14, KHÔNG throw. |

**Không có skin thì không đo stretch/pose:** khi không có trọng số,
LBS là phép đồng nhất (p95 ≈ 1) nên sẽ giả vờ "đạt" — code chặn
trường hợp này: stretch/pose trả về `unmeasured` / `passed: false,
reason: 'no skin weights'`.

## 3. H5 — 14 pose check

`POSES` trong `js/testrig-measure.js`. Mỗi pose xoay xương theo ROLE
(`head`, `upperArmL/R`, `foreArmL/R`, `thighL/R`, `calfL/R`, `spine`,
`chest`), resolver `resolveBone` đi qua `mapping` (autoMap) trước rồi
fallback theo tên (Mixamo ↔ Standard 64); `chest` fallback xuống
`Spine02`/`Spine` trên rig Mixamo (không có Chest) nên pose vẫn chạy
được thay vì fail vì thiếu xương. Trục là trục world ở tư thế nghỉ
(nhân vật nhìn +Z, +X là bên trái, tay/chân buông −Y):
raise = xoay ngang quanh Z (bên phải đổi dấu), forward = vung về
trước quanh X (−90° đưa chi đang buông xuống về +Z), bend khuỷu về
trước −°, gập gối về sau +°.

| # | id | Tư thế | Ngưỡng pass |
|---|---|---|---|
| 1 | `head-yaw-90` | Head yaw 90° (quanh Y) | p95 ≤ 2.0 và max ≤ 20 |
| 2 | `head-pitch-30` | Head pitch 30° (quanh X) | p95 ≤ 2.0 và max ≤ 20 |
| 3 | `armL-raise-120` | Tay trái nâng ngang 120° (Z +120°) | p95 ≤ 2.0 và max ≤ 20 |
| 4 | `armR-raise-120` | Tay phải nâng ngang 120° (Z −120°) | p95 ≤ 2.0 và max ≤ 20 |
| 5 | `armL-forward-90` | Tay trái vung trước 90° (X −90°) | p95 ≤ 2.0 và max ≤ 20 |
| 6 | `armR-forward-90` | Tay phải vung trước 90° (X −90°) | p95 ≤ 2.0 và max ≤ 20 |
| 7 | `legL-raise-90` | Chân trái nâng trước 90° (X −90°) | p95 ≤ 2.0 và max ≤ 20 |
| 8 | `legR-raise-90` | Chân phải nâng trước 90° (X −90°) | p95 ≤ 2.0 và max ≤ 20 |
| 9 | `squat` | Squat: 2 đùi trước 60° + 2 cẳng chân sau 60° | p95 ≤ 2.0 và max ≤ 20 |
| 10 | `spine-twist-45` | Xoay cột sống 45° (quanh Y) | p95 ≤ 2.0 và max ≤ 20 |
| 11 | `spine-bend-30` | Gập cột sống trước 30° (quanh X, role `chest`) | p95 ≤ 2.0 và max ≤ 20 |
| 12 | `elbowL-bend-120` | Gập khuỷu trái 120° (X −120°) | p95 ≤ 2.0 và max ≤ 20 |
| 13 | `elbowR-bend-120` | Gập khuỷu phải 120° (X −120°) | p95 ≤ 2.0 và max ≤ 20 |
| 14 | `kneeL-bend-90` | Gập gối trái 90° (X +90°) | p95 ≤ 2.0 và max ≤ 20 |

Mỗi pose: xoay xương → chạy LBS trên mẫu (cap 4000 đỉnh) → đo
neighbor-instability (cùng phép đo với stretch chính). Pass khi
**p95 ≤ 2.0 VÀ max ≤ 20** (`POSE_P95_MAX` / `POSE_MAX_MAX` trong code).
Ngưỡng là tự định nghĩa (như điểm 8 test): pose cực trị chính đo được
p95 1.27–1.80 / max 9.80–28.30 trên nv2, nên ngưỡng này chỉ fail pose
khi có vùng thật sự rách — một pose đơn lẻ khó vượt max 20, nhưng p95
vẫn bắt được vùng biên xương rộng (xem squat bên dưới).

**Pose check báo riêng, KHÔNG cộng vào điểm:** `scoreTestRig` vẫn 8
test, tổng 100, PASS ≥ 70 — không phá hiệu chuẩn hiện có.
`measureTestRig` trả thêm `poseChecks {passed, total: 14,
results: [{id, label, passed, p95, max, reason}]}`; UI hiển thị
"Kiểm tra tư thế: X/14 passed" + liệt kê pose fail (p95/max); harness
báo cùng số.

## 4. Bảng số đo nv2 (trình duyệt vs Node — giống hệt nhau)

Chạy `node test/test-testrig.js` (đường trình duyệt: lắp plain data từ
GLB theo đúng cách `collectTestRigInput` làm từ THREE) và
`node test/test-nv2.js` (đường Node). Hai đường dùng chung module +
chung dữ liệu nên số khớp từng điểm (không chỉ ±5).

| File | Đường | Test Rig | Joints-inside (ray-cast) | Symmetry | Stretch p95 / max | Pose |
|---|---|---|---|---|---|---|
| nv2_1.glb (gốc, 0 xương) | Browser | 40/100 FAIL (không rig) | không đo được (no joints) | không đo được | không đo được (no skin) | **0/14** |
| nv2_1.glb | Node | NOT TESTED (no rig) — `measureTestRig` không throw, 0/14, unmeasured liệt kê đủ | — | — | — | 0/14 |
| nv2_Rigged.glb (21 xương Mixamo, skin thật) | Browser | **75/100 PASS** | 21/21 | 0.0000 | 1.80 / 28.30 | **13/14** |
| nv2_Rigged.glb | Node | **75/100 PASS** | 21/21 | 0.0000 | 1.80 / 28.30 | **13/14** |
| nv2_NeckFix.glb (+ rig Standard 64 tự sinh, skin nearest-bone) | Browser | **83/100 PASS** | 55/64 | 0.0000 | 1.27 / 9.80 | **13/14** |
| nv2_NeckFix.glb | Node | **83/100 PASS** | 55/64 | 0.0000 | 1.27 / 9.80 | **13/14** |

Pose fail duy nhất ở cả 2 file rigged: **`squat`** (file2 p95 2.30,
max 17.96; file3 p95 2.53, max 11.18 — p95 vượt ngưỡng 2.0, max vẫn
trong ngưỡng). Squat xoay 4 khớp cùng lúc nên nhiều đỉnh nằm trên biên
xương hơn các pose 1 khớp; 13 pose còn lại đều pass (p95 1.00–1.79).

### Vì sao file3 đổi 85 → 83/100 (điểm đổi, đã ghi rõ)

Hằng số cũ `jointsInsideFrac: 0.95` (14.3 điểm) được thay bằng số đo
ray-cast thật: **55/64 = 0.859** (12.9 điểm) → tổng 85 → **83** (vẫn
PASS, vẫn trong ±5 so với mốc ~85). 9 khớp ngoài mesh đều là khớp do
rig sinh ra đặt theo tỉ lệ chiều cao, không fit theo mesh:
`ForeArm_L/R`, `Hand_L/R`, `ForeArmTwist_L/R`, `Thumb02_L/R`
(tay orc chibi khép sát thân hơn vị trí tỉ lệ ±0.20–0.25H),
`Calcaneus_L` (gót sau, ngoài mặt bàn chân). `Calcaneus_R` thì
inside — mesh hơi bất đối xứng / khớp nằm sát mặt nên ray-cast có thể
lật ở biên (xem "Giới hạn còn lại"). Symmetry đo thật = 0.0000
(thay hardcode 0 — trùng số nhưng nay là số đo). Các số khác không
đổi: instability p95 1.27 / max 9.80, edge max 22.85.

### Lệch với tool thật — vẫn lệch, đã đo, KHÔNG ép điểm

| | Clone (đo thật) | 3DLabTools thật |
|---|---|---|
| NeckFix Test Rig | **83/100 PASS** | **FAIL 68/100** (max stretch 110×, p95 ~1.45) |
| NeckFix pose check | **13/14 passed** | **2/14 passed** |

Cùng một nguyên nhân như đã ghi ở vòng 3: tool thật fail vì **skin
của chính tool đó** trên trụ cổ/core thêm vào (max 110×), không phải
vì skeleton (64 joints + 23/23 mapping đều khớp). Skin nearest-bone
2-bone của clone mượt hơn (max 9.80×, p95 1.27) nên cả điểm lẫn pose
đều cao hơn. Ép clone về 68 hay 2/14 tức là phạt một rig mượt hơn —
bản clone báo đúng số đo của nó. Muốn khớp 68/2/14 thì phải làm skin
cứng hơn như tool thật — không nên.

## 5. File đổi

| File | Đổi |
|---|---|
| `js/testrig-measure.js` (MỚI) | Module đo chung (pure, không THREE): `measureTestRig`, `POSES` (14), `POSE_P95_MAX=2.0`, `POSE_MAX_MAX=20`, `EXTREME_POSE`, `resolveBone`, `jointsInsideFrac` (ray-cast + jitter), `symmetryDiff` (2 cách đặt tên), `edgeStretch` / `buildSamples` / `poseSamples` / `neighborRatiosGrid` / `rotVec` / `applyPosePoint` (chuyển từ `test-nv2.js`). |
| `js/app.js` | `onTestRig`: bỏ HẾT hằng số, gọi `measureTestRig(collectTestRigInput())`. Mới `collectTestRigInput()`: positions/indices/skin từ `characterObj` (world qua `matrixWorld`, không import THREE), khớp từ skeleton hoặc rig sinh ra. Panel Validation hiển thị "Kiểm tra tư thế: X/14 passed" + pose fail + dòng "Chưa đo được…" khi có field `null`. |
| `js/state.js` | Thêm `poseChecks`, `testRigUnmeasured`, `testRigSkinSource` vào `freshState` + `resetForNewCharacter`. |
| `js/testrig.js` | KHÔNG đổi (vẫn 8 test, tổng 100, PASS ≥ 70). |
| `test/test-nv2.js` | Import đo từ `js/testrig-measure.js` + parse GLB từ `test/glb-read.js`; xóa các hàm đo/parse cục bộ. File2/file3 dùng `measureTestRig` qua `buildMeasureInput`; file3 bỏ hardcode 0.95/0; file1 thêm check `measureTestRig` không throw trên file không rig. Note cuối `test-nv2.json` viết động theo số đo mới. |
| `test/test-nv2.json` | Ghi lại: file2 75/100 + poses 13/14, file3 83/100 + poses 13/14, `testRigMeasured` đầy đủ (ray-cast, symmetry, poseChecks). |
| `test/glb-read.js` (MỚI) | `parseGLB`, `readAccessor`, `nodeWorlds`, `applyMat` dùng chung cho harness Node. |
| `test/test-testrig.js` (MỚI) | 38 assert (xem §6). |
| `docs/PHASES.md` | Phase 6: bảng nv2 cập nhật 83/100 + poses 13/14; mục lệch bổ sung pose check; Kiểm chứng thêm `test-testrig.js`. |
| `docs/WEAKNESSES.md` | H2 + H5 đánh dấu ĐÃ SỬA 2026-11-29 (vòng 4). |

## 6. Kiểm chứng

- `node --check` toàn bộ `js/*.js` + `test/*.js`: sạch.
- Mỗi harness chạy 2 lần, số PASS giống hệt nhau:

| Harness | Lần 1 | Lần 2 |
|---|---|---|
| `test/test-testrig.js` (MỚI) | 38 PASS / 0 FAIL | 38 PASS / 0 FAIL |
| `test/test-nv2.js` | 19 PASS / 0 FAIL (cũ 16, +3 check mới: file1 graceful, 2× pose 14/14) | 19 PASS / 0 FAIL |
| `test/test-phases.js` | 70 PASS / 0 FAIL | 70 PASS / 0 FAIL |
| `test/test-animation-recheck.js` | 86 PASS / 0 FAIL | 86 PASS / 0 FAIL |

`test-testrig.js` gồm: (a) browser-path vs Node-path trên cả 3 file nv2
(điểm khớp chính xác, pose khớp chính xác; ±5 so với mốc ~75/~85);
(b) 14 pose đều chạy, `passed` nguyên 0..14, file3 báo đúng 13/14 đo
được (không ép 2/14); (c) assert không còn hằng số trong `onTestRig`
(grep `jointsInsideFrac` / `symmetryDiff` / `0.95` /
`weightMaxDev:` trong thân hàm = 0, và hàm gọi `measureTestRig`);
(d) `scoreTestRig` vẫn 8 test, tổng max 100, pose không nằm trong
score; cộng test tổng hợp ray-casting (khối cube: tâm inside, điểm
xa outside; `indices` null → unmeasured), symmetry 2 cách đặt tên,
`resolveBone` (mapping ưu tiên, `chest` fallback `Spine02`).

Thời gian chạy: `test-nv2.js` ~12.5 s (cũ ~3.1 s — thêm 14 pose × 2
file + ray-cast), `test-testrig.js` ~13 s. Chấp nhận được cho harness.

## 7. Giới hạn còn lại

- **Ray-cast joints-inside nhạy với khớp nằm sát mặt mesh.** Mesh nv2
  không kín hoàn toàn (open edges) nên một khớp đúng trên bề mặt có
  thể lật verdict theo hướng tia; jitter + đa số 2/3 tia giảm nhưng
  không triệt tiêu hoàn toàn (ví dụ `Calcaneus_L` outside trong khi
  `Calcaneus_R` inside). Đây là đo thật có nhiễu biên, không phải hằng
  số — ghi rõ để không ai đọc 55/64 như số tuyệt đối.
- **Vị trí khớp rig sinh ra là ước lượng theo tỉ lệ chiều cao, không
  fit mesh.** 9 khớp ngoài mesh ở file3 là hệ quả của việc đó, không
  phải lỗi đo. Fit khớp theo mesh (kéo khớp vào trong volume) là việc
  vòng sau, nếu user muốn.
- **Ngưỡng pose (p95 ≤ 2.0, max ≤ 20) là tự định nghĩa**, hiệu chuẩn
  trên nv2 — chưa đối chiếu với ngưỡng thật (tool thật không công bố
  ngưỡng pose). Squat fail ở p95 2.30/2.53 là gần ngưỡng; đổi ngưỡng
  sẽ đổi số pose pass.
- **Chưa thử trên điện thoại thật / trình duyệt thật.** `onTestRig`
  mới chạy ray-cast 64 khớp × 3 tia trên mesh 50k tris + 14 pose ×
  4000 mẫu ngay khi bấm nút — trên Node mỗi file mất vài giây (cả
  `test-nv2.js` ~12.5 s cho 2 file); trên điện thoại có thể chậm hơn, cần user bấm thử qua GitHub Pages sau khi
  đẩy. Nếu chậm quá, giảm `poseSampleCap` (mặc định 4000) hoặc chạy
  bất đồng bộ là việc vòng sau.
- **Lệch với thật vẫn còn (đã đo, không ép):** clone 83/100 PASS +
  13/14 pose vs thật FAIL 68/100 + 2/14 pose — cùng nguyên nhân skin
  (xem §4).
- `test-phases.js` trong `docs/PHASES.md` còn ghi "54 assert" (số cũ
  từ trước vòng 3); thực tế hiện 70 assert — đã sửa trong lần cập
  nhật này.
