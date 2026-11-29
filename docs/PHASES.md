# Demo-Game3D — 3DLabTools-style clone: phases, tools & honest limits

Original re-implementation inspired by the observed flow of 3dlabtools.com.
**Not** a copy of 3DLabTools' proprietary source (closed-source, not available).
All code in this repo was written for this clone. Everything runs locally in
the browser — no files are uploaded anywhere.

Observed (browser, no login, no real upload):
- Animation Tool: `3dlabtools.com/vi/tools/animation`, 2026-11-29 06:19–06:22.
- Tools list + 3D Viewer: `3dlabtools.com/vi/tools`, `.../vi/tools/3d-viewer`,
  2026-11-29 06:26–06:28.
- Live 3DLabTools results on nv2 files: 2026-11-28 (see `test/test-nv2.json`).

Entry points (phone-first, GitHub Pages, no localhost):
- `index.html` — Tools home (all 29 tool names).
- `tools/3d-viewer.html` — 3D Viewer.
- `tools/animation.html` — Animation Tool (7 phases).

## Tool inventory — 29 names (9 Sẵn sàng + 20 Sắp ra mắt)

### Sẵn sàng (9) — theo trang /vi/tools

| Tool | Danh mục | Trạng thái bản clone |
|---|---|---|
| Animation Tool | HOẠT ẢNH | Đầy đủ 7 phase |
| Mesh Cleaner | HÌNH HỌC | Đầy đủ cơ bản (merge verts + gỡ tam giác suy biến + tải GLB sạch) |
| Phòng thí nghiệm Toán & Vật lý | GIÁO DỤC | Placeholder (12 labs — vòng sau) |
| Trình xem 3D | TRÌNH XEM | Đầy đủ theo spec quan sát |
| Asset Pipeline | TỐI ƯU | Placeholder — vòng sau |
| LOD Generator | TỐI ƯU | Placeholder — vòng sau |
| Texture Optimizer | TỐI ƯU | Placeholder — vòng sau |
| Auto Retopology Alpha | HÌNH HỌC | Placeholder — vòng sau |
| Phân tích mô hình 3D | KIỂM TRA | Đầy đủ cơ bản (stats + checks) |

Featured (tập con 5 trên trang gốc): Trình xem 3D, Phân tích, Mesh Cleaner,
Auto Retopology, Hoạt ảnh.

### Sắp ra mắt (4 trong mục Tất cả công cụ + 16 chỉ ở Danh mục)

GLB Optimizer, GLB Compressor, 3D Converter, Texture Compressor — placeholder
ghi đúng "Sắp ra mắt". Danh mục (đều Sắp ra mắt, không mô tả trên trang gốc):
glTF Viewer, OBJ Viewer, STL Viewer, GLB Inspector, Model Statistics,
Material Inspector, Texture Inspector, Model Optimizer, GLB Converter,
OBJ Converter, STL Converter, Texture Converter, Texture Atlas Tool,
Model Validator, Model Metadata, 3D File Validator.

Landscape Studio (`/vi/tools/landscape-studio`) có trong thanh điều hướng trái
của các tool nhưng KHÔNG có trong mục Tất cả công cụ — đưa vào nav, ghi rõ
trạng thái "Chưa xác minh".

## 3D Viewer — bố cục + flow 4 bước (đã quan sát)

Bố cục: header; cột trái hẹp nav 8 mục (Trình xem, Phân tích, Làm sạch,
Retopology, LOD, Texture, Hoạt ảnh, Cảnh quan) + panel CẢNH ~290px; vùng xem
giữa; panel phải MÔ HÌNH; dải HOẠT ẢNH ở đáy.
Header: logo, breadcrumb "Trình xem 3D / Chưa tải mô hình", "?", "Công cụ này
làm gì", "Import Model", "Mô hình của tôi" (bấm hiện "Please log in again" —
KHÔNG làm login), "Lưu" (mờ khi chưa có model), "×", ngôn ngữ, "Đăng nhập",
"Tải lên".
Panel CẢNH: CAMERA 7 preset Front/Back/Left/Right/Top/Bottom/Iso; CHẾ ĐỘ XEM
(Tự xoay tắt, Lưới bật, Trục tắt, Bóng đổ bật, Phép chiếu "Phối cảnh",
FOV 20–120°); CHÚ THÍCH ("+", "Chưa có chú thích nào"); ÁNH SÁNG (Đèn chính
1.8, Đèn phụ 1.2, Đèn viền 2.0, Môi trường 0.5, Nhiệt độ màu 6500K, "Ánh sáng
nâng cao"); MÀU NỀN (Đen, Tối, Xám, Sáng, Trắng, Xám sáng, Tùy chỉnh,
"Khôi phục màu nền mặc định"); GIAO DIỆN (Tối/Sáng/Hệ thống, "Đặt lại bố cục");
Camera nâng cao (Gần 0.01, Xa 1000, Thu phóng 1.00, Lề khi vừa khít 1.15x).
Cài đặt cảnh: Môi trường, Nền cảnh, "Xóa môi trường", Độ phơi sáng 1.00
(0.1–3), preset: Cảnh Studio, Nền Studio, Vườn Nhật, Hoàng hôn, Bờ biển,
Bình minh trên Núi, Căn phòng, Phòng Trắng.
Vùng xem: "Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển",
Undo/Redo (mờ khi chưa có model); khi trống: "Chưa tải mô hình — Nhập một mô
hình để kiểm tra, chỉnh sửa và chia sẻ, hoặc mở một mô hình từ Mô hình của
tôi", nút "Nhập mô hình", link "Mở từ Tài nguyên", "GLB · glTF · FBX · Tệp
cục bộ nằm lại trong trình duyệt của bạn".
Thanh công cụ đáy: "Quay quanh" (dropdown), Đặt lại camera, Vừa khít, Lưới,
Tự xoay, Thêm chú thích, Chế độ hiển thị (Vật liệu / Khối đặc / Matcap /
Kiểm tra UV / Pháp tuyến), Chụp ảnh màn hình, Toàn màn hình.
Panel MÔ HÌNH: "Chưa tải mô hình.", "Chọn một đối tượng để kiểm tra". THUỘC
TÍNH MÔ HÌNH (thu gọn mặc định): Căn giữa mô hình, Đặt xuống mặt đất, Đặt
lại vị trí mô hình, KÍCH THƯỚC / Làm mới kích thước, "Không có kích thước",
Đơn vị "mét (m)", "Tải xuống GLB gốc".
Dải HOẠT ẢNH: "HOẠT ẢNH 0", "Không có hoạt ảnh — Mô hình này không có đoạn
hoạt ảnh nào."
Flow 4 bước: 1 Nhập mô hình → 2 Kiểm tra và chỉnh sửa → 3 Xem trước hoạt
ảnh → 4 Tải xuống GLB gốc.

ĐIỂM QUAN TRỌNG (đã quan sát, đừng làm sai):
- Viewer CHỈ hỗ trợ GLB · glTF · FBX — OBJ/STL là tool riêng Sắp ra mắt,
  KHÔNG đưa vào Viewer (file input `accept=".glb,.gltf,.fbx"`, test kiểm tra).
- Nút Đo lường và Chia sẻ/Embed KHÔNG thấy khi chưa có model — bản clone
  không bịa thêm. Sau khi có model cũng chưa quan sát được → không làm.
- "Thêm chú thích" khi chưa có model không mở panel nào — bản clone giữ đúng
  (không làm gì khi chưa có model).

## Animation Tool — 7 phase (1 app, 1 state machine)

Workflow 5 bước ở chân viewport (như trang gốc): Character → Rig →
Animation → Retarget → Export. Ban đầu tất cả Pending, các nút sau bị khóa,
"Next: Select a character".

### Phase 1 — Import Character
File input GLB + FBX, đọc bằng FileReader, chạy cục bộ (không upload).
Three.js viewer: OrbitControls (touch), grid/axes/skeleton toggles,
Fit/Reset, Display mode, Fullscreen. Status "Character not loaded" →
tên file + tris/verts/joints. Import nhân vật mới reset các kết quả phụ
thuộc (có cảnh báo giữ bản export đã xong).

### Phase 2 — Rig
Kiểm tra rig đã nhập: skinned meshes, hierarchy, số khớp, semantic roles.
Rig dùng được → `RIGGED_NEEDS_MAPPING`. Chưa rig → "Generate rig candidate"
3 profile: Basic 35 / Standard 64 / Advanced 133. Profile names + layout
Standard 64 (Chest, UpperChest, Neck01/02, Twist, ngón tay,
Talus/Calcaneus/MidFoot/Ball) lấy từ lần test live trên 3DLabTools với
nhanvat2/3 ngày 2026-11-28 (không phải từ lần quan sát không-upload).
Đặt xương theo tỉ lệ chiều cao (chin 0.85H, shoulder 0.78H, elbow 0.63H,
wrist 0.49H, groin 0.52H, knee 0.28H, ankle 0.06H) + skin 2 xương gần nhất,
trọng số tổng = 1.0, 0 đỉnh không trọng số.
Lỗi `Skeleton not usable: Neck/Head has no surrounding geometry` khi có 0
đỉnh trong 0.05 m quanh điểm Neck/Head — kèm hướng dẫn sửa (thêm hình trụ cổ
đặc ẩn trong mesh rỗng, rồi tạo lại skeleton).

### Phase 3 — Mapping
23 role giải phẫu (Root/Hips là 1 role; Spine1 là alias của role Spine, không
phải role riêng). Auto-map theo tên xương (Mixamo, `CC_Base_`, 3DLabTools
`spine_01`…). Coverage ≥ 80% mới đi tiếp, dưới 80% từ chối + giải thích.
Spine ambiguous (Spine + Spine1 cùng khớp) và Chest missing là cảnh báo HIGH.
Sửa tay bằng dropdown từng role.

### Phase 4 — Animation packs (dữ liệu thật đã quan sát)
- Attack Melee Animation Pack — 5 clips, skeleton nguồn 161 joints:
  Primary_Melee_A_Slow 1.37s, B_Slow 1.37s, C_Slow 1.27s, D_Slow 1.37s,
  E_Slow 1.27s.
- Motifect Daily Life Motion Pack — 40 clips, skeleton nguồn 76 joints
  (danh sách đối chiếu lại 2026-11-29 ~07:01 bằng cách mở từng pack + ô tìm
  kiếm; danh sách vòng 1 ghi nhầm idle_relaxed/walk_casual/... đã thay):
  bow_greeting 4.97, brush_teeth 9.97, carry_box_two_hands 9.97,
  carry_grocery_bags 9.97, check_phone_standing 9.97, climb_stairs_down 6.97,
  climb_stairs_up 6.97, comb_hair 9.97, drink_from_cup 5.97, eat_with_fork
  9.97, get_up_from_bed 9.97, get_up_from_floor 6.97, hug_greeting 6.97,
  knock_on_door 5.97, lie_down_on_bed 9.97, nod_yes 3.97, open_refrigerator
  9.97, pick_up_object_floor 5.97, pick_up_object_table 4.97,
  present_to_audience 9.97, pull_open_drawer 4.97, push_open_door 5.97,
  push_shopping_cart 9.97, put_down_object_table 4.97, put_on_jacket 9.97,
  shake_hands 5.97, shake_head_no 3.97, sit_down_chair 5.97,
  sit_idle_slouched 9.97, sit_idle_upright 9.97, stand_up_from_chair 4.97,
  stretch_morning 9.97, sweep_floor 9.97, take_photo_with_phone 5.97,
  tie_shoelaces 9.97, type_on_keyboard 9.97, wash_hands 9.97, wave_hello
  5.97, write_on_whiteboard 9.97, yawn_and_stretch 5.97 (giây). Tìm "idle"
  chỉ ra sit_idle_slouched + sit_idle_upright; tìm "walk" ra 0 kết quả —
  không có clip idle_* độc lập hay walk_* nào.
Mỗi thẻ: checkbox Select tách riêng với nút Play preview; Select all /
Deselect; tìm trong gói; xem trước skeleton nguồn (dropdown xương, checkbox
tên xương). **Clip là PROCEDURAL** (sinh bằng sine, loop seam = 0) — file FBX
gốc không có trong repo, ghi rõ trong UI.
Playback: Play/Stop, timeline, Loop (mặc định bật), tốc độ
0.25×/0.5×/1×/1.5×/2×, Replay.

### Phase 5 — Retarget
Generate Retarget cho clip đã chọn; xem lại toàn bộ clip trên mesh đích
(foot contact, biên độ duỗi, tư thế kết thúc, crossed legs / shoulder
distortion). Kết quả Ready / REVIEW / FAIL. Apply Selected: Ready áp dụng
thẳng; REVIEW mở hộp thoại "Confirm retarget review" rồi "Accept & Apply"
chỉ sau khi đã xem; FAIL không áp dụng, không vào export, không override.
Ví dụ trong docs gốc: Idle = Ready, Walk = Review, Attack = Failed → export
chỉ chứa Idle + Walk đã chấp nhận.

### Phase 6 — Test Rig (điểm tự định nghĩa — KHÔNG phải điểm chính thức)
Chấm 0–100, PASS ≥ 70. 8 test: skin weights, unweighted verts, joints trong
mesh, chân chạm đất, đối xứng, Neck/Head geometry, stretch p95, stretch max.
Đo stretch bằng 2 cách trên dữ liệu thật: edge-length trên tam giác mẫu, và
neighbor-displacement instability (đỉnh di chuyển khác hẳn 8 đỉnh gần nhất
trong không gian → stretch; cách này bắt được đỉnh trụ cổ thêm vào — nó là
đảo tam giác riêng nên edge test không thấy). Pose test: Head yaw 90° +
pitch 20°, tay nâng 120° (pose mạnh để lộ biên xương).
**Vòng 4 (H2+H5, 2026-11-29):** cả 8 test đều đo thật qua module chung
`js/testrig-measure.js` — trình duyệt (`js/app.js onTestRig`, lấy
positions/indices/skin/bones thật từ THREE object) và Node harness dùng
chung một hàm `measureTestRig` trên cùng plain data, không còn hằng số
nào; joints-inside đo bằng ray casting point-in-mesh (3 tia, đa số 2/3),
symmetry đo trên cả tên Mixamo lẫn tên rig tự sinh. Thêm **14 pose check**
(`POSES`, xem `docs/TOOLS-ROUND4-H2H5.md`): mỗi pose xoay xương theo
role, chạy LBS, pass khi p95 ≤ 2.0 và max ≤ 20 — báo riêng dạng X/14,
KHÔNG cộng vào điểm 8 test.
Xem bảng đối chiếu nv2 bên dưới — có 1 điểm lệch đã đo (file3).

### Phase 7 — Export
Tải GLB đã áp dụng hoạt ảnh (GLTFExporter): mesh + materials + skin +
skeleton + CHỈ các clip đã chọn + đã áp dụng + đã chấp nhận, trong 1 file
GLB duy nhất (không phải FBX). Kèm manifest JSON (source pack, target
character, clip gồm/loại/failed, ngày export). Nút Export khóa cho tới khi
có ít nhất 1 clip đã chấp nhận. UI nhắc re-import vào 3D Viewer kiểm tra.

## Test bằng model nv2 thật — bảng đối chiếu (test/test-nv2.json)

Chạy `node test/test-nv2.js` (chỉ đọc `~/workspace/nhanvat23/*.glb`, không
copy file nào vào repo, không commit binary).

| File × Phase | Clone | 3DLabTools thật | Kết luận |
|---|---|---|---|
| nv2_1.glb (gốc, 2,438,360 B, 50,000 tris, 1.0 m, 0 xương) — P2 | Neck: 0 verts trong 0.05 m → `Skeleton not usable: Neck has no surrounding geometry` | Cùng lỗi đó | **Khớp** |
| nv2_Rigged.glb (3,198,116 B, md5 367b160e, 21 xương Mixamo, 1 skin) — P2 | 21 joints, 1 skin, `RIGGED_NEEDS_MAPPING` | ACCEPTED, `RIGGED_NEEDS_MAPPING`, Character Complete, Rig Complete, 21 joints | **Khớp** |
| nv2_Rigged.glb — P3 | Mapping **19/23** (83%), cảnh báo HIGH: Spine ambiguous + Chest missing | Mapping 19/23, đúng 2 cảnh báo HIGH đó | **Khớp** |
| nv2_Rigged.glb — P6 | **75/100 PASS** (instability p95 1.80, max 28.30, edge max 66.75) · **pose 13/14** (chỉ squat fail, p95 2.30) | Không đo live trên file này (Test Rig chạy trên NeckFix) | Tham khảo |
| nv2_NeckFix.glb (2,519,632 B, md5 21e451bd) — P2 | Neck: 306 verts trong 0.05 m (thật: 288 — cùng bậc, điểm ứng viên hơi khác) → tạo được rig | Standard 64 SUCCEEDED | **Khớp** |
| nv2_NeckFix.glb — P2/P3 | Generated Standard 64 = **64 joints**, mapping **23/23** | 64 joints, mapping 23/23 | **Khớp** |
| nv2_NeckFix.glb — P6 | **83/100 PASS** (instability p95 1.27, max 9.80; edge max 22.85; joints-inside ray-cast 55/64) · **pose 13/14** (chỉ squat fail, p95 2.53) | **FAIL 68/100** (max stretch 110×, p95 ~1.45) · **pose 2/14** | **LỆCH — đã đo, xem dưới** |

### Vì sao Phase 6 lệch ở file3 (đã đo, không bịa)
Điểm 68/100 của tool thật do **skin của chính tool đó** trên trụ cổ/core
thêm vào (max stretch 110×), không phải do skeleton (64 joints + 23/23 đều
khớp). Skin nearest-bone 2-bone của bản clone mượt hơn hẳn skin tự động của
tool thật trên con orc chibi này (instability max 9.80× so với 110×, p95
1.27 so với ~1.45) — đo bằng cùng pose mạnh (Head yaw 90° + pitch 20°,
tay nâng 120°) và cùng phép đo neighbor-instability. (Trước khi sửa rig
vòng 3 — H3 tách các khớp chồng điểm — số clone là 92/100, max 6.13×,
p95 1.04; số cũ được "tâng" bởi segment độ dài 0.) Ép điểm clone về 68
tức là phạt một rig mượt hơn, nên bản clone báo đúng số đo của nó và ghi rõ
độ lệch ở đây. Muốn khớp 68 thì phải làm skin cứng hơn như tool thật —
không nên.

**Pose check cũng lệch theo cùng nguyên nhân (vòng 4, đã đo):** clone
13/14 passed vs thật 2/14 passed. Pose fail duy nhất của clone là
`squat` (p95 2.53 > ngưỡng 2.0, max 11.18 trong ngưỡng) — squat xoay
4 khớp cùng lúc nên nhiều đỉnh nằm trên biên xương. Tool thật fail
12/14 pose vì skin của chính nó rách dưới các pose đó (max 110×);
skin nearest-bone của clone không rách như vậy nên pose pass nhiều
hơn. Clone báo đúng số đo của nó (13/14), không ép về 2/14.

**Vì sao file3 đổi 85 → 83 (vòng 4, đã ghi rõ):** hằng số
`jointsInsideFrac: 0.95` được thay bằng số đo ray-cast thật 55/64 =
0.859 (9 khớp ngoài mesh: `ForeArm_L/R`, `Hand_L/R`,
`ForeArmTwist_L/R`, `Thumb02_L/R`, `Calcaneus_L` — khớp rig sinh ra
đặt theo tỉ lệ chiều cao, tay orc chibi khép sát thân hơn vị trí tỉ
lệ). Symmetry nay cũng đo thật (= 0.0000, trùng số hardcode cũ).
Các số khác không đổi.

## Hạn chế trung thực
- Clip procedural, không phải motion capture hay file FBX gốc.
- Test Rig là điểm tự định nghĩa (đã hiệu chuẩn trên nv2_Rigged ≈ 75–85
  PASS), không phải thuật toán chính thức của 3DLabTools.
- Profile Basic 35 / Standard 64 / Advanced 133 lấy từ lần test live
  2026-11-28, không phải từ lần quan sát không-upload.
- Chưa thử trên điện thoại thật / trình duyệt thật — cần user mở qua
  GitHub Pages sau khi đẩy.
- Viewer: nút Đo lường, Chia sẻ/Embed chưa quan sát được → không làm.
  "Mô hình của tôi" báo "Please log in again", không làm login.
- Các tool placeholder (Pipeline, Physics 12 labs,
  Landscape, 4 tool Sắp ra mắt + 16 tên Danh mục) làm ở vòng sau.
  Retopology, LOD, Texture đã làm đầy đủ ở vòng 2–3.

## Kiểm chứng
- `node --check` mọi file `js/*.js`.
- `node test/test-phases.js` — 70 assert (packs 5+40, durations, mapping
  19/23 và 23/23, profiles 35/64/133, procedural seam = 0, retarget
  Ready/REVIEW/FAIL, testrig thresholds, state machine, đủ 29 trang tool,
  Viewer chỉ nhận GLB/glTF/FBX). Chạy 2 lần, số PASS phải giống nhau.
- `node test/test-testrig.js` — 38 assert (vòng 4, H2+H5): browser-path
  vs Node-path trên 3 file nv2 thật (điểm + pose khớp nhau), 14 pose
  đều chạy, không còn hằng số trong `onTestRig`, `scoreTestRig` vẫn
  8 test. Chạy 2 lần, số PASS phải giống nhau.
- `node test/test-nv2.js` — 19 assert trên 3 file nv2 thật + ghi
  `test/test-nv2.json`.
