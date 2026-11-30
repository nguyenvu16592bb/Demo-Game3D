# Catmull-Rom + Bake + Secondary Motion — Animation Spline

Trang: `tools/animation-spline.html` (app: `js/animspline-app.js`).
Ngày kiểm chứng trình duyệt thật: 2026-12-01. Không đẩy GitHub.

## 1. Mục đích

Nối các tư thế (pose) thành chuyển động mượt bằng đường cong Catmull-Rom
+ nội suy xoay SQUAD, bake thành clip dense (procClip), thêm secondary
motion kiểu lò xo (follow-through) cho đầu / tay / chân, so sánh
trước–sau, rồi xuất GLB (kèm clip) hoặc BVH. Mọi thứ chạy cục bộ trong
trình duyệt. Clip procedural trong bản clone là tự sinh, không phải file
FBX gốc.

Chuỗi demo mặc định (5 pose, 2,40 s): idle → wave → attack → bow → idle
tại 0 / 0,6 / 1,2 / 1,8 / 2,4 s. Wave lấy ở **đỉnh** (`at=1.0`,
armR z = 120°) — xem mục 4 về việc revert workaround cũ.

## 2. Ba module + API

| Module | Vai trò | API chính |
|---|---|---|
| `js/catmullrom.js` | Catmull-Rom (centripetal mặc định / uniform) + slerp/SQUAD | `buildPoseCurve(poses)`, `samplePoseCurve(curve, t)`, `poseCurveMaxDeviation(curve)` |
| `js/clip-bake.js` | Bake đường cong thành procClip `kind:'spline-baked'` | `bakePoseCurve(curve, {fps, name, id})`, `bakeDeviation(clip, curve)` |
| `js/secondary-motion.js` | Lò xo–giảm chấn + khóa chân | `applySecondaryMotion(clip, {parts})` → `{clip, report}`, `measureFootSlide`, `settleCheck` |

Quy ước chung (giữ nguyên mọi consumer của procClip): track xoay đủ
3 trục/bone, unit `deg`; hips là track `bone:'hips'`, unit `m`
(trục y luôn có, x/z chỉ khi biên độ > 1e-9 m); `frames =
round(duration × fps)`, mỗi track có `frames + 1` key. Clip bake chạy
được qua `combineAxisTracksToQuats` và `Viewer.play` không đổi code.

### Vì sao chọn SQUAD

- **C1 liên tục**: không gãy góc cua tại pose như chuỗi slerp từng đoạn.
- **Đi qua đúng control quat** tại t = 0 và t = 1 (lệch < 1e-6°).
- **Không lật khớp như nội suy Euler**, và luôn đi đường ngắn nhất
  (q vs −q đứng yên — cùng một phép quay).

### Khóa chân — chỉ dùng chiều cao (nói thật, khác brief)

Brief gốc muốn stance = chân thấp nhất trong 5% biên độ dọc **VÀ** vận tốc
ngang thấp. Đo trên clip walk procedural cho thấy điều này bị đảo ngược:
|vận tốc ngang| tại giữa stance (chân thẳng đứng, thấp nhất) =
**2,26 m/s (cực đại)**, tại cực swing = **0,11 m/s (cực tiểu)** — ngưỡng
|v| thấp sẽ khóa cực swing và bỏ stance. Hệ quả đo được: dùng hệ số |v|
thì slide **188 → 201 mm (tệ hơn)**; dùng hệ số gia tốc cũng hỏng (|a|
đạt 92% đỉnh chỉ sau 2 mẫu rời giữa stance).

Cách làm trong code: chỉ dùng chiều cao, dải khóa đầy đủ rộng tới
**60% thấp nhất** (ramp về 0 ở 75%), vì offset tự nó kéo chân xuống theo
chiều dọc: offset 13° gần thẳng đứng hạ chân ~0,05 m ≈ nửa biên độ dọc
(0,105 m). Đo được: dải 10% → slide 188 → 201 mm; dải 25% → 188 →
196 mm; dải 60% → **188,75 → 188,75 mm chính xác**. Cái giá nói rõ
trong code và UI: secondary motion của chân chỉ tác dụng khi bàn chân
đang cao (giữa swing). Nếu bản sau thêm chuyển động tiến của hips (khung
thế giới), hệ số vận tốc trở nên đúng và nên cộng lại.

## 3. Số đo module (Node — `~/workspace/catmullrom-test/math-results.md`)

Tổng: **99 PASS / 0 FAIL** (`test-catrom` 36/0, `test-clip-bake` 26/0,
`test-secondary-motion` 37/0).

- Lệch tại đúng pose (4 pose, xoay tới 60°, hips tới 0,03 m):
  `maxRotDeg = 1,42e-14` (≈ 0), `maxPosMm = 0`.
- Cua gắt (chân giữa ngắn 0,1 m): overshoot uniform **0,0741 m**,
  centripetal **0,0113 m** (< 0,02 m).
- Bake, đường cong 5 pose, duration 2 s, 200 mẫu đều:

  | fps | frames | maxRotDeg | maxPosMm |
  |---|---|---|---|
  | 24 | 48 | 0,2801° | 0,1764 mm |
  | 30 | 60 | 0,1914° | 0,1199 mm |
  | 60 | 120 | 0,0461° | 0,0291 mm |

- Secondary, clip run procedural (1,2 s, 24 fps), mặc định head/hand/foot:

  | part | lagMs | overshootPct | maxSecondaryDeg |
  |---|---|---|---|
  | head | 372 ms | −35,3 % | 5,17° |
  | handL / handR | 414 ms | −9,1 % | 34,48° |
  | footL / footR | 538 ms | −65,0 % | 15,73° |

  `overshootPct` âm = đỉnh offset chưa vượt đỉnh driver (đúng công thức
  spec). `settleTimeS = 0,455 s`. Foot slide (khóa chân bật):
  walk **188,75 → 188,75 mm**, run **302,47 → 302,47 mm**,
  spline-baked walk **228,83 → 228,83 mm** — bằng nhau chính xác.

## 4. Lỗi lật 179° của SQUAD — đã sửa (2026-12-01)

### Nguyên nhân thật (khác nghi ngờ ban đầu)

Nghi ngờ ban đầu: double-cover — tangent tính qua `log(q_i⁻¹·q_{i±1})`
mà không căn dấu neighbour nên log đi đường dài. **Đo thực tế: không
phải nguyên nhân ở ca này.** Dot thô giữa các control quat kề nhau đều
dương (idle·wave 0,477, wave·attack 0,410, attack·bow 0,819) nên căn dấu
là no-op — tangent tính lại với neighbour đã căn dấu giống hệt bản cũ.

**Nguyên nhân thật: cú lật dấu trong slerp CUỐI của SQUAD.**
`squadQuat` cũ gọi `slerpQuat(inner, outer, 2t(1-t))`, mà `slerpQuat`
lật `qb → −qb` khi `dot < 0`. Tangent ở đây cách control quat tới ~60°
(s1 vs wave) và ~42° (s2 vs attack) vì góc liên-pose lớn (123°/131,6°),
nên `dot(inner, outer)` đi qua 0 giữa đoạn: **+0,032 ở u=0,45 →
−0,082 ở u=0,50**. Cú lật đổi blend sang cung bù, mà midpoint của hai
cung bù cách nhau ~180° → output nhảy 179,12° trong một bước.

### Cách sửa (chỉ `js/catmullrom.js`, giữ nguyên API)

- `_alignQuat(ref, q)`: chọn dấu của `q` sao cho `dot(ref, q) >= 0`.
- `_slerpQuatRaw(qa, qb, t)`: slerp KHÔNG lật dấu — chỉ dùng khi
  endpoint đã căn dấu trước.
- `squadQuat` mới: (1) căn chuỗi `q0..q3` về một hemisphere trước khi
  tính tangent; (2) căn mỗi tangent về control quat của nó; (3) cả hai
  slerp nội bộ dùng `_slerpQuatRaw`, nên mỗi cung cố định cả đoạn.

### Số đo trước → sau

| Đo | Trước sửa | Sau sửa |
|---|---|---|
| SQUAD wave→attack, max step / 20 mẫu | **179,12°** @ u=0,50 | **8,99°** @ u=0,55 |
| SQUAD wave→attack, max step / 200 mẫu | 178,99° @ u=0,465 | **0,90°** @ u=0,54 |
| Bake chuỗi demo, wave ở ĐỈNH (at=1,0): bakeDeviation | **136,01°** | **0,20°** / 0,01 mm |
| Bake chuỗi demo, max frame step armR | 178,92° @ t=0,90 | **9,99°** @ t=0,93 |
| Quét 500 chuỗi pose góc lớn ngẫu nhiên (worst / 20 mẫu) | 180,00° | 13,53° |
| Đường cong qua đúng pose | ~0 | **1,42e-14°** / 0 mm |
| Bất biến phủ định control quat (−q ≡ q) | (tangent lật) | lệch tối đa **2,41e-6°** |

### Revert workaround ở trang (Bước 0 của đợt kiểm này)

Chuỗi demo từng lấy wave ở giữa đà (`at=0.5`, armR z≈60°) để tránh lỗi
trên. Lỗi đã sửa xong nên đã revert về wave ở **ĐỈNH** (`at=1.0`,
armR z=120°) trong `js/animspline-app.js` (chỉ đổi `at` của pose wave
+ cập nhật comment, không sửa gì khác trong file). Trình duyệt thật sau
revert: pose wave đo được armR z = **120°** đúng đỉnh, bake 30 fps
**0,202° / 0,01 mm** (trước revert, at=0,5: 0,115°).

## 5. Số đo trình duyệt thật (2026-12-01)

Headless Chromium + server local, three CDN chặn sang bản local
(probe `~/workspace/catmullrom-test/probes/probe-catrom-full.mjs`,
`probe-catrom-math.mjs`, `probe-viewport.mjs`,
`probe-reimport-clip.mjs`).

3 file, chuỗi demo 5 pose sau revert, 4 cỡ 390/768/1280/1919:

| File | Nhập | Xương / map được |
|---|---|---|
| `nhanvat23/nhanvat2_Rigged.glb` | OK | 21 xương / 23 map được |
| `nhanvat23/nhanvat3_Rigged.glb` | OK | 21 xương / 23 map được |
| `nhanvat2_1_mixamo_202228-28230600.fbx` (1,8 m) | OK — **FBX end-to-end lần đầu** | 41 xương / 24 map được |

FBX trước đây chưa từng thử end-to-end trên trang này; lần này nhập,
bake, secondary, phát, xuất GLB/BVH đều chạy. (Lưu ý: một task khác
đang báo FBX không nhập được trên trang **blender-addons live** — đó là
trang khác, chưa xác nhận nguyên nhân; trang spline này nhập FBX được.)

### Đường cong qua đúng pose + bake khớp đường cong

Số đo trong trang (giống hệt cả 3 file — chuỗi demo không phụ thuộc model):

- Lệch đường cong tại pose gốc: **0,000° / 0,00 mm** (UI);
  đo lại bằng module trong trang: **1,42e-14° / 0 mm**.
- Bake (chuỗi demo 2,40 s, 13 track), đo bằng module trong trang:

  | fps | frames | maxRotDeg | maxPosMm |
  |---|---|---|---|
  | 24 | 58 | 0,3135° | 0,0163 mm |
  | 30 | 72 | 0,2017° | 0,0102 mm |
  | 60 | 144 | 0,0556° | 0,0028 mm |

  Ngưỡng < 1° đạt ở cả 3 fps; lệch giảm dần khi fps tăng. UI bake 30 fps
  báo **0,202° / 0,01 mm**, khớp số đo module.

### Secondary motion (chuỗi demo, tất cả bộ phận bật)

| Bộ phận | lagMs | overshootPct | maxSecondaryDeg |
|---|---|---|---|
| head | 400 ms | −66,6 % | 10,01° |
| handL | 333 ms | 0,0 % | ~0° (9e-16°) |
| handR | 467 ms | −46,9 % | 37,60° |
| footL / footR | 0 ms | 0,0 % | 0,00° |

- `settleTimeS = 0,17 s` (đo trong report); sau khi Dừng, mesh về rest
  **0 mm** (xem mục 6).
- Foot slide trước → sau: **L 0,0 / R 0,0 mm → L 0,0 / R 0,0 mm**.
  Chuỗi demo không có chuyển động tiến của hips và chân gần như không
  nhúc nhích nên slide bằng 0 cả trước lẫn sau — khóa chân **không**
  chứng minh được trên chuỗi demo; bằng chứng khóa chân là số Node ở
  mục 3 (walk/run).
- Bật từng bộ phận riêng (checkbox thật trên UI, sau khi bake):
  chỉ đầu → chỉ đầu có số (400 ms / −66,6 % / 10,01°), các bộ phận khác
  0,00°; chỉ tay phải → chỉ tay phải (467 ms / −46,9 % / 37,60°);
  chỉ chân trái → **tất cả 0** (chân không có driver motion trong chuỗi
  demo nên không có gì để lò xo đuổi theo).
- `lagMs` của tay trái (333 ms) đi kèm `maxSecondaryDeg ≈ 0` là số đo
  trên driver gần như bằng 0 — UI vẫn in con số lag đó. Đây là giới hạn
  hiển thị của report, không phải chuyển động thật.
- Secondary làm clip lệch khỏi đường cong tối đa **10,00°** (đúng bản
  chất: offset lò xo cộng thêm vào clip bake).

Ảnh: tay phải giơ cao đúng đỉnh wave thấy rõ trên ảnh
`shots/nv2-1280-secondary.png` (tay giơ khỏi đầu, mesh nguyên vẹn).

### Không biến dạng — góc khớp + mesh lệch so với rest

Phân tích từng frame clip bake 30 fps và clip secondary (72 frame):

- Góc khớp lớn nhất: **120°** (armR, trục z — đúng đỉnh wave).
- Bước nhảy lớn nhất giữa 2 frame kề: **13,5°** @ t=0,90 (armR),
  cả bake lẫn secondary; **0 bước > 90°** — không có cú lật frame nào.
- Hips lệch tối đa: **5 mm**.
- Mesh lệch so với rest (linear-blend skinning trực tiếp trên model
  thật trong trình duyệt, ~1.200 đỉnh mẫu, cùng quy tắc delta như
  `Viewer.play`: góc = rest + delta, hips y = baseY + delta):

  | File | Đỉnh mẫu | Baked max | Bake + secondary max | Sau khi Dừng |
  |---|---|---|---|---|
  | nhanvat2 GLB | 37.637 vert / 1.215 mẫu | 807,4 mm @ t=0,53 (RightHand) | 808,4 mm @ t=0,53 (RightHand) | **0 mm** |
  | nhanvat3 GLB | 38.195 vert / 1.233 mẫu | 778,3 mm @ t=0,53 (RightHand) | 778,9 mm @ t=0,53 (RightHand) | **0 mm** |
  | Mixamo FBX | 141.000 vert / 1.206 mẫu | 1.298,1 mm @ t=0,53 (mixamorigRightHandIndex3) | 1.289,7 mm @ t=0,53 | **0 mm** |

  Lệch lớn nhất là bàn tay khi wave lên đỉnh (tay đi từ hông lên quá
  đầu — đúng chuyển động, không phải biến dạng): model chibi ~0,8 m,
  model FBX 1,8 m tay dài hơn nên ~1,3 m. Lúc t=0 (pose idle) lệch chỉ
  28,5 mm (GLB) / 44,6 mm (FBX). Sau khi Dừng, mesh về đúng rest 0 mm
  ở cả 3 file — không còn tư thế cũ bám lại.

### Xuất GLB / BVH

| File | GLB | BVH |
|---|---|---|
| nhanvat2 | 3.009.020 B, magic `glTF`, 1 animation `spline_baked`, 5 channel / 5 sampler, 30 node, 1 skin, 3 mesh | 36.783 B, `HIERARCHY`, `Frames: 72`, `Frame Time: 0.033333`, 21 khớp |
| nhanvat3 | 3.049.752 B, magic `glTF`, 1 animation `spline_baked`, 5 channel, 30 node, 1 skin, 3 mesh | 36.783 B, `HIERARCHY`, `Frames: 72`, 21 khớp |
| Mixamo FBX | 12.005.556 B, magic `glTF`, 1 animation `spline_baked`, 5 channel, 49 node, 1 skin, 3 mesh | 59.590 B, `HIERARCHY`, `Frames: 72`, 34 khớp |

Clip xuất ra chỉ giữ **5/13 track** của clip bake (LeftArm / RightArm /
Head / Spine dạng quaternion + Hips position) — các track không có
chuyển động trong chuỗi demo (chủ yếu là chân) không được xuất. Tay
phải vẫn đủ: track `RightArm.quaternion` 73 key, giá trị giữa
`[-0,574, 0, 0, 0,819]`.

Nhập lại GLB đã xuất vào `tools/animation.html`: nhân vật tải được
(`nv2-...glb · 21 joints · 1 skinned mesh`, restPose 21), clip
`spline_baked` 2,40 s / 5 track / 73 key còn nguyên; chạy clip bằng
`AnimationMixer` cho thấy **RightArm lệch 123° @ t=0,6** so với t=0
(đúng đỉnh wave, z=120°). Trang animation.html không có nút phát clip
nhúng của GLB nên clip được chứng minh bằng mixer, không phải bằng nút
phát của trang đó.

### Nút Hủy trên thanh tiến độ — ĐÃ chứng minh được

- **Bake**: bấm Hủy ngay khi thanh tiến độ xuất hiện → toast
  “Đã hủy bake — các bước đã xong vẫn giữ nguyên.” Pipeline dừng giữa
  các bước, không chạy tiếp bước bake.
- **Xuất GLB**: bấm Hủy 300 ms sau khi bấm Xuất (đang ở giữa bước
  export) → nút Hủy bấm được, **không có file tải về**, toast
  “Đã dừng.” — hủy giữa bước đang chạy được chứng minh, không phải chỉ
  hủy trước khi chạy.

### 4 cỡ màn hình — 0 console error / pageerror, không tràn, không chồng

| Cỡ | scrollWidth vs innerWidth | Nút chồng |
|---|---|---|
| 390 | 390 = 390 | 0 (32 nút quét được) |
| 768 | 768 = 768 | 0 |
| 1280 | 1280 = 1280 | 0 |
| 1919 | 1919 = 1919 | 0 |

0 console error và 0 pageerror mới trong toàn bộ các probe (3 file ×
mọi bước + re-import + đo viewport). Ảnh: mỗi cỡ 1 ảnh viewport + 1 ảnh
secondary đang phát, cho cả 3 file (24 ảnh trong
`~/workspace/catmullrom-test/shots/`).

## 6. Giới hạn thật (chưa làm được / chưa chứng minh được)

- **Chưa kiểm điện thoại thật.** Mọi số trên đều từ headless Chromium
  trên VM (SwiftShader) + Node. Cần user thử trên điện thoại qua
  GitHub Pages.
- **Khóa chân chưa chứng minh được trên chuỗi demo** (slide 0 → 0 vì
  chân không di chuyển); bằng chứng khóa chỉ có ở clip walk/run trong
  test Node (mục 3).
- **Ảnh secondary của FBX cho thấy tư thế nghỉ**, không thấy tay giơ
  như ảnh GLB. Nguyên nhân nhiều khả năng nhất: dưới SwiftShader vòng
  lặp render của model FBX nặng (141.000 đỉnh, 41 xương) gần như không
  tiến trong 1,5 s chờ chụp — clip thì đúng (LBS đo tay FBX đi
  1.289,7 mm; track xuất ra lệch RightArm 123°). Đây là giới hạn của
  môi trường đo, không phải bằng chứng clip không chạy — nhưng ảnh
  trực quan cho FBX vẫn thiếu.
- Ở cỡ 390/768, layout một cột nên viewport nằm dưới fold: ảnh
  secondary ở 2 cỡ này chỉ chứng minh layout (không tràn/chồng), không
  thấy nhân vật đang phát.
- `lagMs` tay trái 333 ms đi kèm secondary ≈ 0° (mục 5) — UI in số lag
  cả khi bộ phận gần như không chuyển động.
- Clip xuất GLB chỉ giữ 5/13 track (track không chuyển động bị bỏ).
- Full suite có 2 suite fail (xem mục 7) — không thuộc hạng mục này.

## 7. Full suite

Chạy `~/workspace/animation-redesign-test/run-full-suite.sh`
(2026-12-01, chỉ đọc dòng tổng cuối):

**8.123 PASS / 45 FAIL, 102 suite** (trước đó: 7.388/4).

- Hạng mục này: `test-catrom` **36/0**, `test-clip-bake` **26/0**,
  `test-secondary-motion` **37/0** — 99/0.
- 45 fail thuộc 2 suite khác:
  - `test-i18n.js` **45/3** — chuỗi tiếng Việt hard-code trong
    `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` (file của
    builder khác, đã biết từ trước).
  - `test-autorig-measure.js` **93/42** trong lần chạy suite — nhưng
    chạy riêng lại ngay sau đó cho **179/0**, và module đó không import
    bất kỳ file nào của hạng mục này. Kết luận: 42 fail là nhiễu của
    lần chạy suite (nhiều full-suite của các task khác chạy song song
    trên cùng VM, file test bị ghi đè/giữa chừng), không phải lỗi thật
    của module. Tổng PASS tăng (+735) vì các builder khác đã thêm test
    mới (102 suite so với 50 suite ở baseline cũ).

## 8. Bằng chứng

- `~/workspace/catmullrom-test/math-results.md` — số đo module + sửa SQUAD.
- `~/workspace/catmullrom-test/probe-catrom-full.json` — probe trình
  duyệt chính (3 file: import, bake, secondary, compare, Hủy, xuất
  GLB/BVH, 24 ảnh). Lưu ý: 2 lần chạy đầu của probe này bị kill do
  service restart; lần chạy lại đã hoàn tất cả 3 file.
- `~/workspace/catmullrom-test/probe-catrom-math.json` — đo số trong
  trang (curve/bake 24-30-60 fps, frame step, secondary từng bộ phận,
  solo từng bộ phận trên UI, mesh LBS vs rest).
- `~/workspace/catmullrom-test/probe-viewport.json` — tràn ngang +
  chồng nút 4 cỡ.
- `~/workspace/catmullrom-test/probe-reimport-clip.json` — đọc lại
  track clip trong GLB đã xuất (mixer: RightArm lệch 123°).
- `~/workspace/catmullrom-test/probe-catrom-full.log`,
  `probe-catrom-math.log`, `probe-viewport.log` — log chạy probe.
- `~/workspace/catmullrom-test/downloads/` — GLB/BVH đã xuất (3 file
  GLB + 3 file BVH, tên theo từng model).
- `~/workspace/catmullrom-test/shots/` — 24 ảnh (`<file>-<cỡ>-viewport.png`
  + `<file>-<cỡ>-secondary.png`) + `reimport-animation-1280.png`.
- `~/workspace/catmullrom-test/full-suite-20261201.log` — log full suite.
- Probe: `~/workspace/catmullrom-test/probes/probe-catrom-full.mjs`,
  `probe-catrom-math.mjs`, `probe-viewport.mjs`,
  `probe-reimport-clip.mjs` (+ probe cũ `probe-spline.mjs`,
  `probe-spline-export.mjs`).
