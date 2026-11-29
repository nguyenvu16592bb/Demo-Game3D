# RIG-AI — Nút "Rig AI — Công nghệ mới nhất" (Phase RIG-AI, Round 6)

Nút **"Rig AI — Công nghệ mới nhất"** trong tab Rig của tool Animation, cạnh nút
"Tạo Bộ xương & Skin". Bấm khi đã có nhân vật: tạo lại rig bằng pipeline rig
tốt nhất làm được **local trong trình duyệt** (đặt khớp fit theo hình mesh + gán
da theo vùng), rồi hiện ngay điểm Test Rig + kết quả pose của rig mới.

## Nói rõ, không nói quá

- Nút này **KHÔNG chạy model UniRig thật**. Model AI rig thật (UniRig,
  SIGGRAPH 2025, GitHub VAST-AI-Research/UniRig) **không chạy được trong trình
  duyệt** — cần GPU + weights nặng. User đã có UniRig thật chạy trên Colab ở
  repo UniRig riêng (`nguyenvu16592bb/UniRig`, notebook T4).
- Nút này học **theo cách UniRig đặt xương**: khớp đặt fit theo hình mesh
  (tâm mặt cắt ngang của vùng cơ thể tương ứng, không theo tỉ lệ chiều cao),
  da gán theo vùng giải phẫu — và vị trí khớp được **hiệu chỉnh từ rig
  UniRig/v2 đã chạy thật** (xem "Hiệu chỉnh" bên dưới).
- Đây là tính năng riêng của clone — trang thật 3DLabTools **không có nút này**.
  Trang thật chỉ có "Tạo bộ xương" (3 profile) và "Vẫn chấp nhận bộ xương".
  Đừng giả vờ nút này giống trang thật.

## Cách hoạt động

### Module `js/rig-ai.js` (thuần, không THREE, không DOM, dùng được Node + trình duyệt)

`generateRigAI(input, opts)` — input: geometry mesh (positions + index),
profile (Basic 35 / Standard 64 / Advanced 133), chiều cao, `feetMinY`,
số đỉnh gần cổ/đầu, mapping 23 role. Output: `{ok, joints, segments,
skinJoints, skinWeights, regions, testRig, error}`.

1. **Kiểm tra cổ/đầu (giống trang thật).** Dùng lại
   `checkNeckHeadGeometry` từ `js/rig.js`. Nếu mesh không có hình học bao
   quanh cổ/đầu thì FAIL trung thực với **đúng lỗi của trang thật**:
   `"Skeleton not usable: head (Neck has no surrounding geometry). Skin
   weights were not generated."`, 0 khớp, không bịa ra cổ. (File nv2_1
   mesh-only rơi đúng lỗi này.)
   - Ngoại lệ: **refit** (xem §2) không bị chặn bởi lỗi này — rig đã có sẵn
     (file Rigged có xương Neck dù mesh không có hình cổ), refit chỉ
     reposition xương có sẵn, không tạo xương mới.
2. **Nhận diện vùng giải phẫu** (`detectRegions`): Torso, Spine, Shoulders,
   Arms, Elbows, Wrists, Hands, Pelvis, Legs, Knees, Ankles, Feet, Fingers,
   Toes — tính từ hình học mesh, công thức **tự định nghĩa** (không phải
   chuẩn của trang thật):
   - evidence = min(1, số đỉnh trong vùng / 1000);
   - vùng đối xứng (tay/chân): confidence = 0.5·evidence + 0.5·symmetry,
     symmetry = 1 − |nL−nR|/(nL+nR);
   - vùng đơn: confidence = evidence; kẹp [0.15, 1]; found khi ≥ 0.5.
   - Fingers/Toes cố định 0.15 — mesh không có đỉnh riêng cho ngón
     (cùng 15% trang thật báo).
3. **Đặt khớp FIT THEO MESH** (`coreJointPositions` + `secondaryPos`):
   mỗi khớp chính là **tâm mặt cắt ngang** (centroid) của vùng cơ thể tương
   ứng — chuỗi spine từ các dải trung tâm thân, tay từ dải bên, chân lấy y
   từ centroid vùng nhưng **x từ cụm bàn chân** (áo choàng che chân — centroid
   áo rộng sẽ đẩy đầu gối lệch ra ngoài ~0.08H). Ép đối xứng trái/phải
   (`mirrorCore`: trung bình |x|, y, z từng cặp). Khớp phụ (Twist02 ở
   25%/75% dọc đoạn tay/chân, 5 Metacarpal, chuỗi bàn chân
   Talus/Calcaneus/MidFoot/Ball, mặt) đặt dọc theo đoạn mesh-fit.
   - Dùng đúng tên khớp Standard 64 đã quan sát: Lumbar01/02, Spine01/02,
     Chest, UpperChest, Neck01/Neck02, Head; tay có Twist02 + 5 Metacarpal;
     chân có ThighTwist02/CalfTwist02, Talus, Calcaneus, MidFoot, Ball;
     **KHÔNG có khớp tên đúng "Spine" hay "Neck"**.
   - Basic 35 / Advanced 133 dùng đúng danh sách profile trong `js/rig.js`
     (Basic = subset, Advanced = Standard 64 + 69 khớp phụ). Một số tên
     trong cây thật (Sacrum, Scapula, Shoulder, Elbow, Forearm, Wrist, Palm,
     Hip, Knee, Ankle) **không có** trong danh sách profile hiện tại của
     clone — Round 6 (rebuild rig giống trang thật) mới đổi tên khớp.
4. **Gán da theo vùng + làm mượt Laplacian + chuẩn hoá**: tái dùng
   `regionSkin` từ `js/rig-autogen.js` (smooth ×4, blendOrig 0.7 — cùng
   tham số đã chứng minh đạt 14/14 trên Auto Gen). Không viết trùng.
5. **Tự chạy đo Test Rig** bằng `measureRig` (`js/testrig-measure.js` —
   cùng module đo chung) và trả về điểm + pose ngay.

### Hai chế độ (UI tự chọn)

- **Tạo mới** (nhân vật mesh-only, hoặc đã có rig tạo trước đó): tạo rig
  mới với profile đang chọn trong ô select (Basic 35 / Standard 64 /
  Advanced 133). Rig mới trở thành `state.generatedRig`; da region của nó
  lưu ở `state.rigAISkin` để Test Rig của app dùng đúng da đó (không phải
  nearest-bone từ segments — nếu không, điểm app đo sau đó sẽ khác điểm
  nút vừa hiện).
- **Refit** (nhân vật đã có rig import, chưa có rig tạo): fit lại các khớp
  của rig import **giữ nguyên tên + thứ tự khớp**, chỉ đổi vị trí + gán lại
  da. Viewer cập nhật xương THREE + skinIndex/skinWeight (qua
  `applyRigToViewer`, như Auto Gen).

### UI

- Nút `#btn-rig-ai` trong tab Rig, cạnh "Tạo Bộ xương & Skin".
- Khi bấm: nút hiện "Đang tạo rig bằng Rig AI…" (setTimeout để label kịp vẽ
  trước khi phép tính đồng bộ chạy vài giây — cùng pattern với Auto Gen).
- Xong: toast `Rig AI ({chế độ}): {n} khớp — Test Rig {điểm}/100, tư thế
  {poses}/{total}.`; `onTestRig()` chạy lại để xác nhận điểm qua đường đo
  chuẩn của app; rig mới áp vào viewer + state; mapping 23 role tính lại.
- Nút cũ "Tạo Bộ xương & Skin" vẫn dùng được (rig cũ, height-ratio); bấm
  nó sẽ xóa `state.rigAISkin` (rig cũ dùng nearest-bone skin).
- i18n: `rigAiBtn`, `rigAiRunning`, `rigAiDoneToast`, `rigAiGenerate`,
  `rigAiRefit` (VI/EN).

## Hiệu chỉnh từ rig UniRig/v2 đã chạy thật

Nguồn hiệu chỉnh: `~/workspace/nhanvat23/nv2_NeckFix_v2_Rigged.glb`
(21 khớp Mixamo, rig tay trong Blender — cùng nhân vật nhanvat2 với file
NeckFix, nên so sánh trực tiếp được).

Vị trí khớp tay (m, H=1.0): Hips (0, 0.480, 0.030), Spine (0, 0.570,
0.030), Spine1 (0, 0.660, 0.020), Neck (0, 0.740, 0.020), Head (0, 0.860,
0.010), LeftShoulder (0.050, 0.670, 0.020), LeftArm (0.170, 0.700, 0.020),
LeftForeArm (0.190, 0.550, 0.030), LeftHand (0.240, 0.410, 0.040),
LeftUpLeg (0.100, 0.460, 0.030), LeftLeg (0.110, 0.270, 0.040), LeftFoot
(0.100, 0.080, 0.030), LeftToeBase (0.100, 0.030, 0.120) (phải đối xứng).
Các khớp này thấp hơn 0.04–0.11H và ra ngoài hơn ~0.04H so với đặt theo
tỉ lệ chiều cao cũ (đầu chibi to + tay chân ngắn).

Centroid vùng trên mesh NeckFix (39,753 đỉnh, H=1.0): Hips (−0.002, 0.488,
0.062), Spine (−0.002, 0.575, 0.066), Spine1 (−0.001, 0.660, 0.050), Neck
(0.000, 0.756, 0.011), Head (−0.011, 0.901, 0.005), LeftArm (0.133, 0.710,
0.004), LeftForeArm (0.157, 0.544, 0.031), LeftHand (0.229, 0.422, 0.040),
LeftUpLeg (0.188, 0.461, 0.036 — x lệch do áo choàng), LeftLeg (0.174,
0.279, 0.068 — x lệch do áo choàng), LeftFoot (0.097, 0.073, 0.034).

## Số đo thật (`test/test-rig-ai.js` — 14 PASS / 0 FAIL)

| File | Chế độ | Kết quả |
|---|---|---|
| nhanvat2_1.glb (mesh-only, không có cổ) | Tạo mới, Standard 64 | **FAIL đúng lỗi Neck của trang thật, 0 khớp**, không bịa cổ |
| nhanvat2_NeckFix.glb | Tạo mới, **Standard 64** | **Test Rig 91/100, pose 14/14** (rig cũ height-ratio: 83/100, 13/14) |
| nhanvat2_NeckFix.glb | Tạo mới, Basic 35 | Test Rig 86/100, pose 14/14 |
| nhanvat2_NeckFix.glb | Tạo mới, Advanced 133 | Test Rig 90/100, pose 14/14 |
| nhanvat2_NeckFix.glb | Hiệu chỉnh vs rig tay v2 | Mesh-fit gần rig tay hơn height-ratio: **trung bình 0.033 m vs 0.058 m** (11 khớp chính; 10/11 khớp gần hơn, LeftArm 0.066 vs 0.064 và Head 0.043 vs 0.041 gần như hòa) |
| nhanvat2_Rigged.glb (21 xương Mixamo import) | Refit | **Test Rig 76/100, pose 12/14** (trước refit: 75/100, 13/14 — điểm +1, pose −1; xem "Giới hạn"), tên khớp giữ nguyên 21/21, khớp di chuyển tối đa 0.073 m |

Vùng giải phẫu trên NeckFix (độ tin cậy): Torso 1.00, Spine 1.00,
Shoulders/Arms/Elbows/Wrists/Hands/Pelvis/Legs/Knees/Ankles/Feet đều found
(≥ 0.5), Fingers 0.15, Toes 0.15.

Kết quả ghi trong `test/test-rig-ai.json`.

## Toàn bộ suite sau RIG-AI — 2,516 PASS / 0 FAIL, chạy 2 lần giống hệt

| Suite | PASS | FAIL |
|---|---|---|
| test-phases | 70 | 0 |
| test-nv2 | 19 | 0 |
| test-testrig | 38 | 0 |
| test-round2 | 43 | 0 |
| test-round3 | 105 | 0 |
| test-round4 | 27 | 0 |
| test-autogen | 33 | 0 |
| test-mocap-import | 48 | 0 |
| test-mocap-expanded | 90 | 0 |
| test-mocap-video | 15 | 0 |
| test-rig-ai | 14 | 0 |
| test-animation-recheck | 86 | 0 |
| test-analyzer | 73 | 0 |
| test-analyzer4 | 53 | 0 |
| test-cleaner | 117 | 0 |
| test-lod | 66 | 0 |
| test-retopology | 59 | 0 |
| test-texture | 79 | 0 |
| test-skinned | 51 | 0 |
| test-viewer-exact | 241 | 0 |
| test-round5a | 251 | 0 |
| test-round5b | 400 | 0 |
| test-round5c | 273 | 0 |
| test-round5d | 217 | 0 |
| test-i18n | 48 | 0 |
| **Tổng** | **2,516** | **0** |

`node --check` sạch mọi file js/test mới/sửa. 0 file nhị phân thêm vào repo.
Không push GitHub.

## Giới hạn

- **Không phải model UniRig thật.** Đặt khớp là heuristic fit theo mesh
  (centroid vùng + đối xứng), không phải suy luận học được từ dữ liệu.
  Trên nhân vật có hình dáng lạ (áo choàng che chân, tay dính thân, đầu
  to) centroid vùng có thể lệch — chân lấy x từ cụm bàn chân là cách
  vá cho riêng trường hợp này.
- **Refit file Rigged: pose 12/14** (giảm 1 so với trước refit 13/14, điểm
  tăng 75 → 76). Refit di chuyển khớp về centroid vùng — trên rig tay vốn
  đã tốt, việc này có thể làm một pose (squat/elbow) xấu đi chút. Số đo
  ghi trung thực, không hạ ngưỡng, không ép số.
- **Tên khớp chưa giống hệt trang thật**: một số tên trong cây thật
  (Sacrum, Scapula, Shoulder, Elbow, Forearm, Wrist, Palm, Hip, Knee,
  Ankle) chưa có trong danh sách profile của clone — chờ Round 6.
- **Chưa test trên trình duyệt/điện thoại thật** (nút, toast, viewer
  cập nhật da — chỉ đo bằng Node). Cần test thật trên điện thoại qua
  GitHub Pages (Demo-Game3D chưa bật Pages).
- **Không thêm khớp, không đổi tên khớp** (tạo mới dùng đúng danh sách
  profile; refit giữ nguyên tên). Không sửa mesh.
- Clip của clone vẫn procedural (không phải mocap) — Rig AI chỉ cải
  thiện rig/skin, không cải thiện nội dung clip.
