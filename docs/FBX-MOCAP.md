# FBX Mocap — Demo-Game3D

Nhóm mở rộng danh mục FBX: nhập mocap (FBX/BVH/CMU/video) → retarget lên nhân
vật → làm sạch / trộn / cắt / batch → đo audit → xuất GLB/BVH + manifest, rồi
dùng script Blender 5.1 để lấy file FBX thật. Tài liệu này ghi những gì đã
**đo thật bằng trình duyệt** (headless Chromium trên VM, 2026-12-01) và giới
hạn thật. Tài liệu của đợt FBX trước: `docs/FBX-PAGES.md` (15 trang đầu).
Script Blender 5.1: `docs/FBX-BLENDER51.md`.

> Chạy hoàn toàn trong trình duyệt theo luật đo được, **không phải AI cloud**,
> không gọi API ngoài, không tải file lên máy chủ. Trình duyệt **không xuất
> FBX trực tiếp** — xuất GLB/BVH rồi đổi sang FBX bằng Blender (xem §2).
> Chưa kiểm trên điện thoại thật.

## 1. Bảng danh mục (7 trang mới + 5 trang nâng cấp)

| # | Trang | Tính năng chính |
|---|---|---|
| 1 | `tools/fbx-mocap-studio.html` | Nhập mocap FBX/BVH + nhân vật FBX/GLB, retarget clip lên rig, phát thử, đo tay vung / trượt chân / góc khớp từng frame, kiểm biến dạng, xuất GLB + BVH + manifest |
| 2 | `tools/fbx-mocap-batch.html` | Chuyển đổi / tách hàng loạt file mocap: hàng đợi nhiều file, % từng file + % tổng + ETA, audit từng clip, xuất BVH + manifest từng file |
| 3 | `tools/fbx-mocap-cleaner.html` | Làm sạch clip: gỡ spike (lệch nội suy > 8°), làm mượt jitter (Savitzky-Golay 7 điểm), sửa trượt chân (khóa vị trí hông XZ khi bàn chân chạm đất); audit trước/sau + bảng cờ lỗi |
| 4 | `tools/fbx-mocap-blender.html` | Trộn 2 clip thành 1: crossfade hoặc chồng lớp (trọng số từng clip); xem trước trên skeleton CMU 31 khớp hoặc trên nhân vật; audit clip đã trộn; xuất BVH + GLB + manifest |
| 5 | `tools/fbx-mocap-trimmer.html` | Cắt / lặp / tách clip theo frame; nút "Tìm điểm lặp tốt nhất" (lỗi mối nối nhỏ nhất) |
| 6 | `tools/fbx-motion-library.html` | Danh mục clip: 12 clip CMU thật của repo + clip user tải lên + clip trích từ video; tìm kiếm / lọc theo tên, trạng thái, nguồn, độ tin cậy tối thiểu; cờ audit + độ tin cậy + nguồn gốc từng clip; chọn clip để audit, xem trước trên nhân vật, gắn rồi xuất GLB/BVH |
| 7 | `tools/fbx-video-mocap.html` | Nhập VIDEO (mp4/webm) → trích pose 3D từng frame bằng MediaPipe Tasks Vision Pose Landmarker chạy trong trình duyệt → giải 31 khớp CMU → làm mượt → audit khớp tay/chân từng frame → retarget lên rig nhân vật FBX/GLB → xuất GLB + BVH + manifest; gửi clip sang Motion Library (nguồn "video") |
| 8 | `tools/fbx-clip-library.html` (nâng cấp) | Duyệt + gắn 81 clip procedural và 12 clip CMU lên file FBX; **mới: đọc được clip video gửi từ trang Video Mocap** qua sessionStorage (key mới `fbx-video-mocap.clip.v1` dạng `{clip:{tracks}}` lẫn key cũ `fbx-mocap-video-clips` dạng `{name, bvhText, ...}`) |
| 9 | `tools/fbx-animation-player.html` (nâng cấp) | Phát clip gốc trong FBX; **mới: đo quãng di chuyển** cổ tay trái/phải + bàn chân trái/phải theo khung (quãng đường, dịch thẳng, ngang |Δx|, dọc |Δy|, vị trí trước → sau, bước lớn nhất/khung) |
| 10 | `tools/fbx-retarget.html` (nâng cấp) | Gắn clip từ FBX nguồn lên rig FBX đích, mapping, đo góc trước/sau, xuất GLB |
| 11 | `tools/fbx-inspector.html` (nâng cấp) | Soi cấu trúc FBX: version, cây node, xương, clip + track, material, texture, morph; cảnh báo xương trùng tên, track thiếu key, texture thiếu file, clip rỗng |
| 12 | `tools/fbx-to-bvh.html` (nâng cấp) | Trích clip trong FBX ra BVH; **mới: chế độ batch** nhiều file .fbx liên tiếp, mỗi file lấy clip đầu tiên |

7 trang mới đã có link ở `index.html`, mục "Danh mục FBX — 24 công cụ"
(đếm bằng script ngày 2026-12-01: đủ 7/7 link; lưu ý mục này chứa 25 thẻ
trong khi tiêu đề ghi 24 — lệch 1, chỉ ghi nhận, chưa sửa).

## 2. Pipeline

```
video (quay người thật, mp4/webm)
  → tools/fbx-video-mocap.html — trích pose 3D từng frame (MediaPipe,
    chạy trong trình duyệt) → giải 31 khớp CMU → audit → clip chuẩn
  → tools/fbx-motion-library.html — clip video hiện ở đây (nguồn "video")
  → tools/fbx-mocap-studio.html — retarget clip lên nhân vật FBX/GLB
  → tools/fbx-mocap-cleaner.html / fbx-mocap-blender.html /
    fbx-mocap-trimmer.html — làm sạch / trộn / cắt (tùy chọn)
  → tools/fbx-mocap-batch.html — xử lý hàng loạt, xuất BVH + manifest
  → tools/fbx-to-bvh.html — FBX → BVH (đơn file hoặc batch)
  → scripts/bvh_to_fbx_blender51.py — Blender 5.1: nhập BVH + nhân vật,
    retarget, xuất FBX (xem docs/FBX-BLENDER51.md)
  → scripts/autorig_genai_blender51.py — nhân vật mesh-only: đo landmark,
    đặt xương kiểu Auto Rig Pro Gen AI, bind da, verify, tự sửa, xuất FBX
```

Hai script Blender đã kiểm (không sửa ở đợt này): link tải trên các trang
trả 200, `bvh_to_fbx_blender51.py` 40.335 B, `autorig_genai_blender51.py`
78.968 B.

## 3. Cách dùng từng trang

### 3.1 FBX Mocap Studio
1. Nhập nhân vật (.fbx/.glb đã rig) → xem số xương + mapping (vd Mixamo
   41 xương, mapping 20/23).
2. Nhập file mocap (.fbx/.bvh) hoặc chọn clip CMU trong danh mục 12 clip
   của repo.
3. Chọn clip → bấm "Retarget" → bấm "Đo clip" (tay vung / trượt chân /
   góc khớp, điểm audit /100).
4. Xuất GLB / BVH / manifest. Muốn FBX: mở BVH trong Blender rồi Export FBX,
   hoặc mở GLB trong Blender rồi Export FBX.

### 3.2 FBX Mocap Batch
Nhập nhiều file mocap (.fbx/.bvh) vào hàng đợi → bấm "Bắt đầu" (chạy tuần
tự từng file, % từng file + % tổng + ETA + nút Hủy thật) → bấm "Xuất tất
cả" để tải BVH + manifest từng file. Mỗi file được tách thành từng clip,
đo audit từng clip.

### 3.3 FBX Mocap Cleaner
Nhập 1 clip (.fbx/.bvh) → xem điểm audit + bảng cờ lỗi trước khi làm sạch
→ bấm làm sạch (gỡ spike > 8°, Savitzky-Golay 7 điểm, khóa hông XZ khi
chân chạm đất) → so điểm audit trước/sau → xuất BVH đã sạch.

### 3.4 FBX Mocap Blender
Nhập clip A + clip B (.fbx/.bvh) → chọn crossfade (A chạy trước, chuyển
dần sang B trong cửa sổ fade) hoặc chồng lớp (B cộng độ lệch lên nền A,
nhân trọng số) → xem trước trên skeleton CMU 31 khớp hoặc trên nhân vật
(nhập thêm file nhân vật) → audit clip đã trộn → xuất BVH + GLB + manifest.

### 3.5 FBX Mocap Trimmer
Nhập 1 clip → chọn khoảng frame để cắt, hoặc lặp toàn bộ clip N lần (có
blend mối nối), hoặc tách thành nhiều clip theo các khoảng đã chọn → nút
"Tìm điểm lặp tốt nhất" chọn điểm nối có lỗi nhỏ nhất → xuất BVH từng đoạn.

### 3.6 Motion Library
Mở trang là thấy 12 clip CMU của repo (đã audit sẵn). Tìm kiếm / lọc theo
tên, trạng thái, nguồn, độ tin cậy tối thiểu. Nhập nhân vật để xem trước
clip trên nhân vật. Clip user tải lên và clip trích từ video (gửi từ trang
Video Mocap) hiện cùng danh mục, có ghi rõ nguồn. Chọn clip → audit →
gắn → xuất GLB/BVH.

### 3.7 FBX Video Mocap
1. Nhập video (.mp4/.webm, quay người thật, đủ sáng, người trong khung hình).
2. Chọn fps trích (mặc định 10) + model (`auto` = thử lite trước, nếu chậm
   thì lên full) → bấm "Trích pose". Lần đầu cần mạng để tải file `.task`
   (~9 MB, pose_landmarker_full) và runtime tasks-vision; lần sau dùng
   cache trình duyệt.
3. Xem kết quả: số khung, presence trung bình, số cờ audit, điểm audit;
   xem ảnh overlay (skeleton vẽ lên video) để tự kiểm khớp tay/chân.
4. Tùy chọn: nhập nhân vật để retarget + xuất GLB có mesh; không có nhân
   vật vẫn xuất được BVH + GLB skeleton-only (không mesh).
5. Bấm "Gửi sang Motion Library" → clip hiện ở trang Motion Library
   (nguồn "video", session-only — tải lại trang là mất).
6. Muốn FBX: dùng file BVH đã xuất với script Blender 5.1 (§2).

### 3.8 FBX Clip Library (clip video)
Clip video gửi từ trang Video Mocap hiện trong thư viện với nhãn "Trích từ
video", kèm audit đo lúc trích + độ tin cậy. Gắn clip video lên nhân vật
như clip CMU/procedural, xuất GLB kèm clip đã gắn.

### 3.9 FBX Animation Player (đo travel)
Nhập file .fbx có clip (chỉ nhận .fbx) → chọn 1 clip → bấm "Đo quãng di
chuyển (lấy mẫu theo khung)". Trang bước mixer từng khung (tối đa 600 mẫu
mỗi khớp, 30 fps), đo vị trí world của cổ tay trái/phải + bàn chân
trái/phải: quãng đường, dịch thẳng, ngang |Δx|, dọc |Δy|, vị trí trước →
sau, bước lớn nhất/khung. Clip nào không có xương cổ tay/bàn chân theo
`js/mapping.js` thì báo rõ "không đo được", không bịa số 0.

### 3.10 FBX to BVH (đơn + batch)
Đơn file: nhập .fbx → chọn clip, khoảng khung, fps đích → xem bảng mapping
xương FBX → xương BVH → "Xuất" rồi "Tải về". Batch (mục 4 của trang):
thêm nhiều file .fbx (multiple) → "Bắt đầu" → mỗi file lấy **clip đầu
tiên**, chuyển xong bấm "Tải .bvh" ở từng hàng.

## 4. Số đo đã kiểm (trình duyệt thật, 2026-12-01)

Bằng chứng: `~/workspace/fbx-mocap-test/browser-probe-report.json`,
`probe-3b-report.json`, ảnh chụp cùng thư mục; file BVH tải về
`bvh-batch-*.bvh`, `mocap-batch-*.bvh`.

### 4.1 Studio — Mixamo + Walk CMU 02_01
- Nhập FBX Mixamo: 41 xương (~7,4 s). Nhập BVH CMU 02_01: 344 frame,
  120 fps, 2,86 s (~23,6 s). Chọn clip 02_01 → Retarget (~31,7 s).
- Audit sau retarget: **92/100 (Cao)**. Tay vung trái **0,797 m** (đường đi
  2,341 m) · phải **0,844 m** (đường đi 2,794 m).
- Trượt chân: không đo được trên clip này (không có track vị trí hông X/Z
  — chỉ có bob Y; số trượt sẽ bằng sải chân nên không hiện số).
- Xuất được BVH + GLB (2 file tải về). 0 console error.
- GLB boss1 (22 xương, 14 clip): mapping 21/23 (91%), 0 lỗi.
- Layout 4 cỡ (390/768/1280/1919): không tràn, không nút chồng.

### 4.2 Clip Library — phát + gắn + clip video
- FBX Mixamo: 41 xương, mapping 20/23 (87%). Thư viện hiện
  **93 / 93 clip — 81 procedural + 12 CMU thật**.
- Phát clip CMU Walk: time-label tiến **0,46 s → 2,24 s trong 3 s**.
- Gắn clip: toast "Đã gắn '02_01' — 1 clip đã gắn".
- Clip video qua sessionStorage (key mới `fbx-video-mocap.clip.v1`):
  thư viện hiện **94 / 94 clip — 81 procedural + 12 CMU thật + 1 từ video**;
  nút clip video hiện audit + độ tin cậy ("Audit video: 3 cờ, điểm 72/100
  — đã đo lúc trích từ video · Tin cậy trung bình"). Lưu ý: clip video này
  là clip giả do probe tự chèn để kiểm đường truyền key, không phải trích
  thật (xem §4.4).

### 4.3 Animation Player — travel trên clip thật
Clip `StaffSpin` trong file `thieulam-Rigged-Mocap.fbx` (Mixamo 23 xương,
1 clip, 120 khung @30fps, 3,99 s, 22 track), đo trong ~6 s, **4/4 khớp
đo được, tổng quãng đường 4 khớp 33,701 m**:

| Khớp | Quãng đường | Dịch thẳng | Ngang \|Δx\| | Dọc \|Δy\| | Trước → Sau | Bước lớn nhất/khung |
|---|---|---|---|---|---|---|
| Cổ tay trái | 12,652 m | 0,460 m | 0,096 m | 0,444 m | (-0,71, 0,79, 0,00) → (-0,81, 1,23, 0,07) | 353,4 mm |
| Cổ tay phải | 9,500 m | 0,496 m | 0,435 m | 0,184 m | (0,71, 0,79, -0,00) → (0,27, 0,61, -0,15) | 321,6 mm |
| Bàn chân trái | 5,894 m | 0,313 m | 0,266 m | 0,039 m | (-0,14, 0,11, -0,00) → (-0,41, 0,07, -0,16) | 150,4 mm |
| Bàn chân phải | 5,654 m | 0,466 m | 0,313 m | 0,003 m | (0,14, 0,11, -0,00) → (0,45, 0,10, -0,35) | 133,8 mm |

Đơn vị mét, theo vị trí world, lấy mẫu 30 fps. Ảnh:
`player-thieulam-staffspin-travel.png` (đã tự xem: nhân vật thiếu lâm
hiện đúng, bảng travel đủ 4 khớp).

Phát hiện khi đo: file FBX retarget v9 (`nhanvat2_1_mixamo_202228_CMU_Walk.fbx`,
34 xương `bone_0`…`bone_33`, clip `Scene` 86 khung @30fps) **không đo
được travel** — tên xương `bone_N` không khớp alias nào của `js/mapping.js`
nên trang báo rõ "không có xương cổ tay/bàn chân", không bịa số. Muốn đo
travel trên clip retarget UniRig thì cần file FBX giữ tên xương Mixamo
(vd file `thieulam-Rigged-Mocap.fbx` ở trên), hoặc bổ sung mapping theo
chỉ số xương UniRig (chưa làm).

### 4.4 Video Mocap — trích thật từ video

Trích thật bằng MediaPipe PoseLandmarker trong trình duyệt headless
(probe `~/workspace/fbx-mocap-test/probe-video-short.mjs`, kết quả
`probe-video-short.json`, log `probe-video-short.log`). Vì trích video đầy
đủ trên VM quá chậm (xem ghi chú cuối mục), số đo chính lấy trên **đoạn
trích 2 giây đầu** của mỗi video (file 480p, `-t 2 -c copy` từ bản 480p),
5 fps, model **lite**, delegate **GPU**, không nạp nhân vật trước (chỉ
trích skeleton). Mỗi đoạn = 11 khung, 2,00 s. Runtime tasks-vision 1.2.3
+ file `.task` được probe phục vụ từ cache local (VM headless không ra
mạng ngoài; HTML giao người dùng vẫn trỏ CDN thật).

| Chỉ số | staff10-2s (múa quyền) | suit6-2s (mocap suit) |
|---|---|---|
| Thời gian trích | 369.970 ms (~6,2 phút) | 324.666 ms (~5,4 phút) |
| Khung có pose / tổng | 11/11 (seek lỗi 0, không thấy người 0) | 11/11 (seek lỗi 0, không thấy người 0) |
| Khung tĩnh bỏ qua | 3 | 2 |
| Presence trung bình | 0,969 (frame thấp: 0) | 0,811 (frame thấp: 0) |
| Chiều cao ước lượng | 1,55 m | 1,514 m |
| Frame ngoại lai đã bỏ | 0 | 0 |
| Cờ kiểm solveClip | 0 (spike 0) | 0 (spike 0) |
| Điểm audit FBX | **0/100** | **58/100** |
| Tay vung L / R | 0,627 m / 0,783 m | 0,128 m / 0,142 m |
| Trượt chân | 0,238 m | 0,066 m |
| Trạng thái gợi ý | Attack (tay vung 0,783 m, chân gần như đứng yên) | Unknown (tay 0,142 m, chân 0,066 m) |

Điểm audit = `100 − 12×cờ nặng − 6×cờ vừa − 2×cờ nhẹ`, kẹp ở 0
(`js/fbx-mocap-studio-app.js`).

- **staff10-2s — 0/100:** danh sách cờ hiển thị ≥15 cờ (trang hiển thị
  tối đa 20; đoạn text probe lưu bị cắt ở 800 ký tự), **toàn bộ ở tay và
  ngón trái**: `LeftForeArm` x/y/z (spike 5 + jitter 7,60–12,25°),
  `LeftHand` x/y/z (jitter tới 27,68°), `LeftHandIndex1` (jitter tới
  55,43°). Landmark ngón tay MediaPipe nhiễu khi tay vung nhanh — khớp
  với cảnh báo "cờ cổ tay khi đấm nhanh không tin cậy". Kiểm solveClip
  của clip đã solve thì 0 spike: nhiễu nằm ở track thô trước khi solve.
- **suit6-2s — 58/100:** 7 cờ, toàn bộ dạng "biên độ góc chỉ 0,00° —
  khớp gần như không cử động" ở `thighL/toeL/thighR/toeR/neck/armL/armR`
  (7 cờ vừa × 6 = 42 điểm trừ). 2 giây đầu của clip suit là đoạn đứng
  gần như yên nên các khớp này thật sự ít cử động — cờ đúng, không phải
  lỗi trích.

**Tự xem overlay bằng mắt** (frame giữa 5/11, ảnh
`video-staff10-2s-overlay.png` và `video-suit6-2s-overlay.png`):
- staff10: skeleton đứng thẳng, tay trái gập lên gần đầu, tay phải đưa
  ra ngang, 2 chân thẳng song song, đầu (cụm landmark mặt) đúng trên vai
  — khớp tay/chân tự nhiên, không xoắn, không rời khớp.
- suit6: người đứng, 2 tay buông dọc thân, 2 chân thẳng, bàn chân tách
  nhau — tư thế đứng bình thường, không biến dạng.
- Cả 2 ảnh: **chỉ thấy skeleton trên nền đen, không thấy khung hình
  video phía sau** (xem §6 — `drawOverlay` vẽ khung hình hiện tại của
  thẻ video; trong headless khung hình không được present nên đen; chưa
  xác nhận trên trình duyệt thật).

**Gửi sang thư viện (e2e, staff10):** bấm gửi xong toast "Đã gửi
\"probe-staff10-2s\" sang Motion Library + Clip Library (nguồn: video,
trạng thái: Attack, độ tin cậy 0/100)"; mở clip-library thấy clip
"probe-staff10-2s · Clip trích từ video (phiên này) · 5 fps · 11 khung ·
31 khớp · 2,00s · Trích từ video · Audit…" (số CMU đọc được lúc đó là 0
vì danh mục CMU chưa tải xong khi probe đọc sau 3 giây — xem §6).

**Console trong 2 lần trích:** 0 lỗi của app. 3 mục log mạng đều vô hại:
telemetry của MediaPipe tới `odml.pa.googleapis.com` bị chặn
(`ERR_TUNNEL_CONNECTION_FAILED` — VM không có mạng ngoài) và 1 request
`GLTFExporter.js` bị hủy khi probe tải lại trang giữa 2 video.

**Video đầy đủ (giới hạn VM, nói thật):** trích video nguyên bản 10 s /
6 s ở 720p, 10 fps **không xong trong 900 s chờ của probe** — chi phí
~14–18 s/khung trên VM (seek H.264 bằng phần mềm ~7 s/khung + suy luận
GPU trên SwiftShader chậm; riêng tải model đã mất ~3–7 phút, khung đầu
tiên tới sau +162–434 s). Bằng chứng từng phần từ các lần chạy 480p bị
ngắt giữa chừng: staff10 tới 44/101 khung đã lấy mẫu (có pose 28, tĩnh
bỏ qua 16, seek lỗi 0, không thấy người 0) sau 634 s; suit6 tới 35/61
(có pose 22, tĩnh 13, seek 0, không thấy người 0) sau 656 s. Kết luận:
trích chạy đúng (pose nhận được, 0 lỗi seek, 0 khung mất người), chỉ là
VM này quá chậm để xong video dài trong một lần probe; các số ở bảng trên
là thật nhưng lấy từ đoạn 2 giây. Trên máy thật có GPU, tốc độ sẽ nhanh
hơn nhiều (chưa đo).

### 4.5 Batch — to-bvh trên clip thật + mocap-batch
**FBX → BVH batch** (3 file FBX v9, mỗi file 1 clip `Scene`, 34 xương,
105 kênh, 30 fps; chuyển xong 3/3, 0 lỗi, 100%):

| File | Frame BVH | Kênh | Khớp | Kích thước BVH |
|---|---|---|---|---|
| `nhanvat2_1_mixamo_202228_CMU_Walk_Scene.bvh` | 87 | 105 | 34 | 72.875 B |
| `nhanvat2_1_mixamo_202228_CMU_Run_Scene.bvh` | 38 | 105 | 34 | 35.419 B |
| `nhanvat2_1_mixamo_202228_CMU_Attack_Scene.bvh` | 121 | 105 | 34 | 99.708 B |

(Số frame BVH = số khung clip + 1 khung cuối bao hàm.) File BVH đã tải
về và đếm lại bằng script (đọc header `Frames:`/`CHANNELS` + đếm
`ROOT`/`JOINT`).

**Mocap Batch** (BVH CMU 02_01 thật, 344 frame, 120 fps): hàng đợi
"1 file · xong 1 · lỗi 0 · chờ 0 · 1 clip · 100%", kết quả "Batch xong:
1 file xong, 0 lỗi, 0 đã hủy, 1 clip". File tải về:
`02_01-02-01.bvh` **240.138 B, 344 frame, 96 kênh, 31 khớp, 120 fps** +
`02_01-manifest.json` 786 B.

Lưu ý đo được: 3 file v9 tham chiếu texture ngoài `*.fbm` không kèm theo
file nên trình duyệt báo 404 cho `…_Walk.fbm` / `…_Run.fbm` /
`…_Attack.fbm` (2 dòng console mỗi file: 1 HTTP-404 + 1 "Failed to load
resource"). Đây là file test thiếu texture, không phải lỗi trang — chuyển
đổi vẫn xong 3/3, 0 lỗi chuyển đổi.

### 4.6 Sửa lỗi console (đợt này)
Lỗi thật tìm được ở probe trước (báo cáo cũ `browser-probe-report.json`
lúc 01:15, tổng 6 lỗi trên 5 trang): `js/fbx-mocap-studio-app.js` chạy
`initApp` vô điều kiện khi được import làm thư viện, gây lỗi trên các
trang khác — batch/cleaner/blender/trimmer:
`TypeError: Cannot read properties of null (reading 'appendChild')` ở
`new Viewer (js/viewer.js:18)` và `Cannot set properties of null (setting
'textContent')` ở `setStep`; motion-library thêm lỗi
`js/fbx-video-mocap-app.js` initApp: `Cannot read properties of null
(reading 'addEventListener')`.

Cách sửa (đã có trong code từ builder 3, theo mẫu Wave 1
`js/file-validator-app.js` — gate init, không để app trang này chạy trên
trang khác):
- `js/fbx-mocap-studio-app.js`: chỉ gọi `initApp()` khi
  `document.getElementById('file-mocap')` tồn tại (chỉ có ở trang studio).
- `js/fbx-video-mocap-app.js`: chỉ gọi `initApp()` khi
  `document.getElementById('file-video')` tồn tại (chỉ có ở trang video).

Kiểm lại bằng probe 2026-12-01 (builder 3b): **batch, cleaner, blender,
trimmer, motion-library đều 0 console error** (clip-library cũng 0).
Test Node hồi quy mới (3 check mỗi file, trong
`test/test-fbx-mocap-studio.js` và `test/test-fbx-video-mocap.js`): guard
tồn tại + chỉ 1 lần gọi `initApp().catch` + id chỉ có ở đúng trang của nó.

## 5. Test

| Suite | Kết quả |
|---|---|
| `test/test-fbx-mocap-studio.js` | 82 PASS / 0 FAIL (gồm 3 check guard mới) |
| `test/test-fbx-video-mocap.js` | 37 PASS / 0 FAIL (gồm 3 check guard mới) |
| `test/test-fbx-video-clip-library.js` | 27 PASS / 0 FAIL (hồi quy sessionStorage) |

Toàn bộ suite: `~/workspace/animation-redesign-test/run-full-suite.sh`
(chạy từng file `test/test-*.js` tuần tự, chỉ đếm dòng tổng kết cuối),
log `~/workspace/fbx-mocap-test/full-suite.log`. Baseline do coordinator
đo trước đợt này: 8.341 PASS / 3 FAIL, 105 suite (3 fail duy nhất là
`test-i18n.js` 45/3 có sẵn từ trước).

| Suite | Kết quả |
|---|---|
| `test/test-fbx-mocap-studio.js` | 82 PASS / 0 FAIL (gồm 3 check guard mới) |
| `test/test-fbx-video-mocap.js` | 37 PASS / 0 FAIL (gồm 3 check guard mới) |
| `test/test-fbx-video-clip-library.js` | 27 PASS / 0 FAIL (hồi quy sessionStorage) |
| `test/test-i18n.js` | 45 PASS / 3 FAIL (đúng baseline, có sẵn từ trước) |
| `test/test-advanced-animation-glbcases.js` | **17 PASS / 17 FAIL — MỚI so với baseline** |

**Chênh lệch so với baseline (nói rõ):** `test-advanced-animation-glbcases.js`
17 FAIL không phải do nhóm FBX gây ra — nhóm này không đụng
`js/import.js`, `js/advanced-animation.js` hay file test đó. Trong lúc
đợt này đang chạy, một builder khác (nhóm advanced-animation) đã sửa
`js/import.js` (mtime 2026-12-01 03:59 UTC) và chính file test glbcases
(mtime 04:08 UTC); các check lỗi (h2: `importAndRig` bỏ clip của file
gốc; h3: `exportGLB` bỏ track hips-bob đơn vị m) thuộc về nhóm đó, nằm
ngoài phạm vi sửa của nhóm FBX nên không sửa ở đây — coordinator cần
chuyển cho nhóm advanced-animation. Chạy lại trực tiếp file test này vẫn
ra 17/17 FAIL, không phải flake.

**Trạng thái chạy toàn suite — ĐÃ XONG (2026-12-01 07:44 UTC):**
`~/workspace/fbx-mocap-test/full-suite.log` —
**TOTAL: 10.801 PASS / 22 FAIL, 155 suite.**
Lưu ý so baseline (8.341/3, 105 suite): cây test đã phình lên **157 file
test** trong lúc đợt này chạy (các builder khác thêm file), và 2 suite
quá 600 s bị ghi TIMEOUT, không tính vào tổng (155 = 157 − 2 timeout).
4 suite fail:
- `test-advanced-animation-glbcases.js` 17/17 — nhóm advanced-animation
  (xem trên).
- `test-i18n.js` 45/3 — đúng baseline, có sẵn từ trước.
- `test-fullsite-silent-refusals.js` 57/1 — check "optimizer: browser app
  guarded by #opt-results presence" (trang export-optimizer, ngoài phạm
  vi nhóm FBX; chạy lại trực tiếp 2 lần đều tái hiện, không phải flake).
- `test-blender-addons.js` 145/1 — **flake**: chạy lại trực tiếp 2 lần
  đều 146/0.
2 suite TIMEOUT (không tính vào tổng): `test-autogen.js`,
`test-mocap-video.js` — đều quá 600 s/suite (xử lý nhiều file GLB/video,
quá chậm trên VM này).
VM đang quá tải (load average ~47 trên 1,5 CPU — có lần chạy suite khác
song song) và runtime restart liên tục (14 lần trong ngày) nên lần chạy
`run-full-suite.sh` trực tiếp bị giết sau 5 suite. Đợt này chạy bằng
script chia nhỏ `~/workspace/fbx-mocap-test/run-suite-chunked.sh` (bỏ
qua suite đã ghi trong log, nối thêm từng suite, giới hạn 600 s/suite,
tổng kết ở cuối — chạy lại sau restart thì tiếp tục từ chỗ đã ghi).
Các suite FBX của nhóm (3 file trên) đều 0 fail; các suite FBX khác
(`test-fbx-converter/inspector/merger/mocap-*`) cũng đều 0 fail.

## 6. Giới hạn thật

- **Không xuất FBX trực tiếp trong trình duyệt.** Xuất GLB/BVH/manifest rồi
  dùng script Blender 5.1 (`docs/FBX-BLENDER51.md`) hoặc mở GLB/BVH trong
  Blender rồi Export FBX.
- **Chưa kiểm trên điện thoại thật.** Mọi số đo ở §4 là headless Chromium
  trên VM.
- **Trích video cần mạng lần đầu** để tải runtime tasks-vision
  (`@mediapipe/tasks-vision@1.2.3`) + file `.task` (~9 MB,
  `pose_landmarker_full`); lần sau dùng cache trình duyệt. Trên VM, trình
  duyệt headless không ra được mạng ngoài (egress proxy tunnel fail) nên
  probe phải phục vụ các file CDN này từ cache local
  (`~/workspace/fbx-mocap-test/mediapipe-cache/`, cùng version, tải bằng
  curl) — HTML giao cho người dùng vẫn trỏ CDN thật.
- **Quay nghiêng làm hông nghiêng theo** — đó là góc nhìn của camera,
  không phải lỗi rig.
- **Cờ cổ tay khi đấm nhanh không tin cậy** (MediaPipe mất landmark tay khi
  chuyển động nhanh / che khuất).
- **footSlide không đo được trên clip importMocap** (clip import từ FBX/BVH
  không có track vị trí hông X/Z — chỉ có bob Y; xem §4.1).
- **Batch to-bvh chỉ convert clip đầu tiên mỗi file** (ghi rõ trong UI).
- **UniRig trái/phải chưa xác nhận** (mapping `bone_N` chưa có kiểm chứng
  trái/phải độc lập; xem thêm §4.3 về travel không đo được trên xương
  `bone_N`).
- Trang Video Mocap **tràn ngang ở 390px** (scrollW 530 > innerW 390, đo
  ngày 2026-12-01; 768px trở lên không tràn) — chưa sửa ở đợt này.
- File FBX tham chiếu texture ngoài (`*.fbm`) mà không kèm file sẽ báo 404
  khi nạp (xem §4.5) — không ảnh hưởng chuyển đổi, nhưng cần kèm đủ file
  `.fbm` khi dùng file đó.
- Trang Motion Library: danh mục clip đôi khi hiện "Đang tải danh mục
  clip…" khi probe đọc sau chỉ 2 giây — **đã xác nhận không phải lỗi
  app**: chờ đủ lâu thì tải xong (diag `diag-libcount.mjs` 2026-12-01:
  "Hiện 12 / 12 clip — CMU 12 · user 0 · video 0 · đã audit 12", 12 nút
  clip, sau ~20 s từ lúc mở trang, 0 console error). VM chậm là nguyên
  nhân; trên máy thật danh mục tải nhanh hơn.
- **Chọn file quá sớm có thể bị bỏ qua lặng lẽ.** `initApp` của các trang
  FBX `await import` động 7 module + tạo Viewer rồi mới gắn listener
  `change` cho ô chọn file; nếu chọn file trong vài giây đầu khi trang
  đang tải module (VM chậm, mạng chậm), sự kiện `change` bắn trước khi
  listener gắn nên file bị bỏ qua, không báo lỗi (diag
  `diag-blender.mjs` 2026-12-01: nạp clip A ngay sau khi mở trang →
  "Chưa nhập clip A."; chờ trang tải xong rồi nạp lại → "344 frame ·
  2,86s · 7 xương"). Cách dùng: chờ trang tải xong hẳn rồi mới chọn
  file; nếu thấy "Chưa nhập…" thì chọn lại file. Đây là giới hạn của
  mẫu initApp hiện tại, áp dụng cho mọi trang FBX có ô chọn file, chưa
  sửa ở đợt này.
- **Overlay video chỉ thấy skeleton, không thấy khung hình video** trong
  ảnh chụp headless (`video-staff10-2s-overlay.png`,
  `video-suit6-2s-overlay.png`): `drawOverlay` vẽ khung hình hiện tại
  của thẻ video rồi vẽ skeleton đè lên; trong headless, khung hình video
  không được present nên nền đen. Chưa xác nhận trên trình duyệt thật
  (có thể trên máy thật sẽ thấy video phía sau skeleton như thiết kế).
  Skeleton và số đo thì đã kiểm là đúng.
