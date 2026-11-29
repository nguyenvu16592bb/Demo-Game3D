# Mocap mở rộng — M1–M6 (Round 6, Demo-Game3D)

Tài liệu cho các phase mở rộng tính năng mocap của tool Animation, làm nối tiếp
sau nút Auto Gen (`docs/TOOLS-ROUND6-AUTOGEN.md`) và tính năng nhập mocap cơ
bản (`docs/TOOLS-ROUND6-MOCAP.md`). Mỗi phase có phần riêng; phần chưa tới thì
chỉ có tiêu đề giữ chỗ — không ghi số đo cho phase chưa làm.

Quy ước chung (giữ nguyên từ nhập mocap cơ bản):
- Clip nhập chỉ sống trong phiên làm việc (tải lại trang là mất); không
  localStorage/IndexedDB.
- Clip nhập dùng lại mapping 23 role + retarget + Apply + Export hiện có;
  không nới lỏng cổng retarget.
- Clip của clone vẫn là procedural; chỉ clip người dùng nhập mới là mocap thật.
- Mọi số đo trong tài liệu này đều đo thật bằng `node test/*.js` trên file
  nv2; chưa test trên trình duyệt/điện thoại thật.

---

## M1 — Import mở rộng: BVH + batch + thư viện clip

### BVH (.bvh)

Nút "Nhập mocap (FBX/GLB/BVH)" chấp nhận `.bvh`. BVH không có mesh — clip
BVH phát trên nhân vật đích đã có rig (không tạo mesh mới).

**Module mới `js/mocap-bvh.js`** (thuần, không THREE/DOM, dùng được Node +
trình duyệt):
- `parseBVH(text, fileName)` → `{ parsed, fuzzy, notes }`. `parsed` có đúng
  hình dạng mà `importMocap` nhận (`{ fileName, animations, restPose,
  sourceBones }`), nên mọi bước sau (mapping, retarget, phát, Export) dùng
  lại y nguyên.
- Parser: tokenizer + đệ quy HIERARCHY (`ROOT`/`JOINT`/`End Site`, `OFFSET`,
  `CHANNELS` theo thứ tự bất kỳ, chỉ số channel toàn cục), rồi MOTION
  (`Frames:`, `Frame Time:`, kiểm tra số giá trị = frames × channels).
- Rotation: mỗi khớp có 1 track quaternion, tổng hợp từ các channel Euler
  theo đúng thứ tự channel khai báo — chuẩn BVH là ZXY (`eulerToQuatOrdered`
  trong `js/clip-tracks.js`, đã kiểm chứng độc lập bằng ma trận quay
  Rz·Rx·Ry). Root position thành track `Hips.position` (giống GLB/FBX).
- Rest pose: root = vị trí frame đầu tiên (BVH root OFFSET thường là
  0,0,0 — dùng OFFSET thì track Hips bob sẽ giữ nguyên cả chiều cao), các
  khớp khác = OFFSET, quaternion identity.
- Tên clip = tên file (không có đuôi `.bvh`).
- Lỗi trung thực, không im lặng: file rỗng, thiếu MOTION, thiếu dữ liệu
  motion, `Frame Time` không hợp lệ → throw với thông báo rõ ràng.

**Khớp tên mờ (`fuzzyBoneToRole`, `bvhBoneToRole`)** — BVH từ nhiều nguồn
đặt tên khớp khác nhau (`l_hip`, `Left_Hip`, `lupleg`, `RArm`…). Quy tắc:
1. Khớp tên chuẩn trước (Hips/Spine/Neck/Head/LeftUpLeg… — qua
   `sourceBoneToRole`).
2. Nếu không khớp: chuẩn hoá tên (lowercase, bỏ `_`, `-`, khoảng trắng,
   `mixamorig`), mở rộng tiền tố `l`/`r` thành `left`/`right`, rồi tra
   từ đồng nghĩa: `lefthip`/`righthip` → đùi (thighL/thighR),
   `leftleg`/`rightleg` → cẳng chân, `leftarm`/`rightarm` → cánh tay,
   `leftforearm`/`rightforearm` → cẳng tay, `lefthand`/`righthand` → bàn tay,
   `leftfoot`/`rightfoot` → bàn chân, `lefthandindex`… → không map (không có
   ngón tay chi tiết trong mô hình 7 khớp).
3. Mọi khớp map được bằng tên mờ đều liệt kê trong `fuzzy` và hiện cảnh báo
   `mocap.warn.fuzzy-bone-match` trên clip (`Khớp … chỉ map được bằng tên
   gần đúng`).

FBX/GLB vẫn dùng khớp tên chính xác như cũ (`importMocap` nhận tuỳ chọn
`boneToRole`, mặc định `sourceBoneToRole`; đường BVH truyền `bvhBoneToRole`).

### Batch import (nhiều file cùng lúc)

File picker cho chọn nhiều file; mỗi file có thể chứa nhiều clip (FBX nhiều
take, GLB nhiều animation, BVH 1 clip/file) — tất cả đều liệt kê.
- Một file: toast như cũ (thành công / thiếu animation / lỗi parse).
- Nhiều file: một toast tổng kết — `Đã nhập {n} clip từ {f} file` hoặc
  `Đã nhập {n} clip từ {f} file; lỗi {e} file: {tên}`.
- Id clip dedupe qua tất cả file (import lại cùng file thì id mới có hậu tố
  `-2`, không ghi đè clip cũ).

### Thư viện clip đã nhập

Mỗi clip trong "Mocap của tôi" giờ có:
- **Metadata** trên dòng mô tả: file nguồn, thời lượng, số track, số khớp
  nguồn, fps.
- **Đổi tên**: bấm "Đổi tên" → nhập tên mới ngay trên thẻ (Enter lưu,
  Esc huỷ, để trống bị từ chối).
- **Xoá**: bấm "Xoá" → bấm lần nữa trong 3 giây để xác nhận.
- **Nhân bản**: tạo bản sao với tên + ` (bản sao)` và id mới (nhân bản lần
  nữa → id `-copy-2`…).
- **Tìm kiếm/lọc**: ô "Tìm clip mocap…" lọc theo tên clip hoặc tên file nguồn
  (không phân biệt hoa/thường); không khớp → "Không tìm thấy clip nào."

Các hàm thư viện là hàm thuần trong `js/mocap-import.js`
(`renameMocapClip`, `deleteMocapClip`, `duplicateMocapClip`,
`searchMocapClips`) — trả về mảng mới, app thay `state.mocapClips`.

### Sửa lỗi phát hiện khi làm M1

`convertAnimation` strip đuôi file chỉ nhận `.fbx/.glb/.gltf` nên clip BVH
bị id `mocap-walk-bvh-walk` thay vì `mocap-walk-walk`. Đã sửa regex thành
`.fbx|.glb|.gltf|.bvh` (test bắt được, đã xanh).

### Kiểm chứng M1 — `test/test-mocap-expanded.js`: 38 PASS / 0 FAIL (chạy 2 lần)

- `eulerToQuatOrdered` ZXY bằng đúng ma trận Rz·Rx·Ry (kiểm chứng độc lập
  bằng phép nhân ma trận, sai số < 1e-9); thứ tự `['x','y','z']` bằng đúng
  `eulerToQuatXYZ`; trục sai → throw.
- BVH mẫu tự tạo (Hips root 6 channel + Spine + Head + 2 chân, 3 frame,
  Frame Time 0.033333): 1 clip, 3 frame, fps 30, 16 track; frame 2 đúng số
  (Hips X 10°, Spine Z 5°, legL Z 10°, legR Z 20°); hips bob tương đối với
  frame đầu [0, 0.02, 0], root motion phát hiện đúng; mapped roles
  hips/spine/head/thighL/thighR; rest pose root = frame đầu [0, 0.95, 0].
- Khớp tên mờ: `l_hip` / `Left_Hip` → thighL; `lupleg` → thighL; `RArm` →
  upperArmR; `rleg` → calfR; ngón tay/khớp End không map. BVH có khớp
  `l_hip`: clip map được thighL và ghi fuzzy; dùng khớp tên chính xác thì
  khớp đó không map (chứng minh đường fuzzy mới là thứ map được nó).
- Lỗi BVH: file rỗng, thiếu MOTION, thiếu dữ liệu motion, Frame Time = 0 →
  đều throw với thông báo rõ.
- Thư viện: đổi tên (cắt khoảng trắng, chỉ đổi đúng clip, mảng gốc không
  đổi; tên rỗng / id lạ bị từ chối), xoá, nhân bản (id `-copy`, lần 2
  `-copy-2`), tìm kiếm theo tên/file (không phân biệt hoa/thường), truy vấn
  rỗng trả về tất cả.
- Batch: 2 file (FBX-style 2 clip + BVH 1 clip) → 3 clip, id không trùng;
  import lại cùng file → id `-2`, không ghi đè.

### Giới hạn M1

- BVH chỉ hỗ trợ hierarchy chuẩn (ROOT/JOINT/End Site, channel position +
  rotation, `Frames`/`Frame Time`); BVH có channel lạ hoặc motion thiếu →
  lỗi rõ ràng, không đoán.
- BVH không có mesh nên không tự tạo nhân vật; clip BVH chỉ phát được khi
  đã có nhân vật có rig trong tool.
- Không export FBX (chỉ Export GLB hiện có).
- Chưa test trên trình duyệt/điện thoại thật (nút nhập, ô tìm kiếm, thẻ
  clip chỉ kiểm chứng bằng test Node).

---

## M2 — Chỉnh sửa clip đã nhập

Nút "Sửa" trên mỗi thẻ clip trong "Mocap của tôi" mở panel chỉnh sửa ngay
dưới thẻ. Mọi thao tác chỉnh sửa đều tạo bản ghi clip MỚI (bản gốc không bị
đổi trong bộ nhớ — test khẳng định điều này), giữ nguyên id nên clip vẫn
được chọn; kết quả retarget cũ của clip đó bị huỷ (clip đã đổi nội dung).

**Module thuần mới `js/clip-edit.js`** (không THREE/DOM, Node + trình duyệt):
- `trimClip(clip, in, out)` — cắt clip về đoạn [vào, ra], thời gian dời về 0;
  keyframe tại biên được nội suy tuyến tính; thời lượng và số frame tính lại
  theo fps. Điểm vào/ra không hợp lệ (vào < 0, ra > thời lượng, vào ≥ ra) →
  `{ ok: false, reason: 'trim-invalid' }`.
- `mirrorClip(clip)` — đảo trái/phải: armL↔armR, legL↔legR; góc quay y/z
  đổi dấu, x giữ nguyên (phản xạ qua mặt phẳng YZ — chuẩn mirror của Euler
  XYZ, chính xác với quay đơn trục); track Hips bob theo chiều dọc không đổi.
- `reverseClip(clip)` — đảo ngược thời gian (times → duration − t, values
  đảo ngược); đảo 2 lần trả về đúng clip gốc.
- `setClipLoop(clip, loop)` / `setClipSpeed(clip, speed)` — lưu cờ loop và
  tốc độ (0.25–2, ngoài khoảng bị từ chối) lên bản ghi clip; `previewClip`
  dùng giá trị riêng của clip khi phát và đồng bộ lại checkbox Loop /
  select tốc độ toàn cục cho khớp.
- `setRootMotion(clip, enabled)` — tắt: track Hips bob (`'m'`) về 0 (Hips
  giữ tại chỗ), giữ lại giá trị gốc ở `clip.rootMotionOriginal`; bật: khôi
  phục đúng giá trị gốc. Root motion ngang chỉ được ghi nhận, không phát,
  nên không bị chạm tới.
- `blendClips(clipA, clipB, crossfade, { id, name })` — nối 2 clip thành 1
  clip mới: thời lượng = durA + durB − crossfade; trước điểm nối là A,
  trong khoảng chuyển đổi nội suy tuyến tính từ A sang B, sau đó là B;
  keyframe đầu ra là hợp các keyframe của 2 clip trên timeline mới (cộng
  2 biên chuyển đổi); khớp chỉ có ở 1 clip thì giữ giá trị đầu/cuối. Clip
  mới có `sourceFile: 'blend'`, mapped roles là hợp của 2 clip, mappable.
  Crossfade ≤ 0 hoặc ≥ thời lượng clip ngắn hơn → `blend-invalid`.

**UI** (`tools/animation.html` không đổi thêm; `js/app.js`):
- Panel chỉnh sửa: điểm vào/ra + nút "Cắt theo điểm vào/ra"; checkbox Lặp;
  select tốc độ (0.25/0.5/1/1.5/2 — đúng 5 mức của player); nút "Đảo
  trái/phải", "Phát ngược"; checkbox Root motion (chỉ hiện khi clip có root
  motion); nối clip: chọn clip khác + thời gian chuyển đổi (mặc định 0.3s)
  + nút "Nối clip" (clip mới thêm vào thư viện, 2 clip gốc giữ nguyên);
  nút "Đóng".

### Kiểm chứng M2 — trong `test/test-mocap-expanded.js`: 16 PASS / 0 FAIL mới

- `sampleTrackAt`: nội suy tuyến tính + kẹp ngoài khoảng.
- Trim [0.5, 1.5] trên clip tổng hợp 2s: thời lượng 1s, keyframe biên nội
  suy đúng (hips.x 5/10/20), frames 31; 4 khoảng không hợp lệ đều bị từ chối.
- Mirror: armL→armR với z đổi dấu (45 → −45), armR→armL (−30 → 30),
  legL→legR (x giữ nguyên), hips.x và bob không đổi.
- Reverse: values [0,10,30] → [30,10,0], times vẫn tăng dần; đảo 2 lần về
  đúng gốc.
- Loop/speed: lưu lên bản ghi; tốc độ 0.1 và 2.5 bị từ chối.
- Root motion tắt: bob về 0, giữ lại gốc [0, 0.1, 0]; bật: khôi phục đúng
  gốc; clip không có bob vẫn tắt được.
- Blend A(2s) + B(1s), crossfade 0.5s: thời lượng 2.5s; pose đúng — đầu 0,
  điểm nối 22.5 (A tại 1.5s), cuối chuyển đổi 90 (B tại 0.5s), cuối clip 0;
  mapped roles là hợp; crossfade 0 / 1 / 2 đều bị từ chối.
- Không thao tác nào đổi bản ghi gốc.

### Giới hạn M2

- Mirror dùng quy ước (x, −y, −z) của Euler XYZ — chính xác với quay đơn
  trục, là xấp xỉ thường dùng khi nhiều trục quay cùng lúc (giống Blender
  mirror pose); clip có quay phức hợp 3 trục có thể lệch nhẹ sau khi mirror.
- Trim/blend nội suy tuyến tính trên góc Euler (độ) — giống cách player
  nội suy khi phát, nhưng có thể đi qua góc −180/180 không mượt nếu clip
  quay vòng lớn.
- Loop/tốc độ riêng của clip chỉ áp dụng cho clip mocap (clip procedural
  của gói vẫn dùng điều khiển toàn cục).
- Chưa test trên trình duyệt/điện thoại thật (panel chỉnh sửa, nút nối clip
  chỉ kiểm chứng bằng test Node).

## M3 — Quay mocap bằng camera / từ video (MediaPipe Pose, local)

Hai nút mới trong mục "Mocap của tôi": "Quay bằng camera (MediaPipe)" và
"Mocap từ video (MediaPipe)". Cả hai dùng **MediaPipe Pose Landmarker mới
nhất — @mediapipe/tasks-vision 1.2.3, model pose_landmarker_full**
(xác minh ngày 2026-11-29: npm latest = 1.2.3; `vision_bundle.mjs`,
thư mục `wasm/` và model `.task` đều trả 200 trên CDN/Google Storage).
Mọi xử lý chạy **local trong trình duyệt** — camera stream và file video
không gửi lên server; model + WASM tải từ CDN jsDelivr/Google Storage lần
đầu, sau đó chạy offline trong phiên (cache của trình duyệt).

**Module thuần `js/mediapipe-map.js`** (không THREE/DOM, Node + trình duyệt):
- `LANDMARK_NAMES` — 33 tên landmark theo đúng thứ tự MediaPipe Pose.
- `landmarksToRoleRotations(landmarks)` — 33 landmark → 7 góc quay của clip
  (Euler XYZ, độ, so với tư thế T-pose): hips dùng basis 2 trục (đường hông
  + hướng thân), head dùng basis 2 trục (đường tai + hướng mặt), spine dùng
  hướng thân (hông → vai), tay/chân dùng hướng khớp (vai → khuỷu, hông →
  gối). Xoay được tính bằng quaternion shortest-arc
  (`quatFromUnitVectors`, mới thêm vào `js/clip-tracks.js`, cùng công thức
  với `THREE.Quaternion.setFromUnitVectors`).
- `landmarksToClip(frames, { id, name, fps, source })` — chuỗi frame
  landmark → bản ghi clip đúng hình dạng 7-key như clip import (22 track:
  7 khớp × 3 trục + track Hips bob `'m'` theo chiều cao hông so với frame
  đầu; `mappedRoles` đủ 7 role, `mappable: true`, `sourceJointCount: 33`).
  Áp **làm mượt nhẹ**: trung bình trượt 3 frame trên các chuỗi góc quay
  trước khi dựng track (landmark rung theo từng frame). Frame confidence
  thấp (visibility trung bình < 0.5) được GIỮ (không xoá lặng lẽ — timeline
  không bị lệch) nhưng được đếm, liệt kê và cảnh báo
  (`mocap.warn.low-confidence-frames`).
- Dữ liệu gốc được LƯU KÈM trên bản ghi clip (`clip.landmarkFrames`: từng
  frame có `world` [x,y,z,visibility] ×33 và `image` tương ứng, dạng mảng
  gọn) để phục vụ bước kiểm tra giống video ở M6.

**Module trình duyệt `js/mediapipe-capture.js`** (chỉ chạy trong trình duyệt,
không test được bằng Node):
- `loadPoseLandmarker()` — dynamic import `vision_bundle.mjs` từ CDN +
  `FilesetResolver` với thư mục `wasm/`, model `pose_landmarker_full.task`,
  `delegate: 'GPU'`, `runningMode: 'VIDEO'`, 1 pose. Tải 1 lần, lỗi CDN/model
  thì reject với lỗi thật (UI hiện rõ lý do).
- `startCameraCapture(videoEl, onFrame)` — `getUserMedia` (1280×720),
  `detectForVideo` ~15 fps, gọi `onFrame({ time, world, image })` mỗi frame
  có pose; trả về controller `stop()` (dừng camera + vòng lặp).
- `extractFromVideoFile(file, onProgress)` — seek qua file video với bước
  1/15s, chạy landmarker từng frame mẫu, báo tiến độ 0–100%; frame nào
  không thấy pose thì bỏ qua (thời gian các frame có thể không đều).

**UI** (`tools/animation.html`, `js/app.js`): nút camera mở khung xem trước
+ "Bắt đầu quay" / "Dừng & lưu clip" + dòng trạng thái (số frame đã quay,
lỗi tải MediaPipe, quyền camera bị từ chối); nút video mở file picker
(`video/*`), trích xong lưu clip tên `Video <tên file>`. Clip camera/video
vào thẳng thư viện "Mocap của tôi", dùng lại mapping/retarget/phát/Apply/
Export như clip import (cùng hình dạng bản ghi). Tốc độ trích: 15 fps.

### Kiểm chứng M3 — trong `test/test-mocap-expanded.js`: 18 PASS / 0 FAIL mới

Landmark tổng hợp (không có camera thật trong Node):
- T-pose: cả 7 góc quay đều ~0° (nghỉ = T-pose).
- Tay trái giơ thẳng lên: armL z = +90.0°, tay phải ~0°; tay buông xuống:
  armL z = −90.0°. (Sửa 2026-11-29 trong lúc làm M6: quy ước trái/phải
  của mapping bị ngược — tay trái của nhân vật ở +X, rest cũ đặt (−1,0,0)
  làm tay buông đọc thành giơ lên; đã đảo rest armL (1,0,0) / armR
  (−1,0,0) và hip/ear line (−1,0,0). Dữ liệu tổng hợp cũng đảo theo.)
- Gập thân về trước ~32°: spine x = 32.0°; nghiêng đầu: |head z| > 10°,
  spine vẫn ~0°.
- `frameConfidence`: visibility thiếu tính là 1; < 33 landmark → throw rõ.
- `smoothValues`: rung [5,15,5,−5,5] → độ lệch tối đa từ 10 xuống < 4;
  input hằng số không đổi, input ngắn không đổi.
- Chuỗi giơ tay 5 frame (fps 15, frame 2 confidence thấp): clip 22 track,
  thời lượng 4/15s, armL z đi 0 → +90 đơn điệu (sau làm mượt
  +6.1/+21.1/+45.0/+68.9/+83.9); đủ 7 mapped role, mappable, 33 khớp,
  `landmarkFrames` giữ đủ world + image; frame confidence thấp được đếm
  (1 frame, mean 0.800) + có warning; hông đứng yên → không root motion,
  bob = 0; < 2 frame → throw.
- Hằng số version: tasks-vision 1.2.3, URL model đúng file
  `pose_landmarker_full.task`.

### Giới hạn M3 (ghi rõ trong UI + docs)

- Chỉ ước lượng 3D từ 2D: chiều sâu là ước lượng, không có ngón tay chi
  tiết (Pose không có khớp ngón tay), không có khuỷu/gối làm khớp riêng
  (cùng mô hình 7 khớp như mocap import).
- Một hướng landmark không đo được XOẮN quanh trục của chi (vd xoay cẳng
  tay mà khuỷu không di chuyển); hips/head dùng basis 2 trục nên bắt được
  nhiều hơn tay/chân.
- Người quay phải đối mặt camera: không gian landmark CHÍNH LÀ không gian
  clip, nên quay nghiêng/quay lưng sẽ cho clip đọc như nhân vật xoay người.
- Cần ánh sáng tốt + thấy toàn thân; frame không thấy pose bị bỏ qua (video)
  hoặc không ghi (camera).
- **Chưa thử trên máy thật**: đường chạy live (camera getUserMedia, trích
  video trong trình duyệt) chỉ kiểm chứng bằng code + test Node với landmark
  tổng hợp; CDN + model đã xác minh trả 200 từ máy này, nhưng WebGL/GPU
  trên điện thoại người dùng chưa được thử. Lần đầu mở camera cần mạng để
  tải model ~9 MB + WASM ~15 MB.

## M4 — Retarget hàng loạt + xuất + kiểm tra biến dạng

### Retarget hàng loạt

Nút "Retarget tất cả clip mocap" (panel Retarget, cạnh "Generate Retarget"):
retarget TẤT CẢ clip mocap đã nhập mà map được, từng clip một, dùng đúng
hàm `generateRetarget` và đúng validation như nút Generate đơn (không nới
lỏng gì): mapping < 80% → FAIL, role bắt buộc chưa giải quyết (Spine mơ hồ,
Chest thiếu) → FAIL, Test Rig < 70 mà chưa "Vẫn chấp nhận" → BLOCKED,
clip attack / coverage < 95% / Test Rig thấp đã chấp nhận → REVIEW.
- Tiến độ hiện từng clip: "Đang retarget 3/12: <tên clip>…" (xử lý bất đồng
  bộ với `setTimeout(0)` giữa các clip để dòng tiến độ kịp vẽ lại).
- Xong hiện tổng kết "Retarget xong: n Ready, m REVIEW, k FAIL" + toast
  liệt kê lý do từng clip FAIL.
- Kết quả gộp vào danh sách hiện có (`mergeRetargetResults` trong
  `js/retarget.js`: kết quả cũ của clip được thay bằng kết quả mới, clip
  khác giữ nguyên) — chạy lại batch sau khi sửa mapping sẽ thay các FAIL
  cũ bằng Ready mới.

### Xuất

- Nút "Tải GLB đã áp dụng hoạt ảnh" (đã có từ trước) xuất GLB kèm TẤT CẢ
  clip đã Apply — M4 không đổi flow này.
- Mới: nút "Xuất riêng clip này (GLB)" trên mỗi hàng kết quả đã Apply —
  tải GLB chỉ chứa đúng clip đó (`<tên nhân vật>-<clipId>.glb`), dùng đúng
  `exportCharacterGLB` hiện có. Clip FAIL/BLOCKED không bao giờ xuất được
  (không có nút, và `exportableClips` cũng chặn).

### Kiểm tra biến dạng sau retarget

Nút "Kiểm tra biến dạng clip đã Apply": với mỗi clip đã Apply, đo độ
stretch ở **frame mạnh nhất** của clip (frame có tổng |góc quay| lớn nhất)
trên rig hiện tại, bằng `measureClipPeak` — hàm này được đưa từ harness
test-autogen lên `js/rig-autogen.js` để app dùng chung (test-autogen giờ
import nó thay vì giữ bản copy). Ngưỡng giống pose Test Rig: p95 ≤ 2.0 và
max ≤ 20 là qua. Kết quả hiện ngay dưới từng hàng retarget ("Biến dạng ở
frame mạnh nhất: p95 1.75×, max 5.82× — không biến dạng" / "BIẾN DẠNG…").
Clip không có track quay thì báo "không đo được" chứ không bịa số.
Lưu ý trung thực: viewer phát clip bằng góc Euler local của xương, còn phép
đo này áp góc quay theo trục thế giới (quy ước pose của Test Rig) — đây là
ƯỚC LƯỢNG biến dạng, không phải đo đúng tư thế phát.

### Kiểm chứng M4 — trong `test/test-mocap-expanded.js`: 12 PASS / 0 FAIL mới

- `mergeRetargetResults`: thay kết quả cũ, giữ clip khác, thêm clip mới
  đúng thứ tự; không đổi mảng đầu vào.
- `batchRetargetSummary`: đếm đúng Ready/REVIEW/BLOCKED/FAIL; lý do FAIL
  lấy issue High đầu tiên, nếu không có thì lấy note đầu.
- Batch `generateRetarget` trên 2 clip thật (clip BVH + clip camera tổng
  hợp): mapping 21 xương (19/23) → cả 2 FAIL với lý do Spine/Chest;
  mapping Standard 64 (23/23, coverage 1.0) → cả 2 Ready; Test Rig 65
  chưa chấp nhận → BLOCKED; chạy lại trên mapping tốt thay FAIL cũ bằng
  Ready (summary 2 Ready, 0 FAIL).
- Biến dạng clip Attack thật (`Primary_Melee_A_Slow`, clip 0 của
  `nv2_Retarget_AttackMelee.glb`, 22 track, frame mạnh nhất số 3, tổng
  góc 525.8°):
  - file2 Rigged (skin thật): **p95 2.68×, max 8.41× → BIẾN DẠNG** — clip
    Attack vung tay rộng làm skin import căng ở nách/thân.
  - file3 NeckFix + Standard 64: **p95 1.75×, max 5.82× → qua**.
  - Đây chính là trường hợp nút "Kiểm tra biến dạng" sinh ra để bắt — và
    là đầu vào cho vòng Auto Gen sửa rig ở M6.
- `measureClipPeak` trả null cho clip không có track quay và clip không có
  track nào.

### Giới hạn M4

- Retarget hàng loạt chạy tuần tự trong trình duyệt; mỗi clip đo lại
  validation đầy đủ nên với nhiều clip dài sẽ mất vài giây (dòng tiến độ
  cho biết đang ở clip nào).
- Kiểm tra biến dạng là ước lượng ở 1 frame (frame mạnh nhất), không đo
  toàn bộ clip; biến dạng chỉ xuất hiện ở frame khác có thể bị bỏ sót.
- Chưa test trên trình duyệt/điện thoại thật (nút batch, nút xuất riêng,
  nút kiểm tra biến dạng chỉ kiểm chứng bằng test Node).

## M5 — Kiểm chứng + docs tổng

Phase này không thêm tính năng — nó xác nhận M1–M4 không làm vỡ gì và
tổng hợp số đo. Test `test/test-mocap-expanded.js` (mở rộng theo từng
phase) bao đúng các mục M5 yêu cầu: BVH parse với file BVH mẫu tự tạo
trong harness; trim/mirror/reverse/root-motion trên dữ liệu track tổng
hợp; batch retarget; MediaPipe chỉ test phần map 33 landmark → 23 role
bằng dữ liệu giả (không test camera thật trong Node — đường live cần
trình duyệt thật, xem giới hạn M3).

### Toàn bộ suite sau M1–M4 — 2,478 PASS / 0 FAIL mỗi vòng, chạy 2 vòng giống hệt

| Suite | PASS |
|---|---|
| test-phases | 70 |
| test-nv2 | 19 |
| test-testrig | 38 |
| test-round2 | 43 |
| test-round3 | 105 |
| test-round4 | 27 |
| test-autogen | 30 |
| test-mocap-import | 48 |
| test-mocap-expanded (M1–M4) | 84 |
| test-animation-recheck | 86 |
| test-analyzer | 73 |
| test-analyzer4 | 53 |
| test-cleaner | 117 |
| test-lod | 66 |
| test-retopology | 59 |
| test-texture | 79 |
| test-skinned | 51 |
| test-viewer-exact | 241 |
| test-round5a | 251 |
| test-round5b | 400 |
| test-round5c | 273 |
| test-round5d | 217 |
| test-i18n | 48 (796 dict keys, 508 HTML data-i18n keys) |
| **Tổng** | **2,478** |

`node --check` sạch trên mọi file js/ + test/ mới/sửa. Không file nhị phân
nào được thêm; không push GitHub (toàn bộ M1–M4 chỉ local).

Thay đổi file test cũ duy nhất trong M1–M4: `test/test-autogen.js` bỏ bản
copy local của `measureClipPeak` và import nó từ `js/rig-autogen.js` (lý
do: hàm được đưa lên module để app dùng cho kiểm tra biến dạng M4; giữ
2 bản sẽ lệch nhau). Mọi assert giữ nguyên, suite vẫn 30/0.

## M6 — Video mocap mới nhất + kiểm tra giống video + Auto Gen sửa file

### Công nghệ trích mocap từ video

Dùng **MediaPipe Pose Landmarker mới nhất** — gói `@mediapipe/tasks-vision`
**1.2.3** (npm latest, xác minh 2026-11-29), model `pose_landmarker_full.task`
(9,398,198 B), delegate GPU, `runningMode: 'VIDEO'`, trích **world landmarks
3D** (33 điểm, đơn vị mét) + image landmarks + visibility từng frame. Trích
xong tạo clip trong "Mocap của tôi" và **lưu kèm dữ liệu gốc** trên bản ghi
clip (`clip.landmarkFrames`: world + image từng frame, compact array) để
phục vụ bước kiểm tra. Clip trích có làm mượt nhẹ (trung bình trượt 3 frame)
— công tắc "Làm mượt chuyển động" (mặc định BẬT) tắt được, xem mục "Học từ
Viggle". Chạy local trong trình duyệt, không gửi video lên server. Node
không chạy được tasks-vision trên máy này (cần WebGL thật — `detect()` lỗi
`Cannot read properties of undefined (reading 'activeTexture')`, `headless-gl`
không build được do sandbox chặn `fchown`); trích thật trong Node dùng
mediapipe Python 1.2.3 (venv `/home/hatch/.mp-venv`) — xem kết quả video
thật bên dưới.

### Kiểm tra "giống video" — cách đo (ngưỡng tự định nghĩa)

Nút "Kiểm tra giống video" trên clip video/camera. Module thuần mới
`js/video-similarity.js` (Node + trình duyệt):

- Với mỗi frame landmark, pose rig bằng chính clip đó (forward kinematics,
  world-axis rotations về vị trí nghỉ của từng khớp tổ tiên — cùng quy ước
  đo pose của Test Rig), project khớp 3D về 2D, so với image landmark của
  video. Cả hai phía chuẩn hoá theo chiều cao và căn giữa ở hông, mặt
  phẳng trước (X/Y). **Không so chiều sâu** — video 2D chỉ ước lượng được
  chiều sâu (ghi rõ trong UI + docs).
- So 13 khớp (cần cả landmark lẫn xương rig): đầu (trung điểm tai), vai
  (xương upperArm), khuỷu (foreArm), cổ tay (hand), hông (thigh), gối
  (calf), mắt cá (foot).
- **Ngưỡng TỰ ĐỊNH NGHĨA, không phải chuẩn 3DLabTools** (ghi rõ trong UI +
  docs): PASS khi sai số trung bình ≤ 4% chiều cao VÀ p95 ≤ 8%; REVIEW khi
  ≤ 7% và ≤ 14%; còn lại FAIL. Điểm 0–100 = round(100 × (1 − meanErr/0.12)).
- Kết quả hiện: điểm, trạng thái, sai số trung bình + p95, frame tệ nhất,
  khớp lệch nhiều nhất, confidence trung bình, số frame confidence thấp.
- Xem song song: video gốc phát trong panel M6, nhân vật 3D phát clip trong
  viewport chính — bấm Play cả hai cùng lúc, cùng tốc độ/Loop. **Viewer
  không có seek nên không có timeline chung** (ghi rõ trong UI + docs).

### 4 lỗi đo đã bắt được bằng test tổng hợp (ground truth)

Test `test/test-mocap-video.js` (A) tạo landmark từ chính vị trí nghỉ của
rig (video và rig khớp nhau theo cấu tạo) — lần chạy đầu cho similarity 0
trên rig KHỚP, chứng tỏ phép đo sai, không phải rig sai. 4 lỗi đã sửa:

1. **Dấu Y ngược** (`video-similarity.js`): rig tính Y "xuống = +" còn video
   tính "lên = +" → sai số dọc bị nhân đôi (52% → sau sửa còn ~3%).
2. **Rest-offset của rig** (`restOffsets`, mới): clip đo góc theo T-pose
   chuẩn, nhưng rig Standard 64 sinh ra có tay BUÔNG XUỐNG −72.9° (không
   phải T-pose; Mixamo thì đúng T-pose, offset ~0). FK trừ offset này khỏi
   góc z của từng key trước khi áp dụng. Không bù thì khớp đúng vẫn sai
   11%.
3. **Tâm hông sai định nghĩa**: rig lấy xương Pelvis (y=0.52), video lấy
   trung điểm 2 đùi (y=0.50) → lệch hệ thống 0.02 m = 2.4% chiều cao trên
   MỌI khớp. Giờ rig cũng dùng trung điểm 2 đùi đã pose.
4. **Chiều cao video dùng mũi**: mũi cao hơn khớp Head ~5–10% nên nén
   thang đo. Giờ dùng trung điểm tai (ngang khớp Head); **vai dùng xương
   upperArm** chứ không phải role shoulderL (đó là xương đòn, cách landmark
   vai ~5 cm = 6.4% sai số hằng số).

Cùng đợt sửa này còn bắt được **lỗi quy ước trái/phải của mapping M3**
(`js/mediapipe-map.js`): tay trái của nhân vật ở +X (chuẩn clone "+X là
bên trái") nhưng mapping đặt rest tay trái = (−1,0,0) → tay buông xuống
đọc thành giơ lên trong viewer. Đã đảo rest: armL (1,0,0), armR (−1,0,0),
hip/ear line (−1,0,0). Dữ liệu tổng hợp M3/M6 cũng đảo theo (trái = +X);
test M3 vẫn 87/0 sau khi sửa kỳ vọng dấu góc tay (+90 giơ lên, −90 buông
xuống).

### Auto Gen với mocap — sửa file (fix loop)

Nút "Auto Gen với mocap — sửa rig theo clip" trong panel M6 (chỉ hiện khi
check FAIL/REVIEW). `fixRigWithMocap` (trong `js/video-similarity.js`):
chạy Auto Gen tối đa 3 lần, mỗi lần ưu tiên 3 khớp chuyển động nhiều nhất
trong clip (`motionAmplitudes` → `priorityJoints`, kéo mạnh 85%/8% chiều
cao/vòng thay vì 60%/5%), đo lại cả Test Rig lẫn điểm giống video, dừng
khi cả hai cùng qua; báo trước → sau của cả hai. Sau khi qua, xuất GLB đã
sửa (rig mới + clip mocap đã Apply) qua flow Export hiện có.

Hai thay đổi ở `js/rig-autogen.js` để fix loop hoạt động thật:

- **`opts.keepScore` (mới)**: callback trả số (cao = tốt); một vòng được
  giữ thêm khi nó cải thiện keepScore mà Test Rig không tụt (tư thế giữ,
  điểm trong 1). M6 truyền −meanErr (mịn hơn điểm 0–100 bị kẹp ở 0 khi
  mean > 12%). Không có keepScore thì hành vi y hệt cũ.
- **Điều kiện dừng vòng lặp**: trước đây Auto Gen dừng ngay khi đạt
  14/14 — nhưng Test Rig đạt 14/14 không có nghĩa khớp đã đúng chỗ (rig
  tay lệch 30 cm ra ngoài mesh vẫn 89/14). Có keepScore thì chạy thêm
  vòng để kiểm tra keepScore có cải thiện không; không có keepScore thì
  dừng như cũ.

Phát hiện đo được trong lúc làm fix loop (ghi lại để khỏi hiểu nhầm):
**Test Rig KHÔNG đo vị trí khớp** — nó đo da/biến dạng. Rig tay lệch
+30 cm ra ngoài mesh vẫn được 83/100 (bằng baseline), tay lệch −25 cm
xuống dưới được 87, cột sống lệch +20 cm được 83; chỉ chân lệch −40 cm
mới giảm còn 81. Lý do: da suy ra từ segment — khớp lệch làm đỉnh tay bám
sang xương thân (không xoay trong pose tay) nên biến dạng ít đi, điểm còn
tăng. Vì vậy test M6 không assert "rig lệch thì Test Rig thấp" nữa (tiền
đề sai); Test Rig chỉ làm guard (≥ 70), tín hiệu chính là similarity.

### Kết quả đo thật — video côn Thập Bát Côn (video test thật của user)

Video: `~/workspace/user/media_library/video/4e/4e8b331a8b8ebb4c2f5bacade6edb1fa5ca422544d97071961b8a34a89b3a9ac.mp4`
— bài côn Thập Bát Côn, người thật mặc đồ mocap đen có marker trắng, gậy
gỗ 2 đầu quấn băng trắng; 10.03s, 240 frame, 1280×720, 24fps, H.264, camera
cố định, toàn thân trong khung. Landmark thật:
`~/workspace/.test-mocap/out/staff_landmarks.json` (240/240 frame, model
PoseLandmarker heavy 1.2.3, mean visibility **0.959**, 108/7920 landmark
< 0.5). Clip trích: 240 frame, 22 track, mean confidence 0.959, 0 frame
confidence thấp.

| | NeckFix + Standard 64 | Rigged (21 xương) |
|---|---|---|
| Similarity trước fix | 0 FAIL, mean **12.28%**, p95 33.60%, khớp lệch nhất **handR** (27.5%), frame tệ nhất **t=4.43s** (mean 46.0%, confidence 0.846) | 0 FAIL, mean **15.95%**, p95 38.89%, khớp lệch nhất handL (34.5%) |
| Test Rig trước fix | 83/100, 13/14 | — |
| Sau fix loop (2 vòng) | Test Rig **83 → 92**, similarity **0 → 8** (mean ~11.6%), bothPass=false | — |

Frame tệ nhất t≈4.43s trùng vùng yếu nhất của landmark (frame 10, t=4.5s,
mean visibility 0.870 — các landmark bên phải thấp nhất: khuỷu phải 0.268,
gối phải 0.488, cổ tay phải 0.586). Đoạn khó: **xoay người/quay lưng**
(giữa bài côn, người quay ngang/lưng về camera — landmark 2D mất chiều
sâu, tay bị gậy che). **Chibi 1.0 m vs người thật ~1.7 m**: tỉ lệ tay/chân
khác nhau là giới hạn của mesh, không phải của rig — Auto Gen sửa được
điểm Test Rig, không sửa được tỉ lệ cơ thể; similarity thật vẫn FAIL sau
fix là trung thực, không phải lỗi đo.

### Test tổng hợp (A) — ground truth

Landmark tạo từ chính rig NeckFix + Standard 64, tay trái giơ T-pose →
thẳng đứng trong 5 frame: similarity trên rig KHỚP = **98 PASS, mean
0.20%, p95 2.12%**, khớp lệch nhất handL (1.7% — lag làm mượt ở 2 đầu
clip); rig lệch tay +30 cm: similarity **98 → 0, mean 16.60%**; fix loop
2 vòng: mean **16.60% → 7.82%**, điểm **0 → 35**, Test Rig 83 → 89.
FK tại nghỉ = đúng vị trí nghỉ (sai số 0). Test Rig trên rig lệch vẫn 83
(≥ 70) — ghi rõ lý do ở trên, không assert thấp hơn.

`test/test-mocap-video.js`: **15 PASS / 0 FAIL** (chạy 2 lần giống hệt).
`test/test-autogen.js`: **33 PASS / 0 FAIL** (thêm 3 test keepScore:
có keepScore giữ 2/3 vòng, armDist 0.300 → 0.210, so với không keepScore
0.252; Test Rig không tụt 83/13 → 89/14).
`test/test-mocap-expanded.js`: **90 PASS / 0 FAIL** (thêm smooth:false,
zeroHipsBob). `node --check` sạch mọi file mới/sửa.

### Học từ Viggle (UX, chỉ lấy ý tưởng — KHÔNG copy thương hiệu/watermark)

User đã chạy thật trên Viggle (gói miễn phí, model V4.5 Lite): video chibi
múa côn từ ảnh chibi + video bài côn 10s, 10.02s nội dung + ~2s màn hình đen
logo Viggle ở cuối, watermark "viggle.ai" suốt video, tốn 1/5 credit miễn
phí mỗi ngày (còn 4). Quy trình Mix quan sát được: upload video mẫu (ô
trên) + ảnh nhân vật (ô dưới, có công tắc Remove BG), giữa hai ô là
"Trending Templates"; Trim (timeline có ảnh thu nhỏ từng khung, kéo 2 đầu);
Crop (Custom, 1:1, 16:9, 4:3, 9:16); Model V3/V4/V4.5 Lite FREE, V4.5 Pro
trả phí, Viggle Remake FREE; KHÔNG có thanh trượt độ mạnh — chỉ có "Mix
Settings": Smooth Motion (BẬT), Foot Lock (TẮT), Character refine + Relight
(đều TẮT); Background: giữ nền gốc (Default) hoặc chọn nền khác; giới hạn
miễn phí: 1 credit/lần, 5 credit/ngày, video mẫu tối đa 1 phút, 1 video
cùng lúc, lưu 7 ngày, có watermark.

Áp dụng vào M6 — chỉ cái nào làm được local trong trình duyệt:

| Tính năng Viggle | Trong clone (M6) | Ghi chú |
|---|---|---|
| Trim video | CÓ — ô "Từ giây / đến giây" trước khi trích, `extractFromVideoFile({startTime, endTime})`, clip tính từ 0 tại điểm bắt đầu | Trích thật bằng MediaPipe, không cắt video gốc |
| Crop / tỉ lệ khung hình | CÓ — select tỉ lệ cho video xem song song (Gốc, 1:1, 16:9, 4:3, 9:16), CSS `aspect-ratio` | Chỉ đổi khung xem; trích luôn dùng toàn khung (MediaPipe cần thấy toàn thân) |
| Smooth Motion (BẬT) | CÓ — checkbox trước khi trích, `landmarksToClip({smooth})`, mặc định BẬT | Tắt = giữ góc quay thô từng frame (nhạy hơn, rung hơn) |
| Foot Lock (TẮT) | CÓ — checkbox trong panel M6, phát với hips bob = 0 (`zeroHipsBob`) | CHỈ tắt độ nhún dọc của hông; chân vẫn trượt ngang được — giữ chân cố định thật cần IK, clip 7-key không có (ghi rõ trong UI + docs) |
| Background (giữ nền gốc) | CÓ — select nền viewport (Mặc định / Xanh lá key / Trắng / Đen), `viewer.setBackground` | Nền của viewport 3D, không phải nền video |
| Nhãn model | CÓ — "MediaPipe Pose Landmarker (tasks-vision 1.2.3)" hiện trong mục video-mocap | — |
| Tạo video bằng AI, watermark, template có sẵn, Remove BG, Character refine/Relight, credit | KHÔNG làm | Cần server/GPU/credit — ghi rõ trong docs; clone chỉ trích mocap + kiểm tra, không tạo video |

### Giới hạn M6 (ghi rõ trong UI + docs)

- Trích từ video 2D nên chiều sâu chỉ là ước lượng; không có ngón tay chi
  tiết; cần video toàn thân, ánh sáng tốt, camera đứng yên, người quay mặt
  về camera (nghiêng/lưng làm landmark 2D mất chiều sâu, điểm giống video
  giảm — đúng như đoạn quay lưng trong video côn).
- Clip trích có thể rung/jitter — có làm mượt nhẹ (trung bình trượt 3
  frame) trước khi ghi clip; làm mượt làm lag ở 2 đầu clip (sai số ~7.5°
  ở frame đầu/cuối của clip giơ tay tổng hợp).
- Viewer không có seek: xem song song là bấm Play cả hai cùng lúc, không
  có timeline chung.
- Kiểm tra chỉ so mặt phẳng trước (X/Y); người quay ngang sẽ điểm thấp
  dù clip có thể đúng.
- Tỉ lệ cơ thể chibi vs người thật là giới hạn của mesh — Auto Gen không
  sửa được; similarity thật có thể vẫn FAIL sau fix (trung thực).
- Chưa test trên trình duyệt/điện thoại thật (toàn bộ M6 chỉ đo bằng Node
  + landmark thật; nút bấm, panel, video song song, trích MediaPipe trong
  trình duyệt chưa thử trên máy thật).
- Không xuất FBX clip Staff cho tiểu hòa thượng trong job này (job khác,
  user chưa chọn làm ở đây); video côn chỉ dùng làm video test thật cho M6.

### Toàn bộ suite sau M6 — 2,502 PASS / 0 FAIL mỗi vòng, chạy 2 vòng giống hệt

test-phases 70, test-nv2 19, test-testrig 38, test-round2 43, test-round3 105,
test-round4 27, test-autogen 33, test-mocap-import 48, test-mocap-expanded 90,
test-mocap-video 15, test-animation-recheck 86, test-analyzer 73,
test-analyzer4 53, test-cleaner 117, test-lod 66, test-retopology 59,
test-texture 79, test-skinned 51, test-viewer-exact 241, test-round5a 251,
test-round5b 400, test-round5c 273, test-round5d 217, test-i18n 48 (822 dict
keys, 512 HTML data-i18n keys). `node --check` sạch trên mọi file js/ +
test/ mới/sửa. Không file nhị phân nào được thêm; không push GitHub (toàn
bộ M6 chỉ local).
