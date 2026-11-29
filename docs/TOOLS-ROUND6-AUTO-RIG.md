# Auto Rig — xương THREE thật + da Bone Heat + nút Bind riêng

> Nút **Auto Rig** (1 bấm: tự động hết) + nút **Bind** riêng (chỉ bước gắn da
> vào xương, chạy lại được) + **Weight Paint** + kéo marker chỉnh khớp +
> **Calibrate** + cleanup kiểu Rokoko + xuất **BVH** + preset **UE5 Manny** +
> wizard **AccuRIG 5 bước**. Tất cả chạy ngay trong trình duyệt, không cài
> thêm gì, không gọi server.

## 1. Vấn đề gốc nó sửa

Nút cũ "Tạo bộ xương & Skin" (`onGenerateRig`) chỉ tính **vị trí khớp** bằng
`generateRig()` + trọng số `skinWeights()` rồi lưu vào `state` — trong scene
không có xương THREE thật nào. Kết quả: mesh **đứng yên** khi phát clip (xem
`docs/TOOLS-ROUND6-RIG-VIEWPORT.md`: overlay xương tĩnh ở T-pose, mesh không
biến dạng). Muốn "da dính vào xương, cử động theo xương" thì phải có
`THREE.Skeleton` + `SkinnedMesh` thật — đó là phần mới chính của vòng này.

## 2. Nút Auto Rig — pipeline 1 bấm (11 bước)

Nút `#btn-auto-rig` — "Auto Rig — Xương + da thật (1 bấm)", trong tab Rig,
ngay dưới ô chọn số ngón tay. Một lần bấm chạy hết, báo tiến độ từng bước
trong `#auto-rig-status` + toast, từng bước đều có số đo thật trong tab Rig
(mục "Auto Rig — ✓/✗"):

| Bước | Việc làm | Đo được |
|---|---|---|
| 1. check | Nhân vật đã tải chưa | tên file, số verts, chiều cao |
| 2. neck / keep-rig | File rigged sẵn → **giữ nguyên xương**, không tạo lại. File chưa rig → kiểm tra cổ/đầu (`checkNeckHeadGeometry`); lỗi thì **tự sửa cổ** bằng `js/neck-autofix.js` rồi làm tiếp, không dừng chờ user | Neck/Head số đỉnh trước → sau |
| 3. prebind | Bake transform (kiểu Blender Ctrl+A) + kiểm tra mật độ topology ở khớp khuỷu tay/đầu gối | số mesh đã bake, khớp đủ/thưa đỉnh |
| 4. generate | `generateRig` theo profile đang chọn (mặc định Standard 64) + da **Bone Heat trên TOÀN BỘ verts** (chia lô 5.000, không còn mẫu 4.000 như nút cũ) | số khớp, số verts, đỉnh chưa gán, lệch tổng |
| 5. bind | **Bind Mesh** — dựng cây `THREE.Bone`, chuyển mesh thành `SkinnedMesh`, ghi `skinIndex`/`skinWeight`, `skeleton.bind()` | số xương, số mesh, kiểm tra skin hợp lệ (≤4 xương/đỉnh, tổng = 1) |
| 6. verify | Xoay 1 xương 30° rồi đo đỉnh mesh dịch chuyển, trả về thì đo lại sai số | dịch tối đa/trung bình, số đỉnh ảnh hưởng, sai số trở về (~0) |
| 7. testrig | Test Rig đo trên **da thật đã bind** (`js/testrig-measure.js`) | điểm /100 + tư thế x/14 |
| 8. autogen | Nếu điểm < 70 hoặc tư thế < 14: chạy Auto Gen (tối đa 3 vòng) rồi **bind lại**; chỉ giữ rig mới khi **đo lại trên da thật** cũng tốt hơn, không thì **hoàn tác về rig cũ** (xem §2.1) | điểm + tư thế trước → sau → đo lại |
| 9. mapping | `autoMap` 23 vai trò | coverage vd 23/23 |
| 10. smoke | Phát thử clip Wave: xoay xương tới đỉnh clip rồi đo mesh | xương, góc đỉnh, dịch tối đa |
| 11. done | Skeleton AVAILABLE, overlay xương tự hiện theo xương thật, nút "Bộ xương" điều khiển được | tổng kết |

### 2.1 Auto Gen chỉ giữ rig mới khi đo lại cũng tốt hơn (lỗi đã sửa)

Bản đầu chấp nhận rig Auto Gen theo điểm "trên lý thuyết" của chính Auto Gen
(`res.after`), nhưng đo lại trên da thật sau khi bind lại có thể **kém hơn**.
Đo thật trên file Rigged import: trước Auto Gen 75/100 (13/14) → "after"
74/100 (14/14) → **đo lại 71/100 (10/14)** — bản đầu vẫn giữ rig kém hơn.
Đã sửa (`js/auto-rig.js`, khối autogen của pipeline): chụp snapshot da trước
khi áp rig mới (`captureSkinSnapshot`); chỉ giữ khi điểm đo lại **tốt hơn hẳn**
(`tr2.score > tr.score` hoặc `tr2.poses > tr.poses`); không thì
`restoreSkinSnapshot` hoàn tác về đúng rig + da cũ, giữ điểm cũ, và báo rõ
trong bước autogen (`kept: false, rolledBack: true`). Kiểm chứng lại trên
file Rigged: giữ **75/100 (13/14)**, `rolledBack: true`.

### 2.2 Kết quả đo thật trên trình duyệt (headless Chromium + CDP, SwiftShader)

| File | Kết quả |
|---|---|
| `nhanvat2_NeckFix.glb` (mesh-only, có cổ thật) | 64 xương, 2 SkinnedMesh, 39.753 verts, 0 đỉnh chưa gán. Test Rig **78/100 (10/14) → Auto Gen → 91/100 (14/14)**. Verify xoay UpperArm_R 30°: dịch tối đa **0,283 m**, trung bình 0,040 m, 2.000/2.000 đỉnh ảnh hưởng, sai số trở về **0**. Smoke clip Wave (đỉnh 120°): dịch tối đa **0,588 m**. Mapping **23/23**. Phát Wave thật: `viewer.playing` chạy, UpperArm_R xoay live (rx 0,10, rz 0,41 rad). |
| `nhanvat2_1.glb` (mesh-only, lỗi cổ) | Tự sửa cổ: Neck **0→319** đỉnh, Head **21→331** đỉnh, rồi rig tiếp không dừng. 64 xương. Test Rig **76/100 (9/14) → Auto Gen → 90/100 (14/14)**. |
| `nhanvat2_Rigged.glb` (rigged sẵn, 21 xương) | **Giữ nguyên xương import** (`keptRig: true`, không tạo lại), 21 xương. Test Rig **75/100 (13/14)**; Auto Gen thử nhưng đo lại kém hơn nên đã hoàn tác (xem §2.1). |

GLB export round-trip (trong trình duyệt): xuất bằng `exportCharacterGLB`
rồi import lại bằng `GLTFLoader` — file **3.293.988 B, 2 SkinnedMesh,
skeleton 64 xương, có `skinIndex` + `skinWeight`, 1 animation
(`basic_wave`, 1 track quaternion)**. Xương + da còn nguyên sau export.

## 3. Automatic Weights kiểu Blender (Bone Heat)

`js/auto-weights.js` — khác nearest-bone cũ (`js/rig.js:320`) ở 3 điểm:

1. **Khoảng cách tới ĐOẠN xương**, không phải tới điểm khớp: mỗi đỉnh tính
   khoảng cách tới từng segment cha→con (vd khuỷu tay nằm giữa 2 segment
   UpperArm và ForeArm).
2. **Falloff mượt**: trọng số `1/(d+ε)²` theo khoảng cách, chuẩn hóa tổng = 1,
   tối đa 4 xương/đỉnh. Đỉnh ở khớp nhận ảnh hưởng **cân bằng từ 2 xương kề**
   nên gập cong tự nhiên thay vì gãy khúc.
3. **Laplacian smoothing** qua đỉnh kề (2 vòng, α = 0,5) để không bị gấp khúc
   ở biên vùng.

Nearest-bone vẫn còn làm **fallback**: Bone Heat lỗi hoặc để lại đỉnh chưa
gán thì tự rơi về nearest-bone (ghi rõ `source` trong báo cáo).

### 3.1 So sánh bằng số (test trên `nhanvat2_NeckFix.glb`, 39.753 verts)

| Đo | Bone Heat | Nearest-bone cũ |
|---|---|---|
| Gập khuỷu tay 90°: giãn mesh p95 (846 tam giác quanh khuỷu) | **1,123×** | 1,150× |
| Độ lệch trọng số giữa các đỉnh kề (càng thấp càng mượt) | **0,1366** | 0,2102 |
| Đỉnh chưa gán / lệch tổng trọng số | 0 / 3,3e-16 | 0 / 0 |
| Số verts có trọng số khác nhau giữa 2 chế độ | 39.753/39.753 verts khác nhau (2 chế độ thực sự khác) | — |

Lưu ý trung thực: ở khuỷu tay, "cân bằng 2 xương" đo được 0% ở cả 2 chế độ
trên file này (không phân biệt được) — đã ghi trong test, không thổi phồng.
Phát hiện thật ghi trong test: các khớp **Calf nằm ngoài mesh** trên file
NeckFix (Calf_L 0 đỉnh lân cận, đỉnh mesh gần nhất cách 0,066 m — áo choàng
che chân, khớp gối đặt theo tỉ lệ chiều cao rơi vào khoảng trống). Pipeline
**cảnh báo** trong báo cáo pre-bind chứ không fail bind.

## 4. Chuẩn bị trước khi Bind (như Blender Ctrl+A)

`normalizeMeshTransforms` (`js/auto-rig.js`): bake matrix thế giới tương đối
của từng mesh vào geometry rồi reset transform về (0,0,0)/(1,1,1) để tư thế
bind sạch; `checkJointDensity` (`js/auto-weights.js`): đếm đỉnh trong bán
kính 0,05×chiều cao quanh khớp khuỷu tay/đầu gối, cảnh báo khớp thưa (vd
Calf trên áo choàng — xem §3.1). Cả hai đều ghi vào báo cáo từng bước.

## 5. Bind kiểu AccuRIG — bước Bind tường minh

Pipeline chạy tới bước **"Bind Mesh (gắn da vào xương)"** và báo rõ (số xương
THREE thật, số mesh, kiểm tra skin) — giống AccuRIG đặt điểm khớp → Bind là
xong. Nếu user đã có rig rồi thì Bind lại được (xem §6).

## 6. Nút Bind riêng — "Bind — Gắn da vào xương"

Nút `#btn-bind-mesh`, trong tab Rig, ngay dưới nút AccuRIG (xem §11 về vị trí
không trùng nút). **CÓ, cần nút này** — vì Bind không chỉ chạy 1 lần trong
Auto Rig: user cần gắn lại sau khi kéo marker chỉnh khớp, sau khi đổi
profile/số ngón, sau khi tô trọng số, hoặc gắn lại khi rig cũ bị lỗi. Nút
Auto Rig giữ nguyên (pipeline 1 bấm, bên trong gọi chung bước Bind này).

Nút Bind **chỉ chạy riêng bước Bind** trên rig hiện tại + vị trí marker hiện
tại — KHÔNG chạy Test Rig / Auto Gen / mapping (những bước đó ở trong Auto
Rig):

1. **Chọn rig**: có rig đã tạo → dùng đúng vị trí marker hiện tại (kể cả vừa
   kéo); file rigged sẵn → giữ xương, chỉ tính lại da rồi bind lại; chưa có
   rig → kiểm tra cổ (+tự sửa nếu lỗi) rồi tạo rig theo profile đang chọn,
   sau đó Bind.
2. **Chọn chế độ trọng số** (`#bind-weight-mode`): Bone Heat (mặc định) hoặc
   nearest-bone (dự phòng) — `computeAutoWeights(..., {mode})`.
3. **Bake transform + kiểm tra topology khớp** như §4.
4. **Snapshot da cũ** trước khi thay (cho Undo 1 lần).
5. **Tính da trên toàn bộ verts** (chia lô) rồi **Bind**: gỡ xương cũ trước
   (`removeBoundSkeleton`) rồi mới dựng xương mới — **không nhân đôi xương**;
   mesh đã là SkinnedMesh thì giữ nguyên mesh, chỉ ghi lại skin attributes +
   bind lại.
6. **Đo và báo ngay trong tab Rig**: số xương, số đỉnh đã gắn, số đỉnh chưa
   gán (= 0 mới đạt), thời gian Bind (ms), phép thử xoay UpperArm 30° → da
   dịch bao nhiêu mm rồi trả về vị trí cũ (sai số ~0).
7. Sau Bind: overlay xương tự hiện trên xương thật, nút "Bộ xương" điều khiển
   được, Test Rig + mapping chạy được trên rig đã Bind (vì `autoRigBound`
   bật, `collectTestRigInput` đo da thật).

### 6.1 Undo 1 lần

Nút `#btn-bind-undo` ("Hoàn tác Bind", chỉ hiện sau khi đã Bind 1 lần):
khôi phục đúng skin + rig + trạng thái trước lần Bind đó
(`captureSkinSnapshot`/`restoreSkinSnapshot` — mảng `skinIndex`/`skinWeight`
cũ theo đúng thứ tự traverse, khớp cũ, `rigStatus` cũ). Nếu trước đó chưa có
skeleton thì Undo gỡ luôn xương (về trạng thái chưa bind). Undo xong snapshot
bị xóa — bấm lần nữa không còn gì để hoàn tác, nút tự ẩn. Bind mới sẽ ghi đè
snapshot cũ. Chạy "Tạo bộ xương & Skin" / Rig AI / Auto Rig cũng xóa snapshot
(vì rig của chúng thay thế rig đã bind).

### 6.2 Khác Auto Rig ở điểm nào

| | Auto Rig | Bind riêng |
|---|---|---|
| Làm gì | Cả pipeline 11 bước (§2) | Chỉ bước gắn da vào xương (§6) |
| Khi nào dùng | Lần đầu, muốn tự động hết | Sau khi kéo marker / đổi profile / tô trọng số / rig cũ lỗi |
| Test Rig + Auto Gen + mapping | Có, chạy luôn | Không — chạy Test Rig / mapping riêng sau khi Bind |
| Chạy lại được | Có (chạy lại cả pipeline) | Có, thay skin cũ, không nhân đôi xương |

### 6.3 Số đo mẫu trên `nhanvat2_NeckFix.glb` (trình duyệt thật)

- Bind lần 1 (Bone Heat): **64 xương, 2 SkinnedMesh, 39.753 verts, 0 đỉnh
  chưa gán, 5 ms**, skin hợp lệ (tối đa 4 xương/đỉnh, lệch tổng 2,2e-16).
  Verify xoay UpperArm_R 30°: dịch tối đa **279,8 mm**, trung bình
  **39,5 mm**, 2.000/2.000 đỉnh ảnh hưởng, **sai số trở về 0,0000 mm**.
- Bind lần 2 liên tiếp: gỡ **64 xương cũ**, bind lại 64 xương — đếm xương
  THREE trong scene vẫn **64** (không nhân đôi), 0 đỉnh chưa gán.
- Chế độ nearest-bone: `skin.sources = "nearest-bone"`, 64 xương, bind được.
- Undo sau Bind: skin trước đó được khôi phục, xương vẫn 64 (vì trước đó đã
  có skeleton), `autoRigBound` vẫn true, nút Undo tự ẩn sau 1 lần dùng.
- Test Node (`test/test-bind-mesh.js`, 20 checks): Bind 2 lần cho cùng 1
  danh sách xương (không tích lũy); kéo Clavicle_L (+0,05 x, +0,02 y,
  mirror sang phải) rồi bind thì local khớp đổi theo và mesh dịch chuyển
  khác hẳn (4.140 verts khác); Undo trả về đúng skin cũ từng đỉnh (so từng
  đỉnh, 39.753 verts); Weight Paint → Bind → Undo vẫn trả về đúng skin cũ;
  đổi 0 ngón → plan 44 xương, không khớp ngón, không parent treo.

## 7. Weight Paint — sửa trọng số trong viewport

Khối `#weight-paint-box` trong tab Rig (dưới nút Bind): chọn xương
(`#wp-bone-select`), cỡ cọ (`#wp-brush-size`, 0,01–0,2 m), độ mạnh
(`#wp-strength`), chế độ Tăng (đỏ) / Giảm (xanh), nút `#btn-weight-paint`
bật/tắt. Khi bật: mesh hiện **màu trọng số theo thời gian thực** (xanh = ảnh
hưởng thấp → đỏ = cao, hàm `weightColor` kiểu Blender), tô chuột lên mesh để
tăng/giảm ảnh hưởng của xương đã chọn, xong chuẩn hóa lại tổng = 1 và cập
nhật skin đã bind; xoay xương kiểm tra lại mượt hơn. OrbitControls tắt trong
lúc tô. Tô xong Test Rig cũ bị vô hiệu (phải chạy lại Test Rig để đo điểm
mới — vì điểm cũ đo trên da cũ).

Đo thật trên trình duyệt: 1 nét tô ở giữa viewport với UpperArm_L → **2.167
verts** được tô; mesh hiện màu trọng số xanh (ảnh hưởng thấp) + overlay xương
vẫn thấy. Test Node (`test/test-auto-rig.js` §H): tô tăng (trọng số 0→1,00
tại tâm), tô giảm, tổng trọng số vẫn = 1, màu 0 = xanh / 1 = đỏ.

Đây là phần sửa cho nách/bẹn khi Automatic Weights chưa đủ 100% — đúng như
user mô tả về Blender Weight Paint.

## 8. Kéo marker chỉnh khớp (kiểu AccuRIG) — Phần 2A.1

Trong wizard AccuRIG Bước 2 (và nút "Kéo chỉnh khớp" `#accurig-drag`):
các chấm khớp của overlay kéo được bằng chuột (chọn khớp gần con trỏ nhất
trong 24 px, kéo trên mặt phẳng hướng camera). Có nút **"Đặt lại"**
(`#accurig-drag-reset`, về vị trí khớp lúc bật kéo) và **"Hoàn tác"**
(`#accurig-drag-undo`, tối đa 50 bước — **vượt AccuRIG thật, bản thật không
có Undo**). Đối xứng tự động: kéo khớp trái thì khớp phải mirror theo
(tắt được). Kéo xong xương cập nhật vị trí live (`updateBonePositions`),
rồi bấm **Bind** để da dùng khớp mới.

Đo thật trên trình duyệt: kéo UpperArm_L bằng chuột thật (CDP mouse events)
→ khớp dịch **0,2335 m**, `totalDrags = 1`; Bind sau khi kéo → local của
UpperArm_L đúng bằng vị trí khớp mới trừ vị trí khớp cha (khớp đúng tới
1e-6). Test Node (`test/test-autorig-rokoko.js` §2A-1): kéo rồi bind lại thì
local đổi +0,05 x / +0,02 y, xoay khớp đã kéo dịch chuyển quanh khớp mới.

## 9. Chọn số ngón tay — Phần 2A.2

Dropdown `#autorig-fingers` (trong hộp Auto Rig, dùng chung cho Auto Rig +
Bind): **5 ngón** (mặc định, như Standard 64 hiện tại) / **3 ngón**
(cái/trỏ/giữa) / **0 ngón** (bỏ chuỗi ngón cho nhân vật chibi không ngón rõ).
Ngón là lá (không có con) nên bỏ chuỗi không làm parent treo. Test Node:
0 ngón → bỏ 20 khớp ngón, còn 44 xương, không khớp ngón nào, không parent
treo; 3 ngón → bỏ 8 khớp.

## 10. Calibrate — Phần 2A.3

Sau khi Bind, wizard Bước 4 chạy thử **14 tư thế mẫu** (Test Rig poses:
giơ tay, gập gối, ngồi xổm…) và liệt kê tư thế lỗi + khớp tệ nhất; thanh
trượt **Pose Offset** từng vùng (Posture Correction: cổ/vai/cột sống; Arm
Position: vị trí tay; Stylized Posing: tạo dáng) chỉnh offset từng khớp nếu
bị kẹp/cấn; có nút quay lại Bước 2 chỉnh khớp. Nút **Finalize** khóa rig rồi
mới sang Bước 5. Offset áp theo giá trị tuyệt đối của slider (bấm Áp dụng 2
lần không nhân đôi). Test Node (`test/test-accurig.js` §Step 4): Calibrate
chạy đủ 14 tư thế, offset cổ dịch Neck01/02/Head.

## 11. Cleanup clip kiểu Rokoko Studio — Phần 2B.4

Khối `#cleanup-box` (khu vực Export): chọn clip + 4 bộ lọc (mỗi cái là
toggle + tham số, xem trước ngay bằng nút "Áp dụng cleanup + xem trước" —
clip đã làm sạch vào thư viện mocap, phát thử luôn):

| Bộ lọc | Việc làm | Đo thật (Node) |
|---|---|---|
| Root Lock | Khóa root không trôi (hips 'm' giữ nguyên giá trị đầu, không zero) | hips bob giữ 0,000, 28 giá trị đổi |
| Foot Lock | Khóa chân (dùng chung `zeroHipsBob` của video-mocap) | bob về 0 |
| Knee-Pop Smoothing | Làm mượt gối khi gập/duỗi (moving average, cửa sổ 3–11 theo độ mạnh) | đỉnh legL 28,0°→23,8°, 60 giá trị đổi |
| Smoothing | Làm mượt toàn clip (moving average, cửa sổ 3–9) | 120 giá trị đổi |

Clip gốc không bị sửa (trả về clip mới, id thêm `-cleaned`); `applyCleanupFilters`
trả về `{clip, applied}` ghi từng filter đã đổi bao nhiêu. Test Node
(`test/test-autorig-rokoko.js` §2B-4).

## 12. Xuất BVH + preset UE5 Manny — Phần 2B.5/2B.6

- **Xuất BVH** (`#btn-export-bvh`): clip đã retarget/apply (hoặc clip
  procedural đã chọn) ra file `.BVH` text — định dạng Rokoko Studio vẫn xuất
  (FBX/BVH/CSV). `js/bvh-export.js`: HIERARCHY (ROOT/JOINT/End Site,
  CHANNELS 6 root / 3 khớp, thứ tự Zrotation-Xrotation-Yrotation) + MOTION
  (Frames + Frame Time). Đo thật trên trình duyệt: nút xuất → toast "Đã xuất
  BVH: 48 frames, 64 khớp" → file `basic_wave-mixamo.bvh` **79.229 B**,
  bắt đầu `HIERARCHY`, có `MOTION`, **48 frames, 64 khớp, 195 channels**,
  parse lại được. Đơn vị là **mét** (đa số tool đọc BVH theo cm — nhân ×100
  khi import nếu cần).
- **Skeleton preset** (`#export-preset`): **Mixamo** (mặc định) + **UE5
  Manny** mới. Preset chỉ đổi tên xương khi xuất BVH (GLB giữ tên gốc trong
  scene). Manny: 23 vai trò → `pelvis/spine_01/.../neck_01/neck_02/head/
  clavicle_l/upperarm_l/lowerarm_l/hand_l/thigh_l/calf_l/foot_l/ball_l…`;
  `renameJointsToPreset` đổi cả tên parent (vd `upperarm_l` có parent là
  `clavicle_l`); khớp không thuộc vai trò giữ nguyên tên. Test Node
  (`test/test-autorig-rokoko.js` §2B-6): 23 vai trò Manny đủ, Mixamo đổi
  thành Hips/LeftArm/Spine.

## 13. Wizard "AccuRIG — Rig 5 bước" — Phần 3

Nút vào riêng `#btn-accurig` ("AccuRIG — Rig 5 bước"), mở panel
`#accurig-panel` của nó trong tab Rig. Wizard **tái dùng** bind xương thật +
Bone Heat + Weight Paint + kéo marker của core, **không viết lại**. 5 bước
(theo manual chính thức Reallusion AccuRIG 2.0, 14/07/2025):

| Bước | Việc làm | Ghi chú |
|---|---|---|
| 1. Load + Check Model | Nhân vật phải ở tư thế T/A-pose (hướng dẫn + cảnh báo nếu không phải); chỉnh quay mặt về phía trước (xoay 180°); **kéo đường trung tâm** (center line vàng) căn vào giữa pelvis; kiểm tra đối xứng — lệch thì báo | Các check là **heuristic đo từ mesh** (cảnh báo, không chặn cứng). Đo thật: NeckFix đọc A-pose (góc −38,3°, 2.977 verts tay — áo choàng rộng đọc thành A-pose, kết quả heuristic trung thực); facing +Z (tin cậy 0,75); đối xứng OK (lệch 0,023); pelvisX 0,0013 ≈ tâm bbox 0,0000 |
| 2. Rig Body | Tự đặt khớp (`generateRig`) + kéo chấm gizmo chỉnh khớp (§8) + **6 góc camera** (Top/Bottom/Front/Back/Left/Right — nối vào preset camera sẵn có của viewer) + **vai chỉnh được** (rộng/hẹp, cao/thấp, xiên) | Width 1,1× → tay 0,160→0,176 m; height +0,02; slope trái +0,02/phải −0,02; cột sống không đổi |
| 3. Rig Hand | Tay phải rồi tay trái, **2 bước riêng** như AccuRIG thật: hỏi số ngón (0/3/5, §9), tự đặt khớp ngón, kéo chỉnh từng khớp ngón | Tay phải 5 ngón = 11 khớp; tay trái 0 ngón = chỉ Hand; tay trái 3 ngón = 7 khớp; thay tay không làm parent treo |
| 4. Calibrate | Xem trước bằng tư thế/động tác mẫu (dùng luôn 81 clip procedural của clone: 5 gói) + Pose Offset từng vùng (§10); nút quay lại Bước 2 nếu vẫn lỗi | Chạy đủ 14 tư thế; offset đổi được góc xương |
| 5. Add Motions + Export | Chọn clip gắn vào nhân vật, **xuất GLB** (trình duyệt chỉ xuất được GLB — FBX/USD của AccuRIG thật KHÔNG làm được, ghi rõ); **Save Bone Definition** (lưu/tải bố cục khớp dạng JSON); **Mask Unused Bones** (chọn xương không dùng thì loại khỏi export) | Bone Definition round-trip đúng 64 khớp, từ chối JSON sai / trùng tên / thiếu parent; Mask: clip Wave giữ 8 xương, loại 56, BVH không còn tên xương đã loại; export GLB cuối có đủ xương + skin (§2.2) |

**Vượt AccuRIG bản miễn phí** (ghi rõ là vượt, không nhận là của AccuRIG):
Undo cho thao tác kéo marker (bản thật không có Undo); Weight Paint sửa
trọng số (bản miễn phí AccuRIG không có, chỉ bản trả phí Character Creator
mới có).

### 13.1 Bảng so sánh trung thực với AccuRIG thật

| Tính năng | AccuRIG thật (Reallusion, Windows) | Clone (trình duyệt) |
|---|---|---|
| Import FBX/OBJ tư thế T/A | Có | Có (GLB/FBX, tư thế T/A kiểm tra bằng heuristic) |
| Tự đặt 19 khớp | Có (19 khớp) | Có (35/64/133 khớp theo profile) |
| Kéo marker chỉnh khớp | Có | Có (+ Undo, + mirror) |
| Rig tay riêng, chọn số ngón | Có | Có (0/3/5, tay phải/trái riêng) |
| Calibrate tư thế + offset | Có | Có (14 tư thế + offset từng vùng) |
| Add Motions | Có (kho ActorCore 4.500 clip) | Có (81 clip procedural của clone — không có kho ActorCore) |
| Export | FBX / USD | **Chỉ GLB** (+ BVH cho clip). FBX/USD không xuất được trong trình duyệt |
| Share / iAvatar | Có | Không |
| Save Bone Definition | Có | Có (JSON) |
| Mask Unused Bones | Có | Có |
| Weight Paint | Không (bản miễn phí) | **Có (vượt)** |
| Undo kéo marker | Không | **Có (vượt)** |

## 14. Học từ AccuRIG / Rokoko Studio — cái nào làm được, cái nào không

**Đính chính quan trọng:** AccuRIG **không phải** của Rokoko — AccuRIG là
của **Reallusion** (miễn phí, app Windows), còn Rokoko Studio là phần mềm
mocap của **Rokoko** (desktop Windows/macOS, dùng với bộ đồ Smartsuit Pro II
+ găng tay + Vision AI). Cả hai đều là app desktop.

| Luồng | Trong trình duyệt (clone) |
|---|---|
| AccuRIG: đặt khớp → Bind Mesh → Calibrate → Finalize → Export | **Làm được** (§2, §5, §8–§10, §13) |
| AccuRIG: kéo marker, chọn số ngón, vai chỉnh được, 6 góc camera | **Làm được** |
| Rokoko Studio: cleanup clip (Root Lock, Foot Lock, Knee-Pop, Smoothing) | **Làm được** (§11) |
| Rokoko Studio: xuất BVH (+ preset Manny) | **Làm được** (§12) |
| Rokoko Studio: quay mocap bằng Smartsuit/găng tay | **Không** — cần phần cứng |
| Rokoko Studio: Vision AI / Text-to-Motion trên cloud | **Không** — cần dịch vụ trả phí của Rokoko |
| Rokoko Studio: livestream sang Blender/Unity/Unreal | **Không** — trình duyệt không livestream được |
| Rokoko Studio / AccuRIG: xuất FBX (AccuRIG còn USD) | **Không** — trình duyệt không xuất được FBX; chỉ GLB (+ BVH text) |
| AccuRIG: kho motion ActorCore 4.500 clip, Share/iAvatar | **Không** — clone chỉ có 81 clip procedural |

**Lưu ý trung thực:** Rokoko Studio là phần mềm desktop, không chạy trong
trình duyệt — clone chỉ làm lại **luồng** AccuRIG/Bind + Automatic Weights
ngay trong trình duyệt, không cài hay gọi Rokoko.

## 15. Nút mới không trùng nhau (theo yêu cầu user)

- **Giao diện:** nút Auto Rig + nút Bind + khối Weight Paint + nút AccuRIG
  nằm trong luồng dọc của tab Rig (full-width, cùng class nút), **không**
  dùng `position: absolute/fixed`, **không** chèn vào toolbar viewport.
  Thứ tự trong tab Rig: các nút cũ (Tạo bộ xương & Skin, Rig AI, Test Rig,
  Auto Gen…) → hộp Auto Rig (chọn số ngón + Auto Rig + AccuRIG) → hộp Bind
  riêng (chọn chế độ trọng số + Bind + Hoàn tác) → hộp Weight Paint → khu
  vực động Rig. Kiểm chứng bằng **ảnh chụp thật + đo rect** ở 2 cỡ:
  desktop **1919px: 9 nút, 0 chồng lấn, 0 tràn ngang**; mobile **390px
  (tab Trạng thái → tab Rig): 7 nút, 0 chồng lấn, 0 tràn ngang**; nút Bind
  366×44 px tại x=12, nằm gọn trong viewport. (Header mobile vẫn cuộn ngang
  như trước — giới hạn có sẵn của layout v2, không phải do nút mới.)
- **Chức năng:** mỗi nút một việc khác nhau, không trùng nhau — Auto Rig =
  pipeline 1 bấm tự động hết (khác "Tạo bộ xương & Skin" chỉ làm 1 bước
  ảo, khác Rig AI là thuật toán khác, khác Auto Gen chỉ tạo lại rig);
  **Bind = chỉ bước gắn da vào xương, chạy lại được bất cứ lúc nào**; Weight
  Paint = sửa trọng số sau bind. Không tạo 2 nút cùng làm một việc, không
  đổi nhãn/handler của nút cũ. Wizard AccuRIG chỉ có 1 nút vào + panel
  riêng; các nút chuyển bước (Tiếp/Quay lại) nằm trong panel wizard.

## 16. Giới hạn trung thực

- Da là **Bone Heat** (khoảng cách tới segment + falloff + smoothing), **không
  phải AI** — không bằng UniRig (GPU + model học sâu, chỉ chạy trên Colab).
  Ngón tay/chân chi tiết hạn chế; khớp Calf có thể rơi ngoài mesh với nhân
  vật áo choàng (cảnh báo trong pre-bind, §3.1).
- Overlay xương tĩnh ở T-pose khi phát clip với rig tự tạo **đã hết**: giờ
  xương là xương THREE thật nên mesh biến dạng theo clip (đo §2.2). Skeleton
  Helper hiện xương thật; overlay chấm cam/xanh chỉ dùng khi kéo marker.
- Root→Pelvis dài 0 (tính chất có sẵn của `generateRig`: Root/Pelvis/Hips
  chung 1 điểm).
- File nhiều mesh/primitive: mỗi mesh được bind riêng với skin của nó
  (NeckFix có 2 primitive → 2 SkinnedMesh, cùng 1 Skeleton).
- T-pose/facing/symmetry ở Bước 1 wizard là heuristic (đo từ mesh) — áo
  choàng rộng có thể đọc thành A-pose; chỉ cảnh báo, không chặn.
- Chưa thử trên điện thoại thật — mọi số đo trình duyệt là headless Chromium
  + SwiftShader trên VM; tốc độ trên điện thoại thật sẽ khác (GPU thật
  thường nhanh hơn SwiftShader).

## 17. Lỗi tìm được khi kiểm chứng trình duyệt (đã sửa)

1. **Wizard không mở được** (tìm bằng CDP): `accurigApi()` được gọi 1 lần
   lúc init, khi `characterObj` còn `null` — wizard giữ mãi giá trị null nên
   `runChecks()` throw khi bấm AccuRIG. **Sửa:** `characterObj`/`viewer`
   thành getter trong `accurigApi()` (`js/app.js`) — đọc biến live mỗi lần
   truy cập. Kiểm chứng lại: wizard mở được, Bước 1 check chạy.
2. **Auto Gen giữ rig kém hơn** (tìm bằng CDP, file Rigged): chấp nhận rig
   theo điểm "trên lý thuyết", đo lại trên da thật thì kém hơn (75→71).
   **Sửa:** chỉ giữ khi đo lại tốt hơn hẳn, không thì hoàn tác về rig + da
   cũ (§2.1). Kiểm chứng lại: giữ 75/100, `rolledBack: true`.
3. **Báo cáo từng bước trùng dòng** (run → ok cho cùng 1 bước): `rec()`
   giờ thay dòng cũ thay vì thêm dòng mới — báo cáo 11 dòng, mỗi bước 1 dòng
   với trạng thái cuối.
4. **Toast Auto Rig báo điểm cũ**: dùng `state.testRig` (điểm cuối sau Auto
   Gen) thay vì `report.testRig` (điểm trước Auto Gen).
5. **Test i18n đỏ** (tìm bằng full suite): literal `Δ…°` trong `js/app.js`
   (`onApplyCleanup`) — chuyển vào dictionary (`cleanupFilterDelta`).
6. **BVH không tải về trong lần kiểm chứng đầu**: do script kiểm chứng dùng
   CDP `Browser.setDownloadBehavior` đã lỗi thời — **không phải lỗi sản
   phẩm**. Kiểm chứng lại bằng `Page.setDownloadBehavior`: file tải về đúng
   (`basic_wave-mixamo.bvh`, 79.229 B).

## 18. Test + file thay đổi

- **Test mới:** `test/test-auto-rig.js` **34 PASS** (bind math, Bone Heat,
  xoay xương 30°, pre-bind, ngón tay, kéo mirror, Weight Paint),
  `test/test-autorig-rokoko.js` **31 PASS** (kéo→bind, ngón 0/3/5,
  Calibrate, 4 cleanup filter, BVH, Manny),
  `test/test-accurig.js` **34 PASS** (5 bước wizard, center line, vai,
  2 tay riêng, Calibrate, Bone Definition, Mask),
  `test/test-bind-mesh.js` **20 PASS** (chế độ trọng số, Bind 2 lần không
  nhân đôi, kéo→bind, Undo trả đúng skin cũ, Weight Paint→Bind→Undo).
- **Toàn bộ suite: 2.929 PASS / 0 FAIL** (36 file test, chạy lại toàn bộ sau
  mọi sửa chữa; baseline trước vòng này là 2.810).
- **Kiểm chứng trình duyệt thật:** headless Chromium + CDP trên bản copy
  repo + mirror three r160 local (VM không có mạng ra CDN): NeckFix +
  nv2_1 + Rigged (Auto Rig), Bind ×3 + Undo + nearest-bone, Weight Paint
  (1 nét tô = 2.167 verts), kéo marker thật (0,2335 m) + Bind sau kéo,
  BVH (file tải về đúng), GLB round-trip (import lại đủ xương + da +
  animation), ảnh chụp 1919px + 390px (không nút nào chồng lấn), 0 lỗi
  console (trừ favicon 404 có sẵn).
- **File mới:** `js/auto-rig.js` (pipeline + Bind riêng + snapshot/Undo),
  `js/auto-rig-bind.js` (bind plan, LBS, Calibrate regions),
  `js/auto-weights.js` (Bone Heat + pre-bind checks),
  `js/weight-paint.js`, `js/cleanup-filters.js`, `js/bvh-export.js`,
  `js/skeleton-presets.js`, `js/accurig-core.js` (pure) +
  `js/accurig-wizard.js` (panel), `test/test-auto-rig.js`,
  `test/test-autorig-rokoko.js`, `test/test-accurig.js`,
  `test/test-bind-mesh.js` (+ `.json`).
- **File sửa (tối thiểu):** `tools/animation.html` (thêm nút Auto Rig +
  hộp Bind + hộp Weight Paint + hộp Cleanup/BVH, đều xếp dọc trong luồng),
  `js/app.js` (import + handler + render báo cáo + debug hook
  `window.__autoRig`), `js/state.js` (`autoRigBound`, `autoRigReport`,
  `bindReport`, `autoRigFinalized`), `js/viewer.js`
  (`setCameraAngle` cho wizard), `js/i18n.js` (~50 key VI+EN mới).
  Không sửa logic nút cũ, layout mobile/tab, hay gói 12 clip
  (`data/packs.json`, `js/packs.js`).
