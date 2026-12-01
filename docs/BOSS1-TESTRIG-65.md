# BOSS1-TESTRIG-65 — Test Rig tụt 88 → 65 sau remap tay: chẩn đoán + sửa

Ngày: 2026-12-01. Builder 6 (lỗi 6, vòng boss1-Walk). File đo:
`boss1_rigged_14clips_SMOOTHED.glb` (22 xương, 38.764 verts, 50.000 tris, skin thật).
KHÔNG đẩy GitHub. Bằng chứng: `~/workspace/fix-boss1-walk-test/testrig65/`.

## Kết luận: (A) LỖI CÁCH ĐO — không phải hình học rig

Điểm 88 bị **thổi phồng đúng 30 điểm free**; điểm 65/66 mới là điểm đo thật.
Cùng 1 file, cùng mesh/skin/xương — giữa 2 lần đo chỉ đổi `state.mapping`
(5/23 → 21/23), không có gì của rig thay đổi. Sau sửa: 5/23 → **68 FAIL**,
21/23 → **76 PASS**, chạy lại 21/23 vẫn 76 (ổn định).

## 1. Luồng đo chính xác (đã đọc code)

- `js/app.js` `collectTestRigInput()` (dòng ~2363): lấy world positions +
  indices + `skinIndex`/`skinWeight` thật từ SkinnedMesh, vị trí xương thế
  giới từ skeleton, và **`mapping: state.mapping.map`**. Đo trên tư thế
  HIỆN TẠI của viewer (matrixWorld lúc bấm) — không reset về bind pose.
- `js/testrig-measure.js` `measureTestRig()`:
  - `resolveBone(role, jointPositions, mapping)`: mapping trước, rồi fallback
    danh sách tên `ROLE_BONES` (`UpperArm_L`, `LeftArm`, … — KHÔNG có tên
    Blender `UpperArm.L` / `UpperArmL`).
  - 14 pose-check: xương thiếu → `{passed: false, p95: null, max: null,
    reason: 'missing bone for role …'}` — FAIL, không cho điểm free.
    Pose-check **không cộng vào điểm 8-test**.
  - Stretch (2 test trong điểm): extreme pose Head yaw 90° + pitch 20° +
    UpperArm_L raise 120°, đo bằng neighbor-instability (p95/max). Cần
    resolve được `head` + `upperArmL`; không resolve được → `stretchP95 /
    stretchMax = null`, ghi vào `unmeasured`.
  - Symmetry: `SYMMETRY_PAIRS` chỉ có tên Mixamo + underscore; không cặp
    nào khớp → `symmetryDiff = null`.
  - Rest pose giả định: nhân vật mặt +Z, tay chân thả −Y (các góc pose xoay
    quanh trục thế giới của rest pose).
- `js/testrig.js` `scoreTestRig(m)` — 8 test, 100 điểm. Cách xử lý `null`:
  weights → 0, unweighted → 0, joints-inside → 0, symmetry → 0 (coi như
  diff = 1), neck → 0 — **chỉ riêng stretch mặc định `null → 1.0` (hoàn
  hảo): 15 + 15 điểm**. (`feetMinY null → 10` là cố ý cho dạng floating,
  không đổi.)

## 2. Cơ chế tụt điểm (đã tái hiện Node + trình duyệt thật, số khớp nhau)

| | mapping 5/23 (trước remap) | mapping 21/23 (sau remap) |
|---|---|---|
| Điểm live 2026-12-01 07:42 | **88 PASS** | **65 FAIL** |
| Tái hiện Node (này) | **88 PASS** | **66 FAIL** |
| Tái hiện trình duyệt thật (này) | **88 PASS** | **66 FAIL**, chạy lại vẫn 66 |
| Poses | 4/14 | 11/14 |
| Stretch p95 / max (điểm) | null/null → **15 + 15 free** | p95 2.60 / max 15.26 → **4 + 4.3** |
| Joints-inside | 13/15 (19/22) | 13/15 (19/22) — không đổi |
| Symmetry | 0/10 (`null`) | 0/10 (`null`) — không đổi |
| Còn lại | 15+10+10+10 = 45 | 45 — không đổi |

Kế toán chênh lệch: 88 − 66 = 22 điểm = đúng **30 − 8,3 điểm stretch**.
Mọi test khác giống hệt nhau giữa 2 lần đo.

Giả thuyết trong nhiệm vụ ("chân chưa map thì pose-check chân bị bỏ qua
cho điểm free") là **SAI về cơ chế**: ở 5/23, 10/14 pose FAIL với reason
`missing bone` (chân + tay đều không đo được, poses 4/14), không pose nào
được điểm free. Điểm free nằm ở **2 test stretch trong điểm 8-test**:
extreme pose cần `upperArmL`, ở 5/23 không resolve được (mapping null +
fallback tên không có `UpperArm.L`) nên stretch = `null`, và
`scoreTestRig` dịch `null` thành 1.0 hoàn hảo. Ngược lại, ở 21/23 stretch
được đo thật (p95 2,60, max 15,26) nên chỉ còn 8,3/30.

Chênh 1 điểm live (65) vs tái hiện (66): live joints-inside 12,3/15
(18/22) vs tái hiện 13/15 (19/22), stretch p95 live ~2,8 vs 2,60.
Do 1 khớp biên lật (xem §4) và/hoặc live đo lúc nhân vật không ở đúng
bind pose (Test Rig đo tư thế hiện tại của viewer — xem "Giới hạn còn
lại"). Không đổi kết luận.

## 3. Hình học chân đo bằng số (không phải nguyên nhân tụt)

- Lúc nghỉ: đùi nghiêng khỏi phương thẳng đứng 2,72°, cẳng chân 5,91°,
  gối gần thẳng (lệch 8,5°); dài đùi L/R = 0,2202/0,2202 m, cẳng chân
  0,1458/0,1458 m, cánh tay trên 0,2730/0,2730 m — **đối xứng gương hoàn
  hảo, xương đặt thẳng, không biến dạng vị trí**.
- Khớp ngoài mesh (19/22 trong): Root (y=0, gốc mặt đất — ngoài mesh là
  đúng) + Toe.L + Toe.R (đầu ngón chân thò khỏi mesh).
- 3 pose chân FAIL ở 21/23 đều **p95 đạt, chỉ max vượt ngưỡng 20** (tự
  định nghĩa): Leg L raise p95 1,19 / max 21,39; Leg R raise p95 1,34 /
  max 23,93; Knee L bend p95 1,13 / max 20,22. Đỉnh tệ nhất là **1 đỉnh
  duy nhất >20 mỗi pose**, nằm ở sau mông/đuôi (z ≈ −0,25…−0,30, y ≈
  0,17–0,19), weight 100% đùi — đỉnh biên skin, không phải xương đùi/
  cẳng chân đặt sai. Squat đạt (p95 1,76 / max 16,01).
- Stretch extreme pose thật (p95 2,60 / max 15,26; edge p95 1,36 / max
  10,76): đỉnh tệ nhất ở biên vai/cổ/đầu (weight trộn Spine/UpperArm/
  Neck/Head) — skin biên thật, đo đúng sau khi mapping đủ.

## 4. Sửa (2 chỗ, chỉ đo — không chạm rig/mapping/retarget)

### (1) `js/testrig.js` — stretch chưa đo được = 0 điểm (nguyên nhân tụt)

```js
// BOSS1-TESTRIG65-FIX 2026-12-01: unmeasured stretch scores 0, NOT perfect.
const p95 = m.stretchP95 == null ? Infinity : m.stretchP95; // was: ? 1
const mx  = m.stretchMax  == null ? Infinity : m.stretchMax; // was: ? 1
```

2 dòng đổi + 7 dòng comment. `measureTestRig` cố ý trả `null` để "không
đo được chứ không đoán 1.0" (xem comment trong file đó) — nhưng phía chấm
lại dịch `null` thành 1.0, đúng ý định bị đảo ngược. Sửa ở phía chấm là
chỗ đúng (mọi caller của `scoreTestRig` cùng hưởng; sửa ở `measure`
bằng sentinel số sẽ làm bẩn hợp đồng "unmeasured = null"). Các test
`null → 0` khác giữ nguyên. Không sửa `feetMinY null → 10` (cố ý cho
dạng floating).

### (2) `js/testrig-measure.js` — `SYMMETRY_PAIRS` thêm tên Blender

Thêm 6 cặp (dotted `UpperArm.L/LowerArm.L`, `UpperLeg.L/LowerLeg.L`,
`LowerLeg.L/Foot.L` + dotless `UpperArmL…` — GLB gốc mang dạng dotted,
THREE skeleton trong trình duyệt mang dạng dotless). Rig đối xứng gương
hoàn hảo nhưng `symmetryDiff` trả `null` → 0/10 ở cả hai lần đo; sau sửa
đo được 0 → **10/10**. Lỗi này không gây tụt (có ở cả hai lần), nhưng là
điểm sai 10 điểm cùng họ (danh sách tên không phủ quy ước Blender) nên
sửa cùng vòng, tách riêng để revert độc lập được.

Không sửa `ROLE_BONES`: theo đúng yêu cầu, ở 5/23 xương tay/chân chưa
map phải được phản ánh là "chưa đo được" (FAIL), không phải tự đo bằng
tên để cho điểm.

## 5. Kết quả sau sửa

| | 5/23 | 21/23 | 21/23 chạy lại |
|---|---|---|---|
| Node | **68 FAIL** (stretch 0+0, symmetry 10, poses 4/14) | **76 PASS** (stretch 4+4,3, poses 11/14, unmeasured []) | 76, 11/14 |
| Trình duyệt thật (headless Chromium, server local) | **68 FAIL** | **76 PASS** | **76 PASS** |

Remap giờ **cải thiện** điểm thật (68 → 76) thay vì làm tụt (88 → 66).
Nút "Vẫn chấp nhận bộ xương" hiện ở 68, ẩn ở 76 — đúng hành vi theo
điểm. Ảnh tự xem: `testrig65/shot-02-testrig-21.png` (76, không nút
chấp nhận) và `shot-03-testrig-5.png` (68, có nút chấp nhận);
`shot-04-testrig-21-again.png` (76 lặp lại).

## 6. Test

- Mới `test/test-testrig-65.js`: **27 PASS / 0 FAIL** — assert stretch
  null → 0 điểm (không còn 15 free), boss1 5/23 = 68 / poses 4/14
  (10 pose missing-bone), 21/23 = 76 / poses 11/14, symmetry = 0 trên
  cả 2 dạng tên, baseline số đo chân (leg raise/knee p95/max, stretch,
  joints-inside 19/22), đo lại ổn định, remap cải thiện điểm.
- Cũ, trước → sau sửa: `test/test-testrig.js` **38/0 → 38/0**,
  `test/test-animation-recheck.js` **86/0 → 86/0** (không đổi).
- `node --check` sạch cả 2 file sửa. Không đẩy GitHub.

## 7. Giới hạn còn lại (không thuộc lỗi 6)

- Test Rig đo **tư thế hiện tại của viewer**, không reset về bind pose:
  nếu đang phát clip (ví dụ Walk) lúc bấm, số lệch ~1 điểm (giải thích
  live 65 vs tái hiện 66) và 1 khớp biên (Root/Toe) có thể lật
  inside/outside. Muốn số lặp lại tuyệt đối phải đo ở bind pose — việc
  riêng, không sửa trong vòng này.
- Điểm thật sau remap là 76 PASS nhưng stretch vẫn yếu (p95 2,60 /
  max 15,26) và 3 pose chân FAIL ở max (1 đỉnh biên/pose, sau mông).
  Đó là skin biên thật, không phải lỗi đo — thuộc nhóm hình học/skin
  nếu muốn cải thiện tiếp (đỉnh sau mông z ≈ −0,25…−0,30 weight 100%
  đùi; biên vai/cổ/đầu). Không có handoff riêng vì kết luận là (A);
  số đo chi tiết ở §3 + `testrig65/detail-node.mjs` + test baseline.
- Tên xương trình duyệt là dotless (`UpperArmL`) trong khi GLB là
  dotted (`UpperArm.L`) — chưa tìm ra chỗ lột dấu chấm lúc import
  (không thuộc phạm vi lỗi 6; builder mapping đã ghi nhận dị biệt
  19-vs-21/23 này). Sửa symmetry phủ cả 2 dạng nên không ảnh hưởng.
- Ngưỡng pose max ≤ 20 và p95 ≤ 2,0 là tự định nghĩa (không phải chuẩn
  3DLabTools); leg raise/knee chỉ vượt max ở 1 đỉnh — có thể xem lại
  ngưỡng max khi nhóm skin xử lý đỉnh biên.
