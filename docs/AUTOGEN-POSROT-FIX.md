# Sửa lỗi Auto Gen AI — vị trí + rotation (AUTOGEN-POSROT-FIX)

- Ngày: 2026-12-01. Repo: Demo-Game3D, branch `main`, remote head `237fba8c` (lúc làm).
- Trang: `tools/autorig-rig-generator.html` ("Auto Gen Rig AI Pro — Sinh Rig").
- Trạng thái: **đã sửa xong phần vị trí + rotation, đã kiểm chứng lại độc lập
  (10 suite 894/0, trình duyệt thật boss1 + nv2). Phần stretch CHỈ chẩn đoán,
  chưa áp dụng — chờ quyết định của parent (xem §5).**
- **Trung thực: toàn bộ vòng sửa này chạy hoàn toàn trong trình duyệt / Node
  local — không API key, không model cloud, không gọi API ngoài.** Mọi số
  dưới đây đều đo từ mesh/file thật trên máy, không phải từ model AI bên ngoài.

## 0. Kết quả kiểm chứng tổng (builder 4, 2026-12-01)

| Kiểm tra | Kết quả |
|---|---|
| 10 suite hạng mục (xem §7) | **894 PASS / 0 FAIL** |
| `test-i18n.js` | 45 PASS / 3 FAIL — đúng 3 lỗi cũ (`js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js`), key mới `AUTOGEN-POSROT` không làm tăng FAIL |
| Trình duyệt thật boss1 | Test Rig **84/100** (trước 86), mapping 23/23, poses **14/14** (trước 13/14), xuất GLB 3.106.520 B, 0 console error, 0 page error |
| Trình duyệt thật nv2 | Test Rig **71/100** (trước 67), mapping 23/23, poses 13/14, cổ vẫn FAIL như trước, dừng ở verify (không xuất GLB), 0 console error, 0 page error |
| Full suite | **CHƯA XONG TRỌN — tổng tạm thời: 1.776 PASS / 0 FAIL, 29/147 suite** (xem §6). Runner gốc chết 03:37 do runtime restart; chạy tiếp (resume, cùng cách đếm) cũng chết thêm 2 lần do restart + VM quá tải (load 30–92, 3–4 điều phối chạy full suite/probe nặng cùng lúc). Đã chạy đủ 10 suite hạng mục (894/0) + i18n. Script resume còn nguyên để chạy tiếp, không giết giữa chừng. |
| Thời gian chạy trình duyệt trên VM lần này | boss1 15 ph 05 s, nv2 8 ph 50 s — chậm gấp ~9 lần vòng trước (98,4 s) vì VM đang chạy cùng lúc probe nặng của 4 điều phối khác (load average 10–54); thời gian này là số đo trên VM quá tải, KHÔNG so trực tiếp được với 98,4 s vòng trước |

## 1. Lỗi vị trí (position) — nguyên nhân + cách sửa

### 1.1. Vai: landmark vai là "ball" (khớp cầu tay), không phải xương đòn

- **Nguyên nhân:** `placeJoints` cũ đặt `UpperArm` bằng cách nội suy từ
  landmark vai (t = 0,12) và dùng cùng landmark đó cho `Clavicle`. Thực tế
  landmark vai đo được là **đầu khớp cầu cánh tay** (shoulder ball), cách
  xương đòn thật ~105 mm (chibi) / ~142 mm (boss) — nên mọi khớp tay trên
  đều lệch theo.
- **Cách sửa** (`js/autorig-place.js`): `UpperArm` = landmark vai trực tiếp
  (nguồn `measured`, chi tiết `direct`); `Clavicle` = tỉ lệ chiều cao đã
  hiệu chuẩn, không bao giờ "ăn" landmark ball; bỏ nội suy t = 0,12;
  `WingRoot` / vai thứ hai neo vào `UpperArm_`.
- **Đo kiểm ball thật** (không so với clavicle GT): nv2 52/58 mm, X-Bot ~18 mm.

### 1.2. Đo landmark sai: median quán tính, cổ, hông, cổ tay ép sát

- **Nguyên nhân:** `traceChain` dùng median thường (kéo lệch bởi chuỗi dài);
  cổ lấy z theo vai cũ; hông lấy từ cửa sổ hẹp; cổ tay ép sát thân bị kéo
  vào thân; cổ thú 4 chân hoán đổi trục x/z.
- **Cách sửa** (`js/autorig-measure.js`): geometric median cho `traceChain`;
  chế độ `torsoHalf` (mode + p90); kiểm tra vòm vai (shoulder ball dome test)
  + hệ số g; cổ z = shoulderZ; trimmed median cho chiều rộng cổ; cửa sổ hông
  + hông lấy từ đỉnh chuỗi; cổ quadruped hoán đổi trục x/z + yLow từ đỉnh
  trên; lateral guard cho cổ tay ép sát.

### 1.3. Hiệu chuẩn v1.1.0 + khối `excluded`: khuỷu/cổ tay dạng chuẩn CHƯA ĐO ĐƯỢC

- **Cách sửa** (`js/autorig-calibration.js`, v1.1.0): chỉ thêm khối `excluded`
  — ghi lại các hàng standard T-pose foreArm/hand là **"chưa đo được"**,
  KHÔNG phải hiệu chỉnh. `calibrationErrorMm('standard','foreArmL') === null`.
- **Vì sao chưa đo được:** đã kiểm 15 file, **không có file Mixamo rigged tay
  xuôi cao 1,8 m** để đo thật. Các số bẫy T-pose (foreArm 313,7 mm, hand
  640,2 mm) chỉ là artefact của tư thế T-pose, KHÔNG phải hiệu chỉnh —
  không bịa số.
- Tỉ lệ chiều cao (baseline) KHÔNG đổi: 63,6/102; 84,8/162,6; 142,6/291,3;
  223,7/335,2 (mean/max mm). Cross-check nv2→nv3 không đổi: 63,6 → 4,8 mm.
- i18n (`js/i18n.js`): chỉ thêm 5 key `AUTOGEN-POSROT` (vi + en).

### 1.4. Bảng số trước/sau — lỗi đặt khớp (placed, mean/max mm)

| Form | Trước | Sau | Khớp tệ nhất sau |
|---|---|---|---|
| chibi nv2 | 101,4 / 225,2 | **29,2 / 117,3** | head 117,3 |
| nv3 (cross-check) | tỉ lệ 63,6/102 | **52,9 / 198,0** | foreArmL 198,0 |
| standard (X-Bot) | tỉ lệ 84,8/162,6 | **48,3 / 197,4** | hips 197,4 |
| boss-biped | 97,1 / 309,0 | **54,3 / 255,5** | foreArmL 255,5 |
| quadruped (soidown) | 165,5 / 420,0 | **146,2 / 312,8** | elbowFR 312,8 |

Ghi chú: mean standard 48,3 loại 4 hàng khuỷu/cổ tay T-pose "chưa đo được"
khỏi phép tính (vẫn liệt kê trong `rows`). Đo landmark thuần trên chibi vẫn
thua tỉ lệ chiều cao ở mean (86,6 so với 63,6 mm) — chỉ đo + fallback hiệu
chuẩn mới thắng (29,2).

### 1.5. Bảng số trước/sau — lỗi landmark (mean/max mm)

| Form | Trước | Sau |
|---|---|---|
| chibi nv2 | 145,7 / 225,2 | **86,6 / 117,3** |
| nv3 (cross-check) | 104,2 / 163,5 | 100,5 / 198,0 |
| standard (X-Bot) | 168,0 / 591,9 | **68,9 / 197,4** |
| boss-biped | 184,1 / 309,0 | **137,3 / 255,5** |
| quadruped | 214,9 / 420,0 | **164,4 / 312,8** |

### 1.6. Từng khớp đáng chú ý (mm, trước → sau)

| Khớp | nv2 | nv3 | X-Bot | boss1 | soidown |
|---|---|---|---|---|---|
| cổ (neck) | 107 → **37,2** | → 76,5 | 14,9 → 23,9 | 202,4 → **97,8** | 420 → **58,3** |
| Thigh_L | 225,2 → **0,0** (fallback hiệu chuẩn) | → 31,2 | 523,9 → 130,3 | 0,0 | 272,7 → 262,8 |
| wristR | → fallback | 48,6 → 66,4 | 58,3 → 63,6 | 309 → **87,0** | 176,5 → 21,0 (paw) |
| elbowL | 128,5 → 31,5 | 76,6 → 198,0 | 21,3 → 24,2 | 219,5 → 255,5 | 268,3 → 312,2 |
| elbowR | → 111,3 | 85,1 → 29,2 | 21,2 → 24,1 | 244,3 → 28,4 | 298,6 → 312,8 |
| wristL | 180,8 → 101,7 | 44,4 → 107,6 | 58,4 → 63,7 | 276 → fallback | 175,2 → 23,1 (paw) |
| head | 117,3 → 117,3 | 147,8 → 147,8 | 90,3 → 90,3 | 63,8 → 63,8 | 133,2 → 133,2 |
| pelvisCenter | — | — | 591,9 → 197,4 | — | 230,1 → 223,9 |

Hàng shoulderL/R trong bảng landmark so với clavicle GT, KHÔNG phải ball
(xem §1.1 — số ~100/200 mm ở đó là đúng định nghĩa mới).

## 2. Lỗi rotation — nguyên nhân + cách sửa

### 2.1. `kind` của clip sinh ra bị mất → khuỷu không gập

- **Nguyên nhân (gốc):** `generateLocomotionClip` trong
  `js/autogen-locomotion.js` tạo clip mà không gắn `kind` (walk/run).
  `adaptClipToRig` đọc `kind` để quyết định gắn track gập khuỷu — `kind`
  `undefined` thì bỏ qua, khuỷu giữ 0° cả clip Walk. Đây là lỗi thật duy
  nhất trong nhóm "gối/khuỷu bị bỏ qua": **gối đã đúng từ trước** nhờ
  fallback `effectiveClipKind` trong `js/clip-tracks.js` (calf 20,5° trước
  và sau — ghi chú "gối bị bỏ qua" trong đề bài ban đầu là lỗi thời).
- **Cách sửa:** 1 dòng gốc `kind: P.kind` trong `js/autogen-locomotion.js`
  (+ chú thích trong `js/clip-tracks.js`, không đổi logic).

| Đo | Trước | Sau |
|---|---|---|
| `generateLocomotionClip(...).kind` | `undefined` | `'walk'` / `'run'` |
| foreArm peak, `adaptClipToRig` một mình (probe, rig sinh) | 0° | **14,35°** |
| foreArm peak, full pipeline (test, fixture STD) | 0° | **19,9°** |
| calf peak (probe, rig sinh) | 20,5° | 20,5° (đã đúng từ trước) |
| Cổ tay Walk, rig Standard64 | 0,379 m | **0,441 m** |

### 2.2. `measureArmSwing` đo sai trục vung tay

- **Nguyên nhân:** FK lấy root ở khớp vai thay vì khớp tay trên, và góc
  khuỷu đo TUYỆT ĐỐI (kể cả góc nghỉ 22,9° rig sinh / ~44° rig Mixamo)
  nên báo sai `elbow-backward` giả.
- **Cách sửa** (`js/autorig-armaxis.js`): FK root = khớp tay trên; khuỷu đo
  flexion do clip gây ra (0° ở tư thế nghỉ); FK khớp mô hình viewer
  (`parentWorld · euler(restEulerLocal + delta)`). Thêm
  `HINGE_AXIS_MIN_DOT = 0,9995` + `hingeAxisCheck()`.

| Đo | Trước | Sau |
|---|---|---|
| Rig 64 mới sinh: vung trước / ngang, Walk | — | 0,397 m / 0 m, forwardFrac 0,81, khuỷu 14,2°, pha ngược chân, hết `elbow-backward` giả |
| nv2 Walk: trước / ngang | — | 0,143 m / 0,034 m |
| Kiểm chứng chéo three.js r160 (nv2) | — | THREE 0,1432/0,0343 m vs FK thuần 0,1425/0,0343 m — khớp ~1 mm |

### 2.3. Trục bản lề (|dot| với trục chuẩn, ngưỡng 0,9995)

| Khớp | Rig sinh 64 | nv2 | nv3 | boss1 |
|---|---|---|---|---|
| Khuỷu L | 0,9898 (trôi 36 mm ở 90°) | 0,9712 (35,5) | 0,9889 (21,4) | **0,7712 (118,3)** |
| Gối L | **1,0000 ✓** | 0,9928 | 0,9928 | **0,9998 ✓** |
| Cổ chân L | **1,0000 ✓** | 0,9974 | 0,9974 | **1,0000 ✓** |

Ngưỡng 0,9995 là **mục tiêu build rig** (fixArmRoll), không phải cổng phát
— không khớp thật nào ngoài gối/cổ chân đạt được, và KHÔNG được nới.
Trôi thật trong Walk chỉ ~5–9 mm vì góc gập nhỏ (~14°).

### 2.4. Hướng tấn công: nắm đấm đi về trước (+z)

| Clip | Rig sinh 64 | nv2 | nv3 | boss1 |
|---|---|---|---|---|
| Attack | +0,437 m | +0,137 m | +0,119 m | +0,194 m |
| Thrust | +0,384 m | +0,122 m | +0,106 m | +0,175 m |
| Slash | +0,459 m (quét ngang theo thiết kế) | +0,139 m | +0,121 m | +0,203 m |

Không có cú đấm ngược nào.

### 2.5. Track rotation sau retarget (boss1 Walk) — giữ được bao nhiêu

66 channel = 22 khớp × (rotation + translation + scale) → convert thành
**22 track trên 7 key**. Giữ được: Hips 6°, Spine 3° + Chest 2° (gộp),
Head 0°, UpperArm L/R 28°, UpperLeg L/R 44° (2/2 tay trên, 2/2 đùi).
**Rớt theo thiết kế 7-key** (`PLAYBACK_ROLES`, `js/mocap-import.js`):
khuỷu 2,9°/2,3°, gối 20,8°/20,9°, bàn chân 20,2° — đã liệt kê rõ, không
mất lặng. Hệ quả: Walk retarget vung đùi nhưng không gập gối — một phần
của triệu chứng "Walk không thấy sải chân" trên live. File này thuộc phạm
vi điều phối boss1-Walk fix, không sửa ở đây. Thêm chẩn đoán AI trong
`js/autogen-ai-fix.js`: 4 nguyên nhân rotation mới (`loco-kind-missing`,
`arm-axis`, `hinge-roll`, `retarget-track-loss`).

## 3. Kiểm trình duyệt thật (builder 4, 2026-12-01)

Chạy headless Chromium trên VM qua server local (chỉ để kiểm, không phải
hướng dẫn user mở localhost). File nạp: `boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb`
(38.764 verts, 22 GT bones) và `nhanvat23/nhanvat2_Rigged.glb`.

### 3.1. boss1 — XONG, xuất GLB

| Mục | Trước sửa (vòng Auto Gen Rig AI Pro) | Sau sửa (lần này) |
|---|---|---|
| Test Rig | 86/100 | **84/100** |
| Mapping | 23/23 | **23/23** |
| Cổ / đầu | Đạt | **Đạt** |
| Tư thế (poses) | 13/14 | **14/14** |
| GLB xuất | 3.106.608 B | **3.106.520 B** (67 nodes, 1 skinned, 64 bones, 0 clip — rig-only, đúng thiết kế) |
| Tổng thời gian | 98,4 s | **15 ph 05 s** (VM quá tải, xem §0 — không so trực tiếp được) |
| Console error / pageerror | 0 / 0 | **0 / 0** |

Từng bước (lần này): import 7,7 s · measure 73,0 s · calibrate 45,5 s ·
build 87,6 s · verify 388,5 s · export 303,3 s. Thanh tiến độ hiện đủ
% + tên bước + thời gian đã chạy + ETA + nút Hủy thật trong suốt quá trình.
3 vòng sửa: score ổn định 84 cả 3 vòng; snap-to-landmark 6 lần; chưa sửa
được UpperArmTwist_L (`remeasure-returned-null`).

Bảng sai số từng khớp trên trang (so với vị trí chuẩn hiệu chuẩn, form
boss-biped, H=1 m, n=21): **mean 54,3 mm / max 255,5 mm** — khớp đúng số
đo probe của builder 1 (§1.4). Từng khớp: Pelvis 0,0 · Spine01 173,6 ·
Chest 141,5 · Neck01 97,8 · Head 63,8 · Clavicle_L/R 0,0 · UpperArm_L 112,0 ·
UpperArm_R 180,9 · ForeArm_L 255,5 · ForeArm_R 28,4 · Hand_L 0,0 ·
Hand_R 87,0 · Thigh/Calf/Foot/Toe 0,0. Hiệu chỉnh hiệu chuẩn đã áp: **13**
(trước là 10): Root, Pelvis, Clavicle_L/R, Hand_L, Thigh_L/R, Calf_L/R,
Foot_L/R, Toe_L/R. Bảng hiệu chuẩn hiển thị đúng form "Quai 2 chan (boss1)",
ratio error mean 142,6 / max 291,3 mm.

### 3.2. nv2 — DỪNG ở verify (như trước), không xuất GLB

| Mục | Trước sửa | Sau sửa (lần này) |
|---|---|---|
| Test Rig | 67/100 | **71/100** (+4) |
| Mapping | 23/23 | **23/23** |
| Cổ / đầu | FAIL ("Skeleton not usable: Neck…") | **FAIL, cùng thông báo** |
| Tư thế (poses) | 13/14 | **13/14** |
| GLB xuất | không có | **không có** |
| Tổng thời gian | — | **8 ph 50 s** (VM quá tải) |
| Console error / pageerror | 0 / 0 | **0 / 0** |

Từng bước: import 7,1 s · measure 62,7 s · calibrate 38,8 s · build 90,4 s ·
verify 310,4 s. 3 vòng sửa: score ổn định 71 cả 3 vòng; snap-to-landmark
2 lần (Hand_R); chưa sửa được UpperArmTwist_L, ForeArmTwist_R, Thumb02_L/R,
Calcaneus_L… (`remeasure-returned-null`).

Bảng sai số từng khớp trên trang (form chibi, H=1 m, n=21): **mean 33,3 mm /
max 117,3 mm**. Max khớp đúng số probe builder 1 (117,3, head); mean cao
hơn số probe 29,2 vì bảng trên trang tính SAU 3 vòng sửa (Hand_R 84,4 sau
snap-to-landmark; probe tính handR là fallback 0,0). Từng khớp: Pelvis 0,0 ·
Spine01 44,6 · Spine02 60,2 · Neck01 37,2 · Head 117,3 · Clavicle_L/R 0,0 ·
UpperArm_L 52,1 · UpperArm_R 58,1 · ForeArm_L 31,5 · ForeArm_R 111,3 ·
Hand_L 101,7 · Hand_R 84,4 · Thigh/Calf/Foot/Toe 0,0. Hiệu chỉnh đã áp: 13.
Bảng hiệu chuẩn hiển thị đúng form "Chibi 1,0 m", ratio error mean 63,6 /
max 102,0 mm.

### 3.3. Layout + ảnh đã tự xem

- 390px: **không tràn ngang** (`scrollWidth` = 390, đúng bằng viewport) ở
  cả 2 lần chạy; nút không chồng; thanh tiến độ 100% "Xong trong 15 ph 05 s"
  hiển thị đúng. Đã tự xem ảnh `run2-boss1-390.png` — bố cục sạch. (Dải tab
  "Hoạt ảnh / Auto Rig Pro Gen AI / Auto Gen Ri…" bị cắt ở mép phải nhưng đó
  là thanh tab cuộn ngang, không phải tràn trang.)
- 1280px: ảnh chụp toàn trang sau khi chạy **thất bại 2 lần do timeout
  (60 s)** — renderer quá tải sau bước verify/export nặng, không phải lỗi
  trang (0 console/page error). Ảnh 1280px lấy bằng lần chạy nhẹ riêng
  (chỉ nạp file, không chạy pipeline): `layout-boss1-1280.png` — đã tự xem,
  không tràn ngang (`scrollWidth` = 1280), không nút chồng, 3 cột bố cục
  đúng. Lưu ý trung thực: ở lần chạy nhẹ này bảng hiệu chuẩn / landmark /
  xương chỉ hiện tiêu đề + ghi chú (các hàng chỉ xuất hiện khi chạy
  pipeline, bước 2+); các hàng đã điền đầy đủ được kiểm bằng JSON của 2
  lần chạy thật (`run2-boss1.json`: 21 hàng hiệu chuẩn; `run-boss1.json`).
  Viewport vẫn hiện trạng thái trống "Chưa tải mô hình" 20 s sau khi nạp
  file (dưới tải nặng) dù chip tên file trên cùng đã hiện — chỉ là độ trễ
  hiển thị lúc nạp, không phải lỗi: ở 2 lần chạy thật viewport canvas có
  mặt và model hiện bình thường.
- **Giới hạn đo trình duyệt lần này:** VM quá tải (load average 10–54 do
  4 điều phối khác chạy probe nặng cùng lúc) nên mọi thời gian từng bước đều
  phồng to; chỉ Test Rig/mapping/poses/GLB/sai số khớp là số so sánh được,
  thời gian thì không.

## 4. Giới hạn còn lại (sau vòng sửa này)

- **Vị trí:**
  - Chuỗi tay ép sát thân vẫn trôi: nv2 wristL 101,7 · nv3 foreArmL 198,0 ·
    boss elbowL 255,5. Lateral guard chỉ chuyển trường hợp tệ nhất sang
    fallback, không sửa được bản thân phép trace.
  - Vai phải boss1 thấp 140 mm (dome test trượt cả 0,10H bên phải).
  - Chân thú 4 chân chưa sửa: elbowFL/FR ~312, shoulderFL/FR ~300,
    hipHL/HR ~260 mm (chỉ cổ + paw đã sửa).
  - Đầu nv2/nv3 117–148 mm do mũ giáp làm lệch headCenter; hông X-Bot 197,4 mm.
  - Khuỷu/cổ tay dạng chuẩn CHƯA ĐO ĐƯỢC (xem §1.3).
- **Rotation:**
  - boss1 vung nửa ngang (Walk trước 0,198 / ngang 0,202 m): `detectArmAxes`
    trong `js/ba-real.js` đo bằng probe 15° bậc nhất, không thấy được
    coupling Euler-XYZ ở góc hữu hạn khi rest Euler lớn (UpperArm.L −51°,
    −57°). Ngoài phạm vi file được phép sửa — chỉ chẩn đoán.
  - Retarget Walk rớt gối 20,8°/20,9° + bàn chân 20,2° + khuỷu 2,9°/2,3°
    (thiết kế 7-key, `js/mocap-import.js`) — xem §2.5.
  - Khuỷu boss1 |dot| 0,7712 (trôi 118,3 mm ở 90°) — cần `fixArmRoll` trên
    rig boss1 hoặc đo trục ở góc đỉnh thật của clip (±20°).
- **Trình duyệt:** nv2 vẫn dừng ở verify vì lỗi cổ ("Neck has no surrounding
  geometry. Skin weights were not generated.") — lỗi cấu trúc của file nv2,
  không thuộc vòng sửa này.

## 5. Stretch — CHỈ CHẨN ĐOÁN, CHƯA ÁP DỤNG (chờ quyết định parent)

Builder 3 đã chẩn đoán xong, coordinator đã kiểm chứng lại bằng đo thật.
**Không có dòng code nào của phần này được áp dụng vào repo** (module nháp
`autorig-stretch.js` đã xóa khỏi `js/`; bản nháp còn trong
`~/workspace/autogen-posrot-fix-test/stretch/` để tham khảo).

- **Hiện tượng:** Test Rig boss1 tụt 88 → 65 do giãn thật ở chân khi giơ
  90°: Leg L raise 90° p95 1,18 / max 22,98; Leg R 1,34 / 22,23; Knee L
  1,11 / 20,38 (tái hiện độc lập: 66/100, poses 11/14).
- **Nguyên nhân gốc đã xác định:**
  - `poseJointsFromRoles` (`js/testrig-measure.js:177`) chỉ đưa xương được
    nêu tên vào `poseJoints`; `edgeStretch` coi xương không có trong map là
    đứng yên — giơ đùi 90° mà cẳng/bàn/ngón đứng yên, tức trật khớp gối.
  - **Nhưng bản vá FK phân cấp đề xuất ĐO TỆ HƠN nên KHÔNG áp dụng:**
    legL max 21,39 → 30,80; Extreme pose max 15,26 → 28,78; điểm stretch
    8,3 → 5,8. Điểm giãn nhất không nằm ở ranh giới gối mà ở **nếp gấp
    háng/mông** — đỉnh weighted chân nằm sát đỉnh weighted Hips đứng yên
    (đỉnh mặt sau thân weighted nhầm sang đùi + giới hạn của metric
    neighbor-ratio ở tư thế cực đoan 90° trên nhân vật lùn).
  - **Symmetry 0/10 là lỗi đo, không phải lỗi file:** `SYMMETRY_PAIRS` thiếu
    tên kiểu Blender (`UpperLeg.L`…); đo lại với cặp mở rộng diff = 0,0000
    — file đối xứng hoàn toàn. Sửa symmetry cho +10 điểm (Test Rig 65 → ~76
    chỉ nhờ sửa này).
  - **Null → điểm tối đa / 0 điểm đều sai:** `testrig.js:44,52,57` —
    symmetry null → 0 điểm, stretch null → trọn điểm. "Không đo được" lúc
    thì 0, lúc thì trọn điểm.
- **Quyết định CHỜ parent (chưa có trả lời):**
  1. Có mở phạm vi sửa `js/testrig-measure.js` (FK phân cấp + cặp đối xứng
     Blender) và `js/testrig.js` (symmetry null → "không đo được" thay vì
     0/10) không? Hai file này ngoài phạm vi hạng mục đã giao.
  2. Hướng xử lý stretch max: (a) sửa weight ở file boss1 (re-weight các
     đỉnh mặt sau/nếp gấp); (b) xem lại metric/ngưỡng max (max ≤ 20 cho tư
     thế 90° gần như không đạt được trên nhân vật lùn); (c) chấp nhận
     max > 20 ở tư thế cực đoan, dựa vào p95 (đang đậu).

## 6. File đã sửa, test mới, bằng chứng

**File sửa (builder 1 — vị trí):** `js/autorig-measure.js`,
`js/autorig-place.js`, `js/autorig-calibration.js` (v1.1.0 + khối `excluded`),
`js/i18n.js` (chỉ thêm key `AUTOGEN-POSROT`).

**File sửa (builder 2 — rotation):** `js/autogen-locomotion.js` (gốc
`kind: P.kind`), `js/autorig-armaxis.js` (FK `measureArmSwing` +
`HINGE_AXIS_MIN_DOT = 0,9995` + `hingeAxisCheck()`), `js/clip-tracks.js`
(chỉ chú thích), `js/autogen-ai-fix.js` (4 nguyên nhân rotation mới),
`js/i18n.js` (chỉ thêm key).

**Builder 3 (stretch):** không sửa file repo nào.

**Test (chạy lại bởi builder 4, 2026-12-01 — 894/0):**

| Suite | Kết quả |
|---|---|
| test-autogen-posrot-position | 25 / 0 |
| test-autogen-posrot-rotation | 60 / 0 |
| test-autorig-calibration | 102 / 0 |
| test-autorig-measure | 179 / 0 |
| test-autorig-place | 61 / 0 |
| test-autorig-rig-generator | 106 / 0 |
| test-clip-arms-standard64 | 51 / 0 |
| test-autorig-armaxis | 65 / 0 |
| test-autorig-verify | 38 / 0 |
| test-autogen-suite | 107 / 0 |
| **Tổng 10 suite** | **894 / 0** |
| test-i18n (kiểm riêng) | 45 / 3 — đúng 3 lỗi cũ, không tăng |

Lưu ý: `test-autogen-suite` chạy ~8 phút (đo Test Rig async/sync trên file
GLB thật, CPU-bound) — không phải treo. Test chạy viết lại các file
`test/*.json` side file — hành vi harness bình thường, không phải file giao.

**Full suite — tổng tạm thời (chưa xong trọn, 2026-12-01 ~04:35):**

| Phần | Suite | PASS | FAIL |
|---|---|---|---|
| Phần 1 (`run-full-suite.sh`, 03:29–03:37, chết do runtime restart) | 15 | 677 | 0 |
| Phần 2 (resume `verify/run-rest.sh`, 04:07–04:34, chết 2 lần do restart) | 14 | 1.099 | 0 |
| **Cộng tạm thời** | **29 / 147** | **1.776** | **0** |

Chưa chạy tới `test-i18n.js` trong full suite (chạy riêng: 45/3 — đúng 3 lỗi
cũ, xem §0). Chưa có FAIL nào ngoài 3 i18n cũ trong 29 suite đã chạy.
`test-accurig-speed.js` ghi 0/0 ở phần 1 (runner không bắt được dòng tổng
kết — file này chạy >100 s chỉ riêng phần benchmark, chưa tới dòng tổng kết
khi bị cắt; chạy riêng vẫn thấy toàn PASS giữa chừng, chưa có dòng tổng kết
cuối vì tiến trình cũng chết theo restart — cần chạy lại riêng để lấy số).

Chạy tiếp: `~/workspace/autogen-posrot-fix-test/verify/run-rest.sh`
(tự bỏ qua suite đã ghi trong `full-suite-part2.log`, chạy
`test-autogen.js` chậm cuối cùng; log: `full-suite-part2.log`).

**Bằng chứng:**
- Vị trí: `~/workspace/autogen-posrot-fix-test/pos/` (`NOTES.md` + 3 JSON +
  scripts) và `pos/coordinator-verification.md`.
- Rotation: `~/workspace/autogen-posrot-fix-test/rot/` (`NOTES.md` + 6 JSON)
  và `rot/coordinator-verification.md`.
- Stretch: `~/workspace/autogen-posrot-fix-test/stretch/`
  (`coordinator-verification.md`, `diagnosis.md`, `repro-boss1.json`).
- Kiểm chứng tổng + trình duyệt: `~/workspace/autogen-posrot-fix-test/verify/`
  (`ten-suites.log`, `run2-boss1.json`, `run2-nv2.json`, `downloads/`,
  `shots/`).

**Không đụng:** `docs/AUTORIG-RIG-GENERATOR.md`,
`tools/autorig-rig-generator.html`, `js/autorig-rig-generator.js`, và file
của 4 điều phối còn lại (mocap-skinbind, fbx-mocap, boss1-Walk fix,
export-optimizer). Không đẩy GitHub.
