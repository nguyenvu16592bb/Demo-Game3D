# BOSS1-WALK — Sửa 3 lỗi: autoMap / đếm track / phát-lặp (tổng kết + kiểm độc lập phase 2)

Ngày: 2026-12-01. Repo: `~/workspace/Demo-Game3D` (nguyenvu16592bb/Demo-Game3D, main).
Không đẩy GitHub. Trang kiểm: `tools/animation.html`.
File thật dùng để kiểm: `boss1_rigged_14clips_SMOOTHED.glb`
(`~/workspace/boss1-smooth/`, 14 clip), Mixamo FBX
`nhanvat2_1_mixamo_202228-28230600.fbx` (`~/workspace/user/files/`),
`nhanvat2_Rigged.glb` (`~/workspace/nhanvat23/`), BVH CMU `02_01.bvh`
(`~/workspace/motion-clips/cmu-12/`).

Tài liệu này là **tổng kết 3 lỗi + kết quả kiểm độc lập phase 2**
(trình duyệt thật headless Chromium + server local, đo lại từ đầu bằng
probe riêng, không dùng lại số của builder). Chi tiết từng lỗi 2 có ở
`docs/BOSS1-WALK-TRACK-COUNT.md` (builder 2).
Bằng chứng phase 2: `~/workspace/fix-boss1-walk-test/phase2/`
(`phase2a–f-report.json`, `probe-phase2{a,b,c,d,e,f}.mjs`, ảnh `p2-*.png`).

> Lỗi 4 riêng (Wave smoke "xương ? xoay tới ?°", `js/auto-rig.js`) đang
> sửa song song — xem `docs/BOSS1-WAVE-SMOKE-FIX.md`, không thuộc tài liệu này.

## Lỗi 4 — bằng chứng tái hiện lần 2 (PC, user báo lại 2026-12-01 10:02)

Lần 1 (điện thoại, 07:28) và lần 2 (PC, 10:02) là **cùng một lỗi, trên
site live chưa sửa** (bản sửa lỗi 4 chỉ ở local, chưa đẩy GitHub):

| | Lần 1 — điện thoại 07:28 | Lần 2 — PC 10:02 |
|---|---|---|
| File | `boss1_rigged_14clips_17_fz18.glb` | `boss1_rigged_14clips.glb` |
| Chip nhân vật | — | `boss1_rigged_14clips.glb · 64 joints · 1 skinned mesh` |
| Auto Rig | "64 xương THREE thật đã bind, Test Rig 88/100, mapping 23/23 (100%)" | y hệt: "64 xương THREE thật đã bind, Test Rig 88/100, mapping 23/23 roles mapped (100%). Sẵn sàng chọn clip + Retarget." |
| Hộp đỏ Wave | "Clip Wave: xương ? xoay tới ?°", thanh đỏ **83%**, "Dừng sau 4 s" | y hệt: "Clip Wave: xương ? xoay tới ?°", thanh đỏ **83%**, "Dừng sau **765 ms**" |

Chỉ khác thời gian đếm dừng (765 ms trên PC vs 4 s trên điện thoại):
bước smoke lỗi **rất nhanh, không phải do chờ lâu/timeout** — khớp với
nguyên nhân đã xác minh ở `docs/BOSS1-WAVE-SMOKE-FIX.md` §3: lỗi ném
đồng bộ ngay lúc tra tên xương (`measureBoneRotation: bone UpperArm_R
not found` — mapping dùng tên rig ảo `UpperArm_R` trong khi skeleton
thật chỉ có `UpperArmR`), không có chờ đợi nào trong đường lỗi đó.
Rig hoàn toàn tốt cả 2 lần (88/100, 23/23) — chỉ bước kiểm Wave tự
lỗi rồi hiển thị "?" + kết luận sai "mesh không cử động".

Kiểm lại đúng kịch bản này sau sửa (trình duyệt thật, chi tiết ở
`docs/BOSS1-WAVE-SMOKE-FIX.md` §5): nhập boss1 → "Tạo bộ xương &
Skin" → Auto Rig → bước Wave hiện **xương UpperArmR, 120°, 0.801 m,
2000/2000 đỉnh** (trạng thái ok, thanh xanh 100%), không còn "?" và
không dừng pipeline khi rig đã PASS.

## 0. Tóm tắt kết quả kiểm độc lập (phase 2)

| Hạng mục | Mục tiêu | Đo lại độc lập | Kết luận |
|---|---|---|---|
| boss1 autoMap | 21/23 | **21/23**, thiếu đúng `spine2`, `upperChest` | PASS |
| Mixamo FBX autoMap | 20/23 | **20/23**, thiếu `spine` (mơ hồ Spine/Spine1), `chest`, `upperChest` | PASS |
| nv2 strict / fallbacks | 19/23 / 23/23 | **19/23 / 23/23** (fallbacks share `Spine`/`Spine1`) | PASS |
| Gán tay → thẻ clip + Validation | đổi số ngay | 20/23 → **21/23**; pose 12/14 → **13/14**, đúng fail biến mất | PASS |
| Walk boss1: số track hiển thị | 66 | **66 track** (thẻ + bảng 66 dòng, 9 chuyển / 57 bỏ) | PASS |
| Mixamo FBX: số track | 35/35 | **35 track**, chỉ 1 track convert (file tĩnh) | PASS |
| CMU 02_01.bvh | 32/32 | **32 track** (96 giá trị CHANNELS scalar, xem §2) | PASS |
| Phát Walk gốc (1,37 s) sau retarget+apply | phát đủ 22/22, 0 bỏ | **22/22, 0 bỏ**, `adapted=true`, retarget REVIEW → Apply OK | PASS |
| Attack giữa đòn | thấy rõ tư thế đấm | u=0,5: cổ tay R y **0,643 m**, thân xoắn −28,4° (đấm ngang ngực, không phải giơ cao — xem §4a) | LÀM RÕ |
| Timeline tiến theo thời gian thật | mỗi tick = đủ dt | **PASS**: 3 nhóm tick, sai số ≤ **0,004 s** (§3, §4c) | PASS |
| 4 cỡ 390/768/1280/1919 | không tràn, không nút chồng | không tràn trang; toolbar/bảng track cuộn ngang theo thiết kế (§5) | PASS |
| Console / pageerror (probe A–F) | 0 | **0** | PASS |

## 1. Lỗi 1 — autoMap map sai / thiếu xương

### Nguyên nhân
`js/mapping.js` so khớp tên xương gần như exact-match, không chuẩn hóa
nên tên kiểu Blender (`Shoulder.L`, `UpperArm.L`, `UpperLeg.L`,
`LowerLeg.L`, `Hand.L`…) không khớp alias; đồng thời `js/app.js` đọc
mapping cũ (snapshot lúc import) để vẽ thẻ clip mocap và lọc fail ở
tab Validation, nên gán tay xong số không đổi.

### Cách sửa (builder 1)
- `js/mapping.js`: thêm `normalizeBoneName()` (export, :49 — bỏ khoảng
  trắng/dấu chấm/gạch dưới/gạch nối, không phân biệt hoa-thường);
  so khớp 2 tầng exact-trước/chuẩn-hóa-sau (tránh bẫy alias
  `shoulder_L` của upperArm va xương `Shoulder.L` thật); thêm alias
  Blender cho 16 vai trò tay/chân.
- `js/app.js`: thẻ clip mocap đọc mapping hiện tại sau gán tay; tab
  Validation lọc fail missing-bone theo mapping hiện tại (chỉ render,
  không sửa `state.poseChecks`); sau `applyManualFix` gọi
  `renderMocapLibrary()`.

### Số đo trước → sau
| File | Trước | Sau (phase 2 đo lại ở trình duyệt) |
|---|---|---|
| boss1 SMOOTHED | 5/23 | **21/23** — thiếu đúng `spine2`, `upperChest` (rig thật không có 2 xương này; summary "21/23 roles mapped (91%)", 22 joints) |
| Mixamo FBX | — | **20/23** — thiếu `spine` (mơ hồ: `Spine` + `Spine1` cùng khớp), `chest`, `upperChest`; 41 xương `mixamorig*` (dạng không dấu hai chấm) |
| nhanvat2_Rigged.glb | — | strict **19/23** (thiếu `spine`, `spine2`, `chest`, `upperChest`); qua `autoMapWithFallbacks` **23/23** — **"nv2 23/23" là qua fallbacks, strict là 19/23** (fallbacks share: `spine→Spine`, `spine2/chest/upperChest→Spine1`) |
| Standard 64 | — | 23/23 (không đổi, theo báo cáo builder 1) |

### Kiểm gán tay bằng UI thật (probe B, Mixamo FBX làm nhân vật)
- Test Rig trước sửa: **68/100 FAIL**, poseChecks **12/14** — fail đúng
  2 dòng missing-bone: `Spine twist 45° — missing bone for role spine`,
  `Spine bend 30° — missing bone for role chest`.
- Thẻ clip Walk trước sửa: `Map: 20/23 role (...) · Chưa map: spine, chest, upperChest`.
- Gán tay bằng `<select>` thật ở `#mapping-list`: `spine → mixamorigSpine`.
  **Ngay sau đó, không tải lại trang:**
  - mapping **20/23 → 21/23** (còn thiếu `chest`, `upperChest`);
  - thẻ clip Walk: `Map: 21/23 role (..., spine, spine2, ...) · Chưa map: chest, upperChest`;
  - tab Validation: `Kiểm tra tư thế: 12/14 → 13/14 passed`, dòng fail
    `Spine twist 45°` biến mất, chỉ còn `Spine bend 30° — missing bone for role chest`.
  - Dòng điểm đo vẫn giữ `68/100` theo thiết kế (điểm đo lại chỉ khi chạy
    lại Test Rig; phần lọc fail mới theo mapping hiện tại).

### Test
`test/test-mapping-normalize.js` **48/0**; `test-animation-errors.js`
**31/0**, `test-animation-recheck.js` **86/0** (chạy lại, không hồi quy).

## 2. Lỗi 2 — đếm sai số track clip + thiếu danh sách track

### Nguyên nhân
`js/app.js` hiển thị `c.tracks.length` — số track **đã convert** — thay
vì số channel gốc của file. Walk boss1: file có 66 channel nhưng chỉ
convert được 10 track (bản cũ) nên trang báo "10 track". Ngoài ra
`sourceBoneToRole` làm rớt track (convert 10 → 22 sau sửa) và không có
bảng liệt kê track nào.

### Cách sửa (builder 2)
- `js/mocap-import.js`: ghi `sourceChannelCount` / `sourceChannels`
  (bone, type, keyframes, amplitude, converted/dropped + lý do) lúc
  import, trước khi convert; sửa `sourceBoneToRole` (chuẩn hóa tên)
  để không rớt track.
- `js/app.js`: meta clip dùng `sourceChannelCount`; thêm
  `renderTrackTable()` — bảng liệt kê MỌI source channel của clip đang
  chọn; `tools/animation.html` thêm `#track-table-wrap` (bảng nằm trong
  `div overflow-x:auto`, `min-width:520px`); `js/i18n.js` thêm key
  `mocap.trackTable.*`.

### Số đo trước → sau (phase 2 đo lại ở trình duyệt)
| Clip | Trước | Sau |
|---|---|---|
| Walk boss1 (GLB, 1,367 s, 42 frame, 30 fps) | "10 track" | thẻ: `66 track · 22 khớp nguồn · 30 fps`; bảng: tiêu đề `Track của clip "Walk" — 66 channel gốc, 22 track phát`, **66 dòng, 9 đã chuyển / 57 không phát** (kèm lý do từng dòng) |
| Mixamo FBX `mixamo.com` | — | thẻ: `0.03s · 35 track · 41 khớp nguồn · — fps`; record: `sourceChannelCount=35`, chỉ **1 track** convert, 2 frame; 22 cảnh báo `Track mixamorig* chỉ có 1 keyframe — đã bỏ qua` — **file là clip TĨNH** (1 take 0,033 s, 34/35 track 1 keyframe), đó là tính chất file, không phải lỗi đếm |
| CMU `02_01.bvh` | — | thẻ: `2.86s · 32 track · 31 khớp nguồn · 120 fps`; record: `sourceChannelCount=32`, 22 track convert, 344 frame; bảng 32 dòng. **32 track = 31 rotation + 1 root position; 96 giá trị CHANNELS scalar của file BVH nằm trong 32 track đó — KHÔNG phải 96 track.** Root motion x 0,982 m / y 1,093 m / z 59,554 m (viewer chỉ phát Hips theo Y) |

### Test
`test/test-mocap-track-count.js` **33/0**; `test-mocap-import.js`
**48/0**, `test-mocap-expanded.js` **90/0**.

## 3. Lỗi 3 — phát/lặp: timeline chậm, lấy mẫu sai pha, track bị bỏ lặng

### Nguyên nhân
- `tick()` cũ: `time += min(clock.getDelta(), 0,1) * speed` — mọi frame
  chậm hơn 100 ms đều MẤT thời gian tường (sau import boss1, rAF chỉ
  ~6,5 khung/s, p90 khoảng cách khung 118 ms, max 6 s) nên timeline
  bò ở một phần nhỏ tốc độ thật.
- Lấy mẫu theo pha (`floor(u*(n-1))`) thay vì theo thời gian — sai trên
  keyframe không đều (t = 1,0 s trên times [0, 0,2, 2,0] cho 30 thay vì
  56,67 đúng).
- Track nào `boneMap[bone]` null thì bị `continue` lặng, không báo.

### Cách sửa (builder 3)
- `js/playback.js` MỚI: `advancePlaybackTime` (cộng đủ `dt*speed`,
  **không kẹp 0,1 s**, loop wrap `%`, no-loop clamp + `ended`),
  `findSkippedTracks`, `diagnosePlayback`.
- `js/viewer.js` `tick()` mới: delta tường thật không kẹp +
  `sampleTrackAt` theo thời gian + `ended`.
- `js/app.js`: `boneMapForPlayback()` (~194: fallback tên chuẩn hóa +
  key `foreArm`/`calf`/`hand`/`shoulder`) + dòng chẩn đoán
  `#playback-diag` (~5405: fps thật + tick + track played/total/skipped);
  `js/i18n.js` thêm key `pbDiag`.

### Số đo (phase 2, clip Walk GỐC của file boss1, 1,367 s — xem §4b)
- Preview Walk gốc: `track 22/22 (bỏ 0)`, `adapted=true`,
  `boneMapNulls=[]`, dòng diag `0 fps · tick 50 · track 22/22 (bỏ 0)`.
- Retarget + Apply Walk: kết quả **REVIEW** (`Mapping coverage 91% < 95%
  — review foot contact and limb extension`), dialog review hiện → xác
  nhận → `applied` + `accepted` đều chứa clip Walk.
- Tư thế Walk gốc ở 4 pha (loop TẮT, đặt đúng thời gian, chụp ngay):
  `armR.rz −6° → 0° → +9,4° → +1,8°`; `armR.rx −58,4° → −52,5° →
  −43,4° → −50,9°`; chân `legL.rx 154,5° → 173,2° → 198,2° → 178,1°`
  (biên độ ~44°, khớp amplitude nguồn); cổ tay R di chuyển
  x 0,198 / y 0,095 / z 0,075 m; bàn chân R z 0,272 m.
  **Lưu ý:** clip Walk gốc chỉ có track xoay của 7 xương (hips, tay,
  chân, head, spine) + `hips.y` — **không có track khuỷu/cổ tay/cổ
  chân/bàn chân** nên khuỷu/gối không cong trong clip gốc (đó là tính
  chất file, không phải lỗi phát; số khuỷu của builder 3 là ở clip
  procedural `basic_walk`, xem §4b).
- Attack_Punch gốc (1 s, 22 track, 22/22): xem §4a.
- NV2 `basic_walk` (file nv2 không có clip riêng): diag
  `1 fps · tick 35 · track 9/9 (bỏ 0)`.

### Test
`test/test-playback-loop.js` **34/0**; `test-viewer-scroll-autofit.js`
**47/0**. 0 console/pageerror ở probe A–F.

## 4. Bốn điểm làm rõ (coordinator yêu cầu)

### (a) Tư thế Attack giữa đòn — ĐÃ LÀM RÕ, chụp lại đúng cách
Chụp lại clip **Attack_Punch gốc** với loop TẮT, đặt đúng thời gian rồi
chụp ngay (ảnh `p2-attack-u0/u025/u05/u075.png` chính diện +
`p2-attack-u05-side2.png` nhìn ngang, đã tự xem):
- u=0,25 (lấy đà): cổ tay R y **0,157 m** (thấp), thân xoắn `spine.rz +16,7°`.
- u=0,5 (giữa đòn): cổ tay R **[−0,443, 0,643, 0,239] m** — cao nhất
  (y 0,266 → 0,643), `armR.rx −44,3° / ry 64,1° / rz 8,4°`,
  thân xoắn `spine.rz −28,4°`. Cổ tay di chuyển tổng y **0,486 m**.
- u=0,75 (thu tay): cổ tay R y 0,518 m, thân xoắn −19,8°.
- Kết luận: đây là **đấm thẳng kèm xoắn thân, nắm đấm ra trước-ngang ở
  ngang ngực** (boss cao 1,00 m; y 0,643 m ≈ ngang ngực, không vượt đầu)
  — **không phải đấm giơ cao quá đầu**. Kỳ vọng "giơ cao" không khớp
  với motion thật của clip này. Số `armR.rz 71,2°` của builder 3 là ở
  clip procedural `basic_attack`, không phải clip gốc.

### (b) Clip Walk GỐC của file (không phải procedural) — ĐÃ KIỂM
Builder 3 đo bằng clip procedural `basic_walk` (1,2 s, 9 track, có
track khuỷu/cẳng chân). Phase 2 kiểm **clip Walk gốc của file boss1
(1,367 s, 42 frame) sau import mocap → Generate Retarget → Apply
Selected → phát bằng nút ▶ trên thẻ clip**: phát đủ 22/22 track, 0 bỏ;
chân đung đưa ~44°, tay đung đưa (armR rz −6° → +9,4°), bàn chân R
di chuyển z 0,272 m; ảnh 4 pha chính diện (`p2-walk-u0/u025/u05/u075.png`)
+ nhìn ngang u=0,5 (`p2-walk-u05-side.png`) đều tự xem: tư thế đi
luân phiên chân trước–sau, tay buông hai bên, không biến dạng.
Số tay của clip gốc NHỎ HƠN số procedural của builder 3 (cổ tay R
z 0,075 m so với 0,210 m) vì clip gốc không có track khuỷu/cổ tay —
xem §3.

### (c) Tốc độ timeline Σdt — ĐÃ ĐO LẠI, KẾT LUẬN KHÁC CÁCH ĐỌC CŨ
- Đo lại độc lập bằng Σdt từng tick: probe A **66,9%** (Σdt 8,61 s /
  tường 12,9 s, 2 tick) và **69,1%** (lần chạy trước); NV2 basic_walk
  **87,1%**; builder 3: 78,9% / 86,6%. Các số này **KHÔNG phải tốc độ
  phát thật** — chúng là artefact của cửa sổ đo trong môi trường
  headless (xem dưới).
- **Kiểm quyết định theo từng tick (probe F):** với 3 nhóm tick liên
  tiếp (mỗi tick dt 2,1–5,4 s), tổng dt của nhóm (mod 1,367 s) khớp
  độ dời ròng của `p.time` với sai số **0,001 / 0,004 / 0,003 s**
  → **mỗi tick timeline tiến đúng bằng dt tường đầy đủ, không kẹp,
  không mất**. Lỗi kẹp 0,1 s đã sửa thật trong code
  (`viewer.js:428` + `playback.js advancePlaybackTime`, test 34/0).
- Vì sao Σdt/tường < 100% ở headless: khung hình ở đây dài **2,1–7,3 s**
  (fps 0,2–0,3, `dtMax` 7,3 s) nên cửa sổ đo luôn kết thúc giữa một
  khung (mất ~1 khung đuôi, vài giây) và `sleep(8000)` của probe bị
  kéo dài tới 12,9–18,8 s tường vì main thread bị swiftshader chiếm.
  Trên điện thoại thật (~60 fps) khung chỉ ~16 ms nên không có hiện
  tượng này — chuyển động sẽ mượt.
- Hệ quả nhìn thấy ở headless: chuyển động hiển thị theo **bước nhảy
  lớn** (mỗi tick nhảy vài giây clip), không phải trôi đều — đó là giới
  hạn của môi trường đo, không phải lỗi phát.

### (d) Full suite — ĐANG CHẠY, SỐ CUỐI CHỜ LẦN CHẠY SẠCH SAU LỖI 4
- Runner: `~/workspace/animation-redesign-test/run-full-suite.sh`
  (chỉ đếm dòng tổng kết mỗi file). Baseline cũ: 8.341 PASS / 3 FAIL,
  105 suite (3 FAIL i18n có sẵn).
- Lần chạy phase 2 (đang chạy nền, 125 file test): tại thời điểm viết
  docs đã xong **78 file**, các test mới của vòng này đều **0 fail**
  (`test-mapping-normalize` 48/0, `test-animation-errors` 31/0,
  `test-animation-recheck` 86/0). Hai dòng fail tạm thời:
  `test-i18n.js` **45/3** (3 FAIL có sẵn — hard VI literals trong
  `cleaner-app.js`, `lod-app.js`, `texture-app.js`, không ai chạm,
  không tính hồi quy) và `test-blender-addons-real.js` **55/2** —
  **chạy lẻ lại 57/0**, là flake do tải CPU lúc chạy suite, không liên
  quan vòng này.
- **Lưu ý nhiễm chéo:** builder lỗi 4 đang sửa `js/auto-rig.js` giữa
  lúc suite này chạy (file đổi 00:41 trong lúc chạy), nên số tổng của
  lần chạy này chỉ là tạm. **Số cuối cùng lấy từ lần chạy sạch cuối sau
  khi builder lỗi 4 xong** (coordinator sẽ báo; phase 2 chạy lại toàn
  bộ khi đó).

## 5. Kiểm 4 cỡ viewport (390 / 768 / 1280 / 1919)

Trang không tràn ngang ở cả 4 cỡ (`document.scrollWidth == innerWidth`).
Bảng track hiện đủ 66 dòng ở mọi cỡ; dòng chẩn đoán `#playback-diag`
hiện (`track 22/22 (bỏ 0)`) ở mọi cỡ. Không nút nào chồng nhau.
- **390:** toolbar viewport chỉ hiện 2 nút đầu, các nút còn lại nằm
  trong hàng cuộn ngang 1 dòng (CSS `overflow-x: auto`, theo thiết kế,
  vuốt ngang là tới); dòng trạng thái `#char-status` bị cắt chữ ở mép
  phải (`...1 skinned m...`) — có sẵn từ trước, không do vòng này.
- **768:** nút toolbar cuối (`Toàn màn hình`) hơi cắt mép phải (~16 px),
  còn lại đủ; bảng track cuộn ngang trong wrap riêng.
- **1280 / 1919:** sạch hoàn toàn, toolbar đủ 2 hàng / 1 hàng, panel
  Details hiện đủ (boss1: 1,00 m, 22 joints, 50.000 tris).

## 6. Giới hạn còn lại (nói thật)
- boss1 thật sự thiếu xương `Spine2`/`UpperChest` — 21/23 là trần của
  file này, không sửa được bằng mapping; muốn đủ 23/23 phải rig lại.
- "nv2 23/23" chỉ đúng qua fallbacks (nhiều role share chung xương
  `Spine`/`Spine1`); strict là 19/23 — ghi đúng khi báo cáo.
- BVH đếm **32 track / 96 giá trị CHANNELS scalar** (quy ước đã chốt);
  đừng báo "96 track".
- Mixamo FBX là clip tĩnh 0,033 s — không có motion để xem, chỉ kiểm
  được mapping + đếm track.
- Clip boss1 gốc không có track khuỷu/cổ tay/cổ chân/bàn chân nên
  khuỷu/gối không cong khi phát clip gốc; muốn khuỷu cong phải dùng
  clip procedural hoặc clip có track đó.
- Walk gốc retarget chỉ đạt REVIEW (coverage 91% < 95%) vì thiếu 2 role
  spine — Apply được sau khi xác nhận dialog, không phải tự động PASS.
- Headless cloud rAF chỉ ~0,2–1 fps, khung 2–7 s: chuyển động hiển thị
  theo bước nhảy; chỉ điện thoại thật (~60 fps) mới thấy mượt.
- 390 px: dòng `#char-status` bị cắt chữ (có sẵn từ trước).

## 7. File đã sửa / thêm (3 lỗi; không đẩy GitHub)
- Lỗi 1: `js/mapping.js`, `js/app.js`; test `test/test-mapping-normalize.js`.
- Lỗi 2: `js/mocap-import.js`, `js/app.js`, `tools/animation.html`,
  `js/i18n.js`; test `test/test-mocap-track-count.js`; docs
  `docs/BOSS1-WALK-TRACK-COUNT.md`.
- Lỗi 3: `js/playback.js` (mới), `js/viewer.js`, `js/app.js`, `js/i18n.js`;
  test `test/test-playback-loop.js`.
- Phase 2 (kiểm, không sửa code sản phẩm): probe + báo cáo + ảnh ở
  `~/workspace/fix-boss1-walk-test/phase2/`; docs này
  `docs/BOSS1-WALK-FIX.md`.
- Không đụng: file của nhóm mocap-skinbind / fbx-mocap, file lỗi 4
  (`js/auto-rig.js`, `test/test-auto-rig-smoke.js`,
  `docs/BOSS1-WAVE-SMOKE-FIX.md`).

## Lỗi 7 — FBX không hoạt động trên trang Animation

Builder 7, 2026-12-01. User báo: `tools/animation.html` nhập FBX không hoạt động.
Bằng chứng quét + sửa đầy đủ ở `~/workspace/fix-boss1-walk-test/fbx-animation/`
(`probe-report.md`, `probe-results.json`, `phase-timing.json`).

### Quét tái hiện (trước sửa): 15 file FBX thật × 2 đường nhập, trình duyệt headless
- **10/15 file nhập nhân vật chạy tốt** (đủ xương, rigUsable, mapping 0,83–0,91):
  FBX 7700 (41 xương), 7500 (41), 7400 (21–26), ASCII 7.3 (65), 7300 đã rig (41).
- **5/15 file là mesh-only — trong file KHÔNG CÓ xương** (0 lần `mixamorig` /
  `LimbNode` / `Deformer` khi soi bằng `strings` + walker cây FBX nhị phân):
  `nhanvat2_1_mixamo_202228.fbx`, `nhanvat3_1_mixamo_202203.fbx`,
  `thandieu-Mixamo.fbx`, `coco-today-Mixamo.fbx` (đều 7300),
  `lenhhosung-AutoRigPro-Mixamo.fbx` (7300). Trang cũ chẩn đoán sai thành
  "Skeleton not usable: Neck has no surrounding geometry" (hoặc im lặng với
  thandieu) nên user tưởng loader hỏng. **Phiên bản FBX không phải nguyên nhân**
  — file 7300 đã rig chạy tốt.
- **FBX import không ổn định theo FILE, không theo lần thử.** Ảnh PC thật của
  user 09:35 (`tripo_convert_nhanvat1_opt1mb_121327.fbx` → chip xanh
  "64 joints · 1 skinned mesh") khớp mẫu này: file đã rig thì chạy. File đó
  **không có trên đĩa** (chỉ có bản `.glb` cùng tên) nên không quét trực tiếp được.
- **Parse đồng bộ đóng băng trang 11–50 s** (đo heartbeat; `FBXLoader.parse`
  6–15 s cho file 4–7 MB, cộng ~5 s render đầu trong VM SwiftShader) mà không có
  thanh tiến độ nào cho cả 3 đường nhập.
- Mocap: 9 file nhân vật không có clip (toast đúng nhưng không giải thích);
  file 7700 cho 1 clip tĩnh 1 khung hình (`mixamo.com`, 22 cảnh báo
  `track-single-keyframe`) mà toast vẫn "Đã nhập 1 clip";
  `nhanvat2/nv3_Rigged_Anims.fbx` cho 3 clip × 22 track, 0 cảnh báo (sạch);
  `tripo_convert_soidown_Anims.fbx` cho 3 clip 0 track (`no-mappable-bones`,
  tên xương UniRig `bone_N` — giới hạn mapping, ngoài vòng này).
- Nút "Nhập GLB hoạt ảnh đã retarget" không cho chọn `.fbx` (accept thiếu),
  dù handler đã hỗ trợ FBX. CDN jsdelivr trả 200 — không phải nguyên nhân.

### Sửa
- `js/app.js`: thanh tiến độ chung (không Cancel — parse đồng bộ không hủy
  được) hiện TRƯỚC parse ở cả 3 đường nhập (`onImportFile`,
  `onImportTargetFile`, `onMocapImport`); nhánh mesh-only (`jointCount === 0`)
  toast rõ "File … không có xương nào — chỉ có mesh…" + hướng Auto Rig /
  file đã rig, `rigStatus = 'NOT_LOADED'`; toast mocap FBX không clip hướng
  sang file `*_Anims`; toast clip 1 khung hình là tư thế tĩnh.
  `ensureProgressBar` thêm tham số `opts` (`{ cancellable: false }` cho FBX,
  mặc định cũ không đổi).
- `js/i18n.js`: 6 key mới khối `BOSS1-FBX-FIX`, đủ VI + EN (`fbx.meshOnly`,
  `fbx.importProgress`, `fbx.mocapProgress`, `fbx.mocapNoAnim`,
  `fbx.mocapStatic`, `fbx.exportNote`).
- `tools/animation.html`: `#retarget-glb-input` accept thêm `.fbx`; thêm câu
  cạnh nút xuất: "Trình duyệt không xuất FBX trực tiếp — xuất GLB + script Blender."
- `js/import.js` KHÔNG đổi (đã đọc lại tươi sau cảnh báo builder 12; vùng
  GLTFLoader của builder 12 còn nguyên). Không có lỗi gốc ở module dùng chung
  nên không có cờ SHARED-MODULE-URGENT.

### Kiểm chứng
- Test Node mới `test/test-fbx-animation-import.js`: **124 PASS / 0 FAIL**
  (parse thật 15 file FBX + `importMocap` trên animation thật + assert wiring).
- Trình duyệt thật sau sửa: mesh-only → toast đúng + bar "Xong trong 9 s"
  (ảnh tự xem `shot-fixed-meshonly.png`); rigged → `RIGGED_NEEDS_MAPPING`;
  mocap không clip / clip tĩnh / 3 clip thật đều đúng toast; target mesh-only +
  accept `.fbx` + câu export: 5/0 PASS.
- Xuất sau FBX: **Node 7/0 PASS** (`exportCharacterGLB` trên nhân vật +
  3 clip mocap FBX → GLB 8.453.544 B, parse lại 3 animation × 7 track,
  manifest đủ 3 id). Trên trình duyệt VM, renderer chết 2 lần ở bước export
  (SwiftShader + 2 bản parse 50k-tris) — giới hạn VM, cần browser task bấm nút
  xuất thật trên máy/điện thoại thật.

### Còn lại
- Mocap UniRig `bone_N` → 0 track: cần map chỉ số xương UniRig (chủ quản mapping).
- Parse FBX vẫn đồng bộ, chưa có nút Hủy thật (cần Worker; ngoài vòng này).
- Bấm nút khi module app.js chưa tải xong (CDN chậm) thì không phản hồi —
  cần chủ quản trang xem xét (ảnh hưởng mọi nút, không riêng FBX).
