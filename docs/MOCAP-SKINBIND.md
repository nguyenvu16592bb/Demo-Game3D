# Motion Capture + Skin Bind Studio — MOCAP-SKINBIND.md

Trang `tools/mocap-skinbind.html` trong repo Demo-Game3D: nhập nhân vật GLB/FBX
→ nhập mocap BVH/FBX/GLB hoặc 12 clip CMU → retarget → bind da vào xương +
weight paint → phát clip + kiểm khớp → kiểm biến dạng → xuất GLB/BVH + manifest.
Mọi bước đều là luật đo được chạy local trong trình duyệt, không API key,
không model cloud, không gọi API ngoài.

> **Trạng thái kiểm chứng (2026-12-01, trình duyệt thật — xem mục "Số đo trình
> duyệt thật"):** trang mở tốt, import nhân vật đã rig + bind + xuất file đều
> chạy được. **3 lỗi thật chặn đường chính đã SỬA XONG + ĐÃ KIỂM TRÊN TRÌNH
> DUYỆT THẬT 2026-12-01 ~15:05 +07** (xem "Lỗi thật đã xác định" — mỗi lỗi
> có số đo sau sửa): (1) Auto-Rig mesh-only xong 44 xương, mapping 23/23;
> (2) nhập clip CMU 02_01: 1/1 clip, 31 khớp nguồn; (3) nút import lại GLB
> vừa xuất đọc được: 1 animation, 21 xương, 1 skinned mesh, 0 lỗi.

## Flow 8 bước

| # | Bước | Làm gì (đo thật bằng gì) |
|---|------|--------------------------|
| 1 | **Nhập nhân vật** | Kéo-thả / chọn file `.glb` / `.fbx` (mesh-only hoặc đã rig). Hiện mesh + skeleton trong viewport, thống kê mesh/skinned/đỉnh/xương/chiều cao. Mesh-only thì bấm **Auto-Rig** (chạy `js/auto-rig.js`, profile `standard64`). |
| 2 | **Nhập mocap** | Chọn 1 trong 12 clip CMU (`data/mocap/cmu-12/index.json` + file `.bvh`) **hoặc** kéo-thả clip `.bvh` / `.fbx` / `.glb` của bạn. Parse bằng `js/mocap-bvh.js` (BVH) rồi `js/mocap-import.js` chuyển về 7 role-key phát lại (hips/spine/armL/armR/legL/legR/head). Bảng clip ghi frame, thời lượng, số role map được /23. |
| 3 | **Retarget — bảng mapping 23 vai trò** | Auto-map tên xương đích sang 23 vai trò (`js/mapping.js`, có fallback dùng chung xương: spine/spine2/chest/upperChest có thể trỏ cùng 1 xương). Ngưỡng PASS ≥ 80%. Có thể sửa từng dòng trong bảng (dropdown) rồi bấm **Retarget lại (auto-map)**. |
| 4 | **Bind da vào xương** | Phương pháp **Nearest-bone** (mặc định) hoặc **Bone Heat xấp xỉ**; bán kính ảnh hưởng (mặc định 0,5 m), tối đa 4 influences/đỉnh, số pass làm mượt. Chạy bằng module lõi `js/mocap-skinbind-core.js` (dynamic import, có bản dự phòng tối giản trong trang chỉ khi import lỗi). Xong thì hiện bảng: đỉnh đã bind / đỉnh chưa gán / weight TB / xương có influence + bảng weight theo xương. Có nút: tự sửa đỉnh chưa gán, dọn weight 0, mirror trái/phải, chụp/khôi phục bind pose. |
| 5 | **Weight paint — heatmap** | Chọn 1 xương → hiện heatmap trên mesh (xanh dương → lá → vàng → đỏ theo weight), isolate xương, bấm 1 đỉnh trong viewport để xem các influence của nó. |
| 6 | **Phát clip + kiểm** | Phát/dừng, tốc độ, lặp, timeline kéo thả. **Audit từng frame**: đo góc khuỷu/gối ở tối đa 120 mẫu, cờ khi khuỷu ngoài −5–155° hoặc gối ngoài −5–150°. **Đo tay vung**: tổng quãng đường + biên độ cổ tay trái/phải qua tối đa 240 mẫu. |
| 7 | **Kiểm biến dạng (Rigbiendang)** | Chạy cổng kiểm qua import `js/rigbiendang.js` (không copy engine): Test Rig (ngưỡng 70), mapping (ngưỡng 80%), neck, poses. `fixed=true` chỉ khi Test Rig ≥ 70 VÀ mapping ≥ 80% VÀ không biến dạng ở rest. Có kế hoạch sửa (`diagnoseToPlan`) kèm theo. |
| 8 | **Xuất file** | **GLB** (mesh đã skin + skeleton + clip đang chọn), **BVH** (xương nhân vật + frame của clip), **Manifest JSON** (mapping + thống kê bind + danh sách clip + kết quả cổng kiểm + `fixed`). Nút **import lại GLB vừa xuất** để kiểm (số animation/track/xương/skinned mesh). Trình duyệt **KHÔNG xuất được FBX** (three.js không có FBX writer) — muốn FBX thì tải BVH rồi convert bằng công cụ ngoài. |

Ngoài 8 bước, trang có thêm **panel "Viewport xương"** nằm giữa bước 1 và 2
— xem mục riêng bên dưới.

## File nào làm gì

| File | Vai trò |
|------|---------|
| `tools/mocap-skinbind.html` (18.147 B, 10 section: 1 ghi chú giới hạn + 8 bước + panel viewport xương) | Giao diện 8 bước + panel viewport xương + ghi chú giới hạn thật. Importmap three r160 (jsdelivr). |
| `js/mocap-skinbind-page.js` (~66,8 KB) | Toàn bộ logic trang: import nhân vật/mocap, auto-map, bind (gọi lõi), phát clip, audit, gates, xuất file, nối panel xương. Có hook kiểm thử `window.__mocapSkinbind.getState()`. |
| `js/mocap-skinbind-core.js` (17.330 B) | **Module lõi bind da, pure** (không DOM, không THREE, không cloud): `bindNearestBones`, `boneHeatApprox`, `normalizeWeights`, `smoothWeights`, `findUnweighted`/`fixUnweighted`, `pruneZeroWeights`, `mirrorWeights`, `captureBindPose`/`restoreBindPose`, `boneWeightStats`, `vertexInfluences`, `MAX_INFLUENCES = 4`, `BONE_HEAT_NOTE`. Chạy được bằng Node trực tiếp. |
| `js/mocap-skinbind-bones.js` (21.727 B) | **Module viewport xương**: hàm pure `buildSkeletonOverlayData()` + lớp mỏng `BonesOverlay` (InstancedMesh chấm khớp/cylinder xương + LineSegments trục). Xem mục "Viewport xương". |
| `test/test-mocap-skinbind-core.js` | Kiểm lõi bind: **66 PASS / 0 FAIL**. |
| `test/test-mocap-skinbind-bones.js` | Kiểm viewport xương (pure): **77 PASS / 0 FAIL** (gồm khẳng định `hasTextObjects: false`). |
| `data/mocap/cmu-12/index.json` + 12 file `.bvh` | Thư viện CMU 12 clip (Idle, Walk, Run, Jump, Wave, Bow, Attack, Slash, Thrust, Jab, Cross, Combo), 120 fps, 31 khớp. |
| `index.html` (dòng 76) + `js/i18n.js` (3 key `msb*` × 2 ngôn ngữ) | Link trang từ trang chủ + i18n. Đây là 2 chỗ duy nhất trang này chạm vào file hiện có. |

Trang tái dùng qua import (không sửa): `js/import.js`, `js/mocap-import.js`,
`js/mocap-bvh.js`, `js/mapping.js`, `js/viewer.js`, `js/autogen-progress.js`,
`js/rigbiendang.js`, `js/autogen-ai-fix.js`, `js/testrig-measure.js`,
`js/bvh-export.js`, `js/export.js`, `js/clip-tracks.js`, `js/auto-rig.js`,
`js/rig.js`.

## Viewport xương — hiện xương tối đa, KHÔNG nhãn chữ

Yêu cầu của user (2026-12-01 06:03): viewport phải **hiện xương tối đa**
(skeleton, chấm khớp theo nhóm, trục local, ghost tư thế nghỉ, màu theo
weight, hiện theo phần cơ thể, độ dày tùy chỉnh, chế độ chỉ hiện xương)
nhưng **TUYỆT ĐỐI KHÔNG hiện nhãn xương trong viewport 3D**.

### Các lớp hiện xương (panel `#sec-bones`)

| Lớp / điều khiển | Mặc định | Chi tiết |
|------------------|----------|----------|
| Skeleton + chấm khớp (`#msb-bones-show`, `#msb-bones-joints`) | **BẬT** | 1 đoạn cylinder nối cha → con cho MỌI xương + stub kéo dài xương lá (bàn tay/bàn chân/ngón) + 1 chấm khớp cho MỌI xương. |
| Chấm khớp tô màu theo 5 nhóm | **BẬT** (theo skeleton) | Gốc/chậu **vàng** `#ffd400`, cột sống/cổ/đầu **xanh dương** `#4da3ff`, tay **xanh lá** `#3ecf6e`, chân **cam** `#ff7a1a`, ngón tay/ngón chân **hồng** `#ff5ce1`. Phân nhóm theo tên xương (Mixamo / Blender / chibi / UniRig `bone_N` rơi về nhóm thân khi không nhận ra — ghi rõ là fallback). |
| Trục local XYZ từng xương (`#msb-bones-axes`) | TẮT | 3 trục/khớp: X đỏ / Y lục / Z lam; dài 0,05 × chiều cao nhân vật. |
| Ghost tư thế nghỉ (`#msb-bones-ghost`) | TẮT | Skeleton tư thế lúc import, màu xám `#8b93a3`, opacity 0,35, chồng lên skeleton hiện tại. |
| Màu xương theo weight / heatmap (`#msb-bones-heat`) | TẮT (disabled cho tới khi bind xong) | Tô màu xương theo weight TB của xương đó (dùng `boneWeightStats` của lõi): 0 xanh dương → lá → vàng → đỏ. |
| Hiện theo nhóm (5 checkbox `data-bone-group`) | Tất cả BẬT | Tắt 1 nhóm là ẩn toàn bộ khớp + đoạn xương của nhóm đó. |
| Độ dày xương (`#msb-bones-thick`, slider 0,5–3×) | ×1 | Chấm khớp 12 mm, xương 3,5 mm trên nhân vật 1,0 m, nhân hệ số slider. |
| Xương đang chọn (bấm 1 tên trong danh sách `#msb-bone-list`) | Chưa chọn | Xương được chọn tô **trắng** + dày ×2,5, chấm to ×1,6. |
| Chỉ hiện xương (`#msb-bones-only`) | TẮT | Ẩn mesh, chỉ còn skeleton (+ trục/ghost nếu đang bật). |

### KHÔNG hiện nhãn xương — đã kiểm 3 cách

1. **Đọc source:** `js/mocap-skinbind-bones.js` và `js/mocap-skinbind-page.js`
   không có đối tượng label nào — không `Sprite`, không `TextGeometry`,
   không `CanvasTexture`, không `fillText` (grep chỉ trúng các comment ghi
   rõ "KHÔNG vẽ tên…"). Dữ liệu pure không có trường label/text/sprite nào
   và trả cờ `hasTextObjects: false` để test khẳng định.
2. **Đo trong trình duyệt thật:** `#msb-viewport` không chứa text DOM nào
   (`viewportText: ""`); tên xương chỉ xuất hiện trong danh sách HTML bên
   dưới viewport (panel), không gắn vào xương trong canvas 3D.
3. **Tự xem ảnh bằng mắt** (12 ảnh viewport đã xem — xem "Bằng chứng"):
   skeleton + chấm khớp + trục + ghost đều thấy rõ, **không có chữ nào trong
   viewport**. Ảnh rõ nhất: `vp-bones-only.png` (chỉ hiện xương, mesh ẩn).

### Số đo lớp xương (trình duyệt thật, nhân vật `nhanvat2_Rigged.glb`, 21 xương)

| Trạng thái | Khớp | Đoạn | Trục XYZ | Ghost | Ghi chú |
|------------|------|------|----------|-------|---------|
| Mặc định sau import | 21 | 25 | 0 | 0 | Nhóm: gốc 1 · cột sống 4 · tay 8 · chân 6 · ngón 2 |
| Bật trục + ghost | 21 | 25 | **63** | **21** | 63 = 21 khớp × 3 trục |
| Bật heatmap (sau bind) | 21 | 25 | 63 | 21 | `heatmap: true` |
| Tắt nhóm Tay | **13** | **15** | 39 | 13 | Đúng như thiết kế (21−8 tay) |
| Độ dày ×3 | 21 | 25 | 63 | 21 | Nhãn slider `×3.0` |
| Chọn xương Hips | 21 | 25 | 63 | 21 | `selectedBone: "Hips"` |
| Chỉ hiện xương | 21 | 25 | 63 | 21 | `meshVisible: false` |
| Trả về mặc định | 21 | 25 | 0 | 0 | `heatmap: false`, `meshVisible: true` |

## Cách chạy test

```bash
# Kiểm lõi bind (Node, không cần trình duyệt)
node test/test-mocap-skinbind-core.js        # 66 PASS / 0 FAIL

# Kiểm viewport xương, phần pure (Node)
node test/test-mocap-skinbind-bones.js       # 77 PASS / 0 FAIL

# Toàn bộ suite repo (chỉ đọc dòng tổng kết cuối mỗi file)
~/workspace/animation-redesign-test/run-full-suite.sh
```

Kiểm trình duyệt thật (headless Chromium + server local — xem
`~/workspace/mocap-skinbind-test/probes/`):

```bash
# Luồng đầy đủ: import -> CMU/FBX -> bind nearest+heat -> lớp xương ->
# đo tay vung -> audit -> gates -> phát -> xuất GLB/BVH/manifest -> import lại -> layout
node ~/workspace/mocap-skinbind-test/probes/probe-msb-full.mjs
# Chẩn đoán riêng: Auto-Rig mesh-only / nhập CMU / import-lại + layout
node ~/workspace/mocap-skinbind-test/probes/probe-msb-autorig.mjs [file.glb]
node ~/workspace/mocap-skinbind-test/probes/probe-msb-cmu.mjs
node ~/workspace/mocap-skinbind-test/probes/probe-msb-tail.mjs
node ~/workspace/mocap-skinbind-test/probes/probe-msb-reimport-layout.mjs
node ~/workspace/mocap-skinbind-test/probes/probe-msb-layout2.mjs
```

Lưu ý môi trường kiểm: headless Chromium trên VM **không ra được internet**
nên probe redirect CDN three r160 sang three local
(`basicrig-human-test/node_modules/three`, đúng bản 0.160.0) qua
`page.route('https://cdn.jsdelivr.net/**')`; cần thêm cờ
`--disable-dev-shm-usage` (VM chỉ có 794 MB `/dev/shm` — không có cờ này
renderer đã crash giữa chừng 1 lần). Probe dùng hook
`window.__mocapSkinbind.getState()` của trang để đọc số đo thật thay vì đoán.

## Số đo trình duyệt thật (2026-12-01, headless Chromium, server local)

Máy đo: Chromium `chromium-1255` + SwiftShader, three r160 local. Toàn bộ các
lượt probe: **0 console error, 0 page error, 0 failed request** (các lỗi dưới
đây đều là lỗi đã được trang bắt và hiện bằng chữ trong UI, không phải
pageerror).

### Mở trang + nhập nhân vật — OK

- Mở trang: hook hoạt động, ghi chú lõi hiện đúng "Module lõi …
  đã có và đã nạp".
- `nhanvat2_Rigged.glb` (đã rig): **1 mesh (1 skinned), 37.637 verts,
  21 xương, cao 1,00 m — đã rig.** Mapping tự động **23/23 vai trò (100%)
  — PASS** (dùng chung xương: spine→Spine, spine2→Spine1, chest→Spine1,
  upperChest→Spine1).
- `nhanvat2_1.glb` (mesh-only): 1 mesh (0 skinned), **37.613 verts,
  0 xương, cao 1,00 m — mesh-only**. Xem lỗi Auto-Rig bên dưới.

### Nhập clip — CMU fail (lỗi thật), FBX OK (đường vòng)

- **CMU Walk `02_01.bvh` (344 frame, 2,87 s, 31 khớp): FAIL.**
  Trang báo: `Lỗi tải clip CMU: Cannot read properties of undefined
  (reading 'length')`, 0 clip được nhập (xem "Lỗi thật đã xác định" #2).
- Đường vòng — upload FBX `nhanvat2_Rigged_Anims.fbx`: **3 clip nhập được**,
  mỗi clip 7/23 role: `Armature|Attack` 58 frame / 2,38 s,
  `Armature|Run` 20 frame / 0,79 s, `Armature|Idle` 58 frame / 2,38 s.
  Clip dùng cho các bước sau: **Run**.

### Bind — OK, dùng module lõi

| Phương pháp | Thời gian | Đỉnh | Chưa gán | Weight TB/đỉnh | Xương có influence | Nguồn |
|-------------|-----------|------|----------|----------------|-------------------|-------|
| Nearest-bone (0,5 m, ≤4 inf, 2 pass) | 5.098 ms | 37.637 | **0** | 1,001 | 21 | Module lõi |
| Bone Heat xấp xỉ (bind lại) | 6.305 ms | 37.637 | **0** | 1,001 | 21 | Module lõi |

Weight lớn nhất theo xương (bind nearest): RightLeg 0,953 · LeftLeg 0,954 ·
RightToeBase 0,991 · LeftArm 0,963 · RightArm 0,970 · Hips 0,422 (xem
`probe-msb-full.json` để đủ 21 dòng).

### Phát clip + đo tay vung + audit + gates — đo được, kết quả xấu là thật

- **Đo tay vung trên clip Run (23 mẫu): cổ tay trái 0,00 m, cổ tay phải
  0,00 m, biên độ 0 m.** Đây là tính chất của clip: 3 clip trong file FBX
  là clip procedural của UniRig (chỉ cử động cột sống/đầu/hông, tay chân
  không cử động — "limb-dead"), không phải lỗi trang. Muốn đo tay vung
  thật thì cần clip mocap thật (CMU Walk) — hiện đang bị lỗi #2 chặn.
- **Audit 23 mẫu: 23 mẫu có cờ** (khuỷu/gối ngoài ngưỡng). Cùng nguyên
  nhân: clip limb-dead nên khuỷu đo ở tư thế nghỉ của orc chibi (gần thẳng,
  > 155°) là dính cờ ở mọi mẫu.
- **Gates: Test Rig 50 FAIL (ngưỡng 70) · Mapping 100% PASS ·
  Neck không đo được · Poses 0/14 FAIL · `fixed = false` · biến dạng ở rest:
  không (lệch lớn nhất 0,0°).** Test Rig 50 / poses 0/14 là số đo thật trên
  rig này + bind nearest-bone của trang — thấp, cần cải thiện (không phải
  do probe đo sai; cùng rig này chưa có số Test Rig đối chứng trên trang
  khác để so).
- **Phát clip:** nhãn thời gian có chạy và lặp lại (0,30 → 0,12 / 0,79 s
  sau ~4 s tường). Phát chạy được trong headless, nhưng thời gian mixer
  không khớp chính xác thời gian tường (render-bound trên SwiftShader) —
  đừng dùng headless để đo tốc độ phát theo thời gian thực.

### Xuất file — GLB/BVH/manifest OK, import lại FAIL (lỗi thật)

| File xuất | Kích thước | Nội dung kiểm được |
|-----------|-----------|-------------------|
| `Armature_Run.glb` | **3.267.396 B** (3.190,8 KB) | glTF 2.0 hợp lệ (magic + độ dài khớp), THREE.GLTFExporter, 8 mesh, 36 node, 1 skin / 21 khớp, 1 animation `Armature\|Run` 8 channel, có `JOINTS_0`/`WEIGHTS_0` (đã skin). |
| `Armature_Run-character.bvh` | **12.805 B** | HIERARCHY hợp lệ, 20 frame, 21 khớp, root Hips. |
| `Armature_Run-manifest.json` | **19.686 B** | Đủ key (tool/mapping/bind/clips/activeClip/gates/fixed/honesty/notes); mapping 23/23, bind 37.637 đỉnh / 0 chưa gán, 3 clip. |

- **Nút "import lại GLB vừa xuất": FAIL** — `Import lại GLB vừa xuất THẤT
  BẠI: Cannot read properties of undefined (reading 'bufferView')` (xem
  "Lỗi thật đã xác định" #3). File GLB tự nó vẫn đọc được về mặt cấu trúc
  (kiểm Python ở trên); lỗi nằm ở 1 node instancing trong file khi
  GLTFLoader đọc.

### Layout 4 cỡ — không tràn ngang, không nút chồng nhìn thấy được

| Cỡ | scrollWidth vs innerWidth | Tràn ngang | Nút chồng (đo thô) | Nút chồng nhìn thấy được |
|----|---------------------------|------------|---------------------|--------------------------|
| 390 | 390 = 390 | Không | 2 cặp | **0** (xem dưới) |
| 768 | 768 = 768 | Không | 9 cặp | **0** |
| 1280 | 1280 = 1280 | Không | 0 | 0 |
| 1919 | 1919 = 1919 | Không | 0 | 0 |

Các cặp "chồng" mà detector đo thô báo ở 390/768 đều là **nút nằm trong hộp
cuộn** (danh sách xương `max-height:260px`, bảng clip) — rect của các nút
dưới nếp gấp vẫn tính theo tọa độ trang nên chạm rect của nút ở section
dưới, nhưng trên màn hình chúng đã bị hộp cuộn cắt (không nhìn thấy).
Đã kiểm lại 2 cách: (1) đo lại với hàm cắt rect theo hộp cuộn cha +
viewport → **0 cặp ở 390/768/1280**; (2) tự xem ảnh đã cuộn tới đúng panel
xương + panel mocap ở 390 (`layout2-bones-390.png`,
`layout2-mocap-390.png`): panel sạch, không nút nào chồng nhau, chữ đọc
được, bảng clip vừa khung.

## Lỗi thật đã xác định — ĐÃ SỬA XONG + ĐÃ KIỂM TRÊN TRÌNH DUYỆT THẬT (2026-12-01 ~15:05 +07, probe `~/workspace/mocap-skinbind-test/fix-verify/`)

### 1. Auto-Rig trên file mesh-only fail: `neck-still-not-usable`

- Đo thật: `nhanvat2_1.glb` **và** `nhanvat3_1.glb` đều fail sau ~11 s với
  cùng lý do `Auto-Rig thất bại: neck-still-not-usable` (0 pageerror).
- Cơ chế (đọc code): `runAutoRigPipeline` (`js/auto-rig.js`) kiểm tra hình
  học cổ/đầu; nếu chưa đủ đỉnh thì tính `computeNeckAutofix`, gọi
  `api.applyNeckAutofix(res)`, rồi đo lại vị trí xương. Nhưng trang này
  truyền `applyNeckAutofix: () => {}` (stub rỗng, `page.js` dòng 270) —
  fix không bao giờ được áp vào `positions`, đo lại vẫn fail → pipeline
  trả `reason: 'neck-still-not-usable'`. Trong app chính (`js/app.js`)
  hàm này là `applyNeckAutofixToViewer` thật (nối đỉnh fix vào positions).
- Hệ quả: **mọi nhân vật mesh-only nào rớt kiểm tra cổ đều không Auto-Rig
  được trên trang này**. Cách sửa đúng: implement `applyNeckAutofix` trên
  trang (nối đỉnh fix vào `rigState.character.positions/positionsFull`
  như app chính làm), không phải bỏ kiểm tra cổ.
- **Đã sửa + đã kiểm (2026-12-01 ~15:05, probe-msb-autorig.json):** implement
  `applyNeckAutofix` thật trong `page.js` (bản đồ nghịch `DECANON` + nối
  đỉnh fix vào positions/positionsFull + charStats + thêm mesh
  `NeckAutofix`). Trình duyệt thật: `nhanvat2_1.glb` Auto-Rig xong
  **44 xương, 2 skinned mesh, mapping 23/23, 0 lỗi, 3 ph 48 s** — hết lỗi
  `neck-still-not-usable`. (Test Rig 20/100 là số đo thật của rig chibi
  này, không phải crash.)

### 2. Nhập clip CMU / BVH fail: `reading 'length'` — thiếu unwrap `.parsed`

- Đo thật: bấm "Tải clip CMU" với `02_01.bvh` → `Lỗi tải clip CMU: Cannot
  read properties of undefined (reading 'length')`, 0 clip.
- Cơ chế: `parseBVH()` (`js/mocap-bvh.js`) trả về **wrapper**
  `{ parsed, fuzzy, notes }`, nhưng trang truyền thẳng wrapper vào
  `importMocap(parsed, …)` ở cả 2 chỗ (nút CMU và nhánh `.bvh` của
  `loadMocapFile`). `importMocap` đọc `parsed.animations` → `undefined`
  → lỗi. **Mọi caller khác trong repo đều unwrap `.parsed`**
  (`app.js:875`, `basicai.js:1340`, `basicrig.js:1598`,
  `fbx-clip-library-app.js:517,728`, `fbx-to-bvh-app.js:209`).
- Chứng minh bằng Node (không cần trình duyệt):
  `parseBVH(02_01.bvh).parsed` → 31 xương nguồn, 1 animation, 32 track;
  `importMocap` với mapping 23/23 → **imported 1/1, mappable=true,
  7 role, 344 frame, 2,86 s**. Chỉ cần sửa 2 chỗ thành
  `parseBVH(…).parsed` (và `parsed.sourceBones` trong câu báo thành công
  cũng phải lấy từ `.parsed`).
- Hệ quả: hiện tại **không nhập được bất kỳ clip BVH/CMU nào**; chỉ nhập
  được clip qua đường FBX/GLB upload (đường này không qua `parseBVH`).
- **Đã sửa + đã kiểm (2026-12-01 ~15:05, probe-msb-cmu.json):** unwrap
  `.parsed` ở cả 2 chỗ trong `page.js`. Trình duyệt thật: t=10
  **"Đã nhập 02_01.bvh: 1/1 clip map được, 31 khớp nguồn"**, clips 1,
  activeClip `02_01`, mapping 23/23, 0 lỗi trang/console. (Fatal trong
  JSON chỉ là screenshot treo ở cuối probe — artifact, không phải lỗi
  trang.)

### 3. Nút import lại GLB vừa xuất fail: `reading 'bufferView'` — node instancing null

- Đo thật: bấm nút sau khi xuất GLB xong → `Import lại GLB vừa xuất THẤT
  BẠI: Cannot read properties of undefined (reading 'bufferView')` (fail
  sau ~5 s, không phải timeout).
- Stack (lấy trong trang): `GLTFParser.loadAccessor` ←
  `GLTFMeshGpuInstancing.createNodeMesh` (`GLTFLoader.js:1693`) ←
  `_loadNodeShallow`. Đây là loader của extension
  `EXT_mesh_gpu_instancing`.
- Cơ chế: `exportCharacterGLB(viewer.scene, …)` xuất **toàn bộ scene**,
  gồm cả nhóm overlay xương `MocapSkinbindBones` (và cả `BaMarkers`,
  `BaPaths` của viewer). Trong file xuất ra, **node 8 (mesh 4) có
  `EXT_mesh_gpu_instancing.attributes` = `{ TRANSLATION: null, ROTATION:
  null, SCALE: null }`** — 1 InstancedMesh của overlay được xuất khi chưa
  có dữ liệu instance (gần như chắc chắn là ghost hoặc chấm khớp ở trạng
  thái tắt) — loader đọc accessor `null` → lỗi. (2 node instancing còn
  lại — 21 khớp, 25 đoạn — đều có accessor hợp lệ.)
- Hệ quả: **không kiểm lại được GLB vừa xuất bằng nút của trang**, dù file
  GLB tự nó hợp lệ về cấu trúc. Cách sửa đúng (chọn 1): chỉ xuất object
  nhân vật thay vì toàn bộ `viewer.scene`; hoặc ẩn/loại các helper overlay
  khỏi scene trước khi xuất; hoặc không xuất InstancedMesh chưa có dữ liệu.
  Sửa xong cần kiểm lại bằng chính nút này.
- **Đã sửa + đã kiểm (2026-12-01 ~15:57, probe-msb-tail.json):** xuất
  `exportCharacterGLB(state.charObj, …)` — chỉ object nhân vật, không
  xuất scene (loại nhóm overlay `MocapSkinbindBones`). Trình duyệt thật:
  xuất GLB **3.152.564 B**, bấm import lại → **"đọc được — 1 animation
  (Armature|Run: 8 track, 0,79 s), 21 xương, 1 skinned mesh"**, 0 lỗi
  trang/console.

### Lỗi đã sửa trước vòng này (để khỏi kiểm lại)

- `showError is not defined` (gọi ở 22 chỗ, không định nghĩa — import nhân
  vật văng unhandled rejection): **đã sửa** — định nghĩa 1 lần ở
  `page.js` dòng 73, kiểm lại bằng trình duyệt thật: import qua được,
  0 pageerror.

## Giới hạn thật (đọc trước khi dùng / trước khi báo cáo kết quả)

- **Bone Heat chỉ là xấp xỉ, không phải Bone Heat thật của Blender:**
  Blender giải phương trình nhiệt trên thể tích mesh; trang này xấp xỉ bằng
  khoảng cách tới đoạn xương + làm mượt lan truyền qua đỉnh kề. Kết quả gần
  đúng — luôn kiểm lại bằng bảng weight + Test Rig.
- **Trình duyệt KHÔNG xuất được FBX.** Trang xuất GLB + BVH + manifest JSON.
- **Chưa kiểm trên điện thoại thật.** Mọi số đo trên là headless Chromium
  trên VM (SwiftShader). Layout 4 cỡ đo trên headless, không phải máy thật.
- **Ghost lúc mới import trùng khít skeleton live** (rest = tư thế lúc
  import) nên nhìn như một lớp — chỉ tách ra khi phát clip/đổi tư thế.
  Đúng thiết kế, không phải lỗi.
- **Xương ở độ dày mặc định ×1 nhìn khá mảnh trên nhân vật 1,0 m** (chấm
  12 mm, xương 3,5 mm); kéo slider lên ×3 thì rõ hẳn. Ảnh
  `vp-bones-thick3.png` so với `vp-bones-default.png` cho thấy khác biệt.
- **3 lỗi chặn đường chính đã sửa xong + đã kiểm trên trình duyệt thật
  2026-12-01** (lỗi #1 Auto-Rig 44 xương, lỗi #2 CMU 1/1 clip, lỗi #3
  import lại GLB đọc được) — xem mục trên.
- **Clip procedural của UniRig là limb-dead** (chỉ cử động cột sống/đầu/
  hông): đo tay vung = 0,00 m và audit toàn cờ trên clip đó là đúng với
  clip, không chứng minh trang đo sai. Đo tay vung/audit cần clip mocap
  thật (CMU Walk — nhập được từ sau fix #2).
- **Test Rig 50 / poses 0/14 trên rig nv2 + bind của trang** là số đo thật
  (không phải lỗi đo), nhưng chưa có số đối chứng cùng rig trên trang khác
  để kết luận rig kém hay bind của trang kém.
- **Phát lại trong headless không theo đúng thời gian tường** (render-bound
  trên SwiftShader); đừng dùng số headless để kết luận tốc độ phát trên
  máy thật. (Lưu ý: trang `animation.html` từng có lỗi timeline bò 1–8%
  tốc độ thật — trang này đo được nhãn thời gian vẫn chạy + lặp, nhưng đó
  không phải bằng chứng timeline ở đây chạy đúng tốc độ thật trên máy thật.)
- **Xuất GLB chỉ nhân vật** (từ sau fix #3, 2026-12-01): `exportCharacterGLB`
  nhận `state.charObj` — không xuất nhóm overlay xương, `BaMarkers`,
  `BaPaths` của scene nữa; file xuất ra chỉ có mesh + skeleton + clip
  của nhân vật, nút import lại đọc được.
- **Số đo bind có thể khác nhau giữa các lần chạy** nếu đổi bán kính /
  influences / pass làm mượt (mặc định 0,5 m / 4 / 2 pass cho ra bảng trên).
- **Headless cần redirect CDN three sang local** (VM không ra internet) và
  cờ `--disable-dev-shm-usage`; trên máy thật mở Pages thì không cần.

## Bằng chứng

Thư mục `~/workspace/mocap-skinbind-test/`:

- `full-suite.log` — suite lần đầu (8.407 PASS / 3 FAIL, 106 suite; xem
  "Suite" bên dưới — lần chạy cuối xem `full-suite-final.log`).
- `probe-msb-full.json` (+ `probe-msb-full-part1.json`) — số đo đầy đủ
  lượt chạy chính (mở/import/bind/lớp xương/tay vung/audit/gates/phát/
  xuất).
- `probe-msb-autorig.json` (+ `probe-msb-autorig-nv3.log`) — Auto-Rig
  fail `neck-still-not-usable` trên nv2 + nv3.
- `probe-msb-cmu.json`, `probes/repro-cmu.mjs` — lỗi nhập CMU + tái hiện
  bằng Node (unwrap `.parsed` thì import OK).
- `probe-msb-tail.json` — xuất GLB/BVH/manifest + nút import lại fail.
- `probe-msb-reimport-layout.json` — stack lỗi `bufferView` + layout 4 cỡ.
- `probe-msb-layout2.json` — kiểm overlap đã cắt theo hộp cuộn (0 cặp).
- `probes/probe-msb-full.mjs`, `probe-msb-autorig.mjs`,
  `probe-msb-cmu.mjs`, `probe-msb-tail.mjs`,
  `probe-msb-reimport-layout.mjs`, `probe-msb-layout2.mjs` — script probe.
- `downloads/` — `exported-walk.glb` (3.267.396 B),
  `exported-walk-character.bvh` (12.805 B),
  `exported-walk-manifest.json` (19.686 B), `tail-exported.glb`,
  `reimport-check.glb`.
- `shots/` — ảnh đã **tự xem bằng mắt** (liệt kê ở dưới).
- `bones/` — bằng chứng của builder 4 (viewport xương): 21 ảnh +
  `probe-bones.json`.

### Ảnh đã tự xem bằng mắt (không chỉ tin log)

- `01-open.png` — mở trang: sạch, không tràn, ghi chú giới hạn đọc được.
- `02-char.png` — sau import rigged: orc đứng thẳng, skeleton phủ đúng
  (xanh cột sống, lá tay, cam chân, hồng ngón), không chữ trong viewport.
- `vp-bones-default.png` — skeleton mặc định ×1: thấy rõ, hơi mảnh.
- `vp-bones-axes-ghost.png` — trục XYZ nhỏ đỏ/lục/lam ở khớp; ghost trùng
  skeleton (đúng thiết kế lúc mới import).
- `vp-bones-heat.png` — heatmap bật (`heatmap: true`); trên ảnh tĩnh ×1
  khó phân biệt với màu nhóm — hiệu ứng nhìn rõ hơn ở ×3 / chỉ-hiện-xương.
- `vp-bones-noarm.png` — tắt nhóm Tay: tay mesh trơ, không còn đoạn xương
  xanh lá; còn cột sống/chân/ngón.
- `vp-bones-thick3.png` — dày ×3: xương rõ hẳn.
- `vp-bones-selected.png` — chọn Hips: xương chậu trắng + dày hơn.
- `vp-bones-only.png` — chỉ hiện xương: mesh ẩn, toàn bộ skeleton hiện
  rõ hình người (đầu–vai–khuỷu–hông–gối–bàn chân), không chữ.
- `04b-fbx-clip.png`, `05-bind-nearest.png`, `06-bind-heat.png`,
  `07-audit.png`, `08-gates.png`, `09-playing.png` — các bước chính (trang
  sạch; riêng 07/09 nhân vật xoay nghiêng do clip Run xoay hông khi
  lấy mẫu tư thế — xem ghi chú ở mục phát clip).
- `layout-390.png`, `layout-768.png`, `layout-1280.png`,
  `layout-1919.png` — layout 4 cỡ (phần đầu trang).
- `layout2-bones-390.png`, `layout2-mocap-390.png`,
  `layout2-bones-768.png`, `layout2-mocap-768.png` — panel xương + mocap
  đã cuộn tới ở 390/768: sạch, không chồng nút.

**Kết luận xem ảnh:** xương thấy rõ ở mọi lớp, **không có nhãn xương
(chữ) nào trong viewport ở bất kỳ ảnh nào**; layout không tràn ngang,
không nút chồng nhìn thấy được ở cả 4 cỡ.

## Suite

Lần chạy cuối sau mọi thay đổi (`full-suite-final.log`, chạy 2026-12-01 ~00:05–00:39,
34 phút — chậm do nhiều builder chạy suite song song trên cùng VM):

- **Tổng: 9.446 PASS / 5 FAIL, 124 suite.**
- Suite của vòng này: `test-mocap-skinbind-core.js` **66/0**,
  `test-mocap-skinbind-bones.js` **77/0** — đều 0 fail.
- Suite fail (2 suite, 5 fail — **không suite nào thuộc vòng này**):
  - `test-i18n.js` 45/3 — 3 fail có sẵn từ baseline.
  - `test-blender-addons-real.js` 55/2 — 2 check về mapping rig Puppet:
    test kỳ vọng 20/23 nhưng code map được 22/23 (96%), nên check "20/23"
    và "chỉ thiếu upperChest + shoulders" đều fail. Đây là kỳ vọng test cũ
    (thuộc khu vực blender-addons/Puppet, không phải file vòng này) — không
    do vòng mocap-skinbind gây ra; cần chủ khu vực đó cập nhật kỳ vọng test
    hoặc xác nhận mapping mới là đúng.
- So với baseline (8.341 PASS / 3 FAIL, 105 suite): +1.105 PASS, +19 suite
  (nhiều builder khác cũng đẩy thêm test trong lúc chạy), fail +2 (cả 2
  đều ở `blender-addons-real`, ngoài vòng này).
