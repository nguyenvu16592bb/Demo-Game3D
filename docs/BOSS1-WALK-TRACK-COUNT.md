# BOSS1-WALK — Lỗi 2: đếm sai số track clip + thiếu danh sách track

Ngày: 2026-12-01. Vòng sửa 3 lỗi boss1-Walk, builder 2 (lỗi 2).
File sửa: `js/mocap-import.js`, `js/app.js`, `tools/animation.html`, `js/i18n.js`
(không đụng `js/mapping.js`, `js/packs.js`, `js/viewer.js`, không đổi logic
phát/xuất — trừ 1 sửa tận gốc ở `sourceBoneToRole`, xem §4).
Test: `test/test-mocap-track-count.js`.

## 1. Hiện tượng

File `boss1_rigged_14clips_SMOOTHED.glb`, clip Walk: đọc thẳng bằng script
Node (`~/workspace/.shot-boss1-walk/read-walk-tracks.js`) có **66 channel =
22 khớp × 3** (translation/rotation/scale), 42 key, 1,37 s — nhưng trang
`tools/animation.html` báo clip chỉ có **"10 track"** (dòng `js/app.js`
~295: `tracks: c.tracks.length`).

## 2. Bảng phân tích 66 → 10 (TRƯỚC khi sửa)

Đo bằng `importMocap()` trên file thật (probe
`~/workspace/.shot-boss1-walk/probe-import-before.mjs`):

| Bước | Vào | Ra | Ghi chú |
|---|---|---|---|
| File GLB Walk | — | **66 channel** | 22 khớp × (translation + rotation + scale), 42 key mỗi channel |
| `normalizeTracks` | 66 | 66 | giữ nguyên, chỉ tách tên `Xương.loại` |
| `mergeDuplicateBoneTracks` | 66 | 66 | no-op (mỗi xương chỉ 1 track/quaternion) |
| Vòng phân loại `convertAnimation` | 66 | **used 6 / ignored 60** | xem §3 |
| Track convert ra (`tracks`, dạng role-key) | 6 used | **10 track** | hips rot 3 + head rot 3 + spine-chain 3 + hips-y 1 |
| Trang hiển thị (`c.tracks.length`) | 10 | **"10 track"** | đếm track đã convert, không phải channel gốc |

### 2.1. 22 channel rotation → chỉ 4 khớp tới được output

| Xương (rotation) | Biên độ thật | Role (trước sửa) | Kết quả |
|---|---|---|---|
| Hips | 6,0° | hips | ✅ → hips x/y/z |
| Spine | 3,0° | spine | ✅ → spine x/y/z (gộp với Chest) |
| Chest | 2,0° | chest | ✅ → spine x/y/z (chuỗi cột sống) |
| Neck | 0,0° | neck | ⚠️ đếm là `used` nhưng **không ra track nào** (neck không có key phát) |
| Head | 0,0° | head | ✅ → head x/y/z |
| Root | 0,0° | — | ❌ `unmapped-bone` |
| Shoulder.L/R | 0,0° | — | ❌ `unmapped-bone` |
| **UpperArm.L/R** | **28,0°** | — | ❌ `unmapped-bone` — **mất dữ liệu thật** |
| LowerArm.L/R | 2,9° / 2,3° | — | ❌ `unmapped-bone` |
| Hand.L/R | 0,0° | — | ❌ `unmapped-bone` |
| **UpperLeg.L/R** | **44,0°** | — | ❌ `unmapped-bone` — **mất dữ liệu thật** |
| LowerLeg.L/R | 20,8° / 20,9° | — | ❌ `unmapped-bone` |
| Foot.L/R | 20,2° | — | ❌ `unmapped-bone` |
| Toe.L/R | 0,0° | — | ❌ `unmapped-bone` |

### 2.2. 22 channel translation + 22 channel scale → 1 track

| Loại | Số channel | Kết quả |
|---|---|---|
| Translation Hips (10,9 mm) | 1 | ✅ → hips-y (unit `m`) |
| Translation 21 khớp còn lại (đều 0,0 mm) | 21 | ❌ chỉ phát vị trí Hips |
| Scale 22 khớp (đều hằng số 1) | 22 | ❌ scale không phát |

Tổng: ignored 60 = 17 rotation không role + 21 translation không phải
Hips + 22 scale. Used 6 = 5 rotation có role + 1 Hips position — nhưng
Neck (trong 5) không ra output, nên output thực chỉ từ 5 channel → 10 track.

## 3. Nguyên nhân gốc (2 lớp)

1. **Tên xương Blender không khớp alias exact-match.** `sourceBoneToRole()`
   trong `js/mocap-import.js` chỉ so khớp chính xác với alias trong
   `js/mapping.js` (kiểu Mixamo `LeftArm`, Standard64 `upper_arm.L`).
   Tên kiểu Blender/Rigify `UpperArm.L`, `UpperLeg.L`, `Shoulder.L`,
   `Foot.L`… không khớp cái nào — kể cả `Shoulder.L` vs alias
   `shoulder.L` (khác hoa/thường). Kết quả: 17/22 khớp rotation bị
   `unmapped-bone`, trong đó có vung tay 28° và vung đùi 44°.
   (Đường BVH đã có fuzzy matching trong `js/mocap-bvh.js`; đường
   FBX/GLB cố tình giữ exact-match — đó chính là chỗ rớt.)
2. **Record không giữ channel gốc.** `convertAnimation()` chỉ trả
   `tracks` đã convert (dạng role-key 7-key), và UI đếm `c.tracks.length`.
   66 channel gốc biến mất khỏi record nên không có cách nào đếm đúng
   hay liệt kê — và track bị rớt cũng mất dấu lặng lẽ.

## 4. Cách sửa

### 4.1. Sửa tận gốc: `sourceBoneToRole()` (`js/mocap-import.js`)

Thêm fallback SAU exact-match (exact luôn thắng, Mixamo không đổi):
- chuẩn hoá tên (lowercase, bỏ ký tự phân cách) rồi so với alias đã
  chuẩn hoá: `UpperArm.L` → khớp `upper_arm.L`, `Shoulder.L` →
  `shoulder.L`, `Foot.L` → `foot.L`, `Hand.L` → `hand.L`;
- 2 tiền tố Rigify không có alias: `UpperLeg.L/R` → `thighL/R`,
  `LowerLeg.L/R` → `calfL/R` (`LowerArm.L` đã khớp qua chuẩn hoá
  vì alias `foreArmL` có `lowerarm_l`).

Kết quả trên Walk thật: used 6 → **22**, ignored 60 → **44**,
converted 10 → **22** (hips 3 + armL 3 + armR 3 + legL 3 + legR 3 +
head 3 + spine-chain 3 + hips-y 1), `mappedRoles` 4 → 8,
`unmappedSourceBones` 17 → chỉ còn `Root`.

⚠️ Hạn chế còn lại (ghi rõ, không giấu): mô hình phát 7-key KHÔNG có
key cho neck/shoulder/foreArm/hand/calf/foot/toe — LowerLeg 20,8°,
Foot 20,2°, LowerArm 2,9° vẫn không phát được (đúng thiết kế đã ghi
trong header file). Khác trước ở chỗ: giờ chúng được **liệt kê kèm biên
độ + lý do** trong `sourceChannels` thay vì mất dấu. Và `autoMap()` ở
`js/mapping.js` (file cấm sửa) vẫn exact-match nên `sourceMapping`
vẫn báo thấp (5/23) trong khi convert đã map đúng — cần thêm alias ở
`mapping.js` (phạm vi builder khác) mới đồng bộ.

### 4.2. Đếm đúng: `sourceChannelCount` + `sourceChannels`

`convertAnimation()` ghi thêm, NGAY LÚC IMPORT, từ channel đã
normalize (trước convert):
- `sourceChannelCount`: tổng channel trong file (= `tracks.length`).
- `sourceChannels[]`: mỗi channel `{bone, type, keyframes, amplitude,
  amplitudeUnit, status, reason}` — `type`: rotation/translation/scale;
  `amplitude`: rotation = độ lệch góc lớn nhất so với key đầu (°),
  translation = độ dời lớn nhất (mm), scale = max |s−1|;
  `status`: `converted`/`dropped`; `reason`: `playback-key`,
  `unmapped-bone`, `no-playback-key`, `scale-not-animated`,
  `only-hips-position-played`, `duplicate-hips-position`,
  `duplicate-role-bone`, `track-single-keyframe`, `invalid-track`,
  `unsupported-property`.
- `stats.convertedTracks`: số track convert ra (để đối chiếu).

Logic convert/phát/xuất KHÔNG đổi: `tracks` (role-key) giữ nguyên
hình dạng và thứ tự; chỉ thêm field mới vào record.

### 4.3. UI: số đúng + bảng liệt kê track

- `js/app.js` ~dòng 295: meta mocap dùng
  `c.sourceChannelCount ?? c.tracks.length` → Walk hiện **66 track**.
- `tools/animation.html`: thêm `#track-table-wrap` (ẩn mặc định) ngay
  sau `#clip-cards`, trong cột main (đủ rộng), bọc bảng trong div
  `overflow-x:auto`, bảng `min-width:520px` — không tràn ở 390px.
- `js/app.js`: thêm `renderTrackTable()` — gọi cuối
  `renderMocapLibrary()` (chạy sau mọi lần chọn/preview). Bảng chỉ
  hiện khi clip đang chọn (preview, hoặc 1 clip mocap được tick) là
  clip mocap có `sourceChannels`; mỗi dòng: xương (bỏ prefix
  `mixamorig:`), loại, số keyframe, biên độ (°/mm), trạng thái
  (Đã phát / Không phát + lý do). Dùng `textContent` (tên xương từ
  file không đi qua `innerHTML`).
- `js/i18n.js`: CHỈ THÊM key `mocap.trackTable.*` trong khối ghi rõ
  `BOSS1-WALK-FIX` ở cuối dict `vi` và `en`; không đổi key cũ.

## 5. Số đo sau sửa (file thật, đối chiếu file-vs-trang)

| File | Channel trong file (đọc độc lập) | Trang hiện (sau sửa) | Convert ra |
|---|---|---|---|
| boss1 Walk GLB (66 ch, 42 key, 1,37 s) | **66** (GLB channels) | **66 track** (`sourceChannelCount`) | 22 track |
| Mixamo FBX `nhanvat2_1_mixamo_202228-28230600.fbx` | **35** (THREE FBXLoader r160: 34 quaternion + 1 position) | **35 track** | xem ghi chú¹ |
| CMU BVH `02_01.bvh` | **32** (31 rotation + 1 root position; 96 scalar `CHANNELS` values trong 32 track đó) | **32 track** (`sourceChannelCount`) | 22 track |

¹ Mixamo FBX này chỉ có 1 take `mixamo.com` dài 0,03 s (pose gần như
tĩnh, mỗi track ~1–2 key) nên phần lớn track rơi vào
`track-single-keyframe` và clip `mappable: false` — đó là tính chất
của file, không phải lỗi đếm: số channel hiển thị vẫn đúng 35.
Đối chiếu chạy bằng probe Node
(`~/workspace/.shot-boss1-walk/fbxcheck/check.mjs` dùng đúng
FBXLoader three r160 như trang) + `test/test-mocap-track-count.js`.

## 6. Kiểm

- `node --check js/mocap-import.js js/app.js js/i18n.js` — pass.
- `node test/test-mocap-track-count.js` — PASS 100% (xem báo cáo).
- Test mocap/clip cũ chạy lại, số trước/sau — xem báo cáo.
- Kiểm tra bằng trình duyệt thật ở 4 cỡ 390/768/1280/1919 (bảng không
  tràn/không chồng nút) — CHƯA làm được ở vòng này (subagent không có
  live browser); cần parent/coordinator kiểm bằng browser.
