# BOSS1-WALK-FIX, lỗi 8: nghi vấn retarget bỏ track

Ngày kiểm: 2026-12-01. File thật: `~/workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb`
(Walk: 66 channel, 42 keyframe, 1,37 s; vai 28°, đùi 44° — đo bằng biên độ
quaternion so với keyframe đầu, như `trackAmplitude` trong `js/mocap-import.js`).

## Kết luận (1 dòng)

**Retarget KHÔNG bỏ track.** Bước Generate Retarget / Accept & Apply không
dựng clip mới, không lặp qua track nguồn, không dùng snapshot mapping cũ —
nó chỉ trả về trạng thái + lật cờ `appliedClipIds`. Clip được phát sau khi
apply CHÍNH LÀ bản ghi import (identity), giữ đủ 22 track convert với vai
28° / đùi 44°. **Không sửa code retarget.** Nguyên nhân "đứng yên" ở lần
kiểm live 2026-12-01 07:42 là code live CŨ (head 237fba8c: convert chỉ 10
track + phát lại cũ) — cả hai đã được sửa ở lỗi 2 / lỗi 3 trước vòng này.

## 1. Bảng luồng retarget (track nguồn → map → track đích)

| Bước | File: dòng | Vào | Ra | Track bị bỏ? |
|---|---|---|---|---|
| Import / convert | `js/mocap-import.js` `convertAnimation` | 66 channel GLB (22 rotation + 22 translation + 22 scale) | 22 track convert (7 key × 3 trục + hips-y), `sourceChannelCount` = 66, `sourceChannels` liệt kê đủ 66 | Có — THEO THIẾT KẾ 7-key (xem §3). Không phải bước retarget. |
| Mapping hiện tại | `js/app.js:2002` `autoMap(stats.bones)` | 22 xương boss1 | 21/23, coverage 0,913; chưa map: `spine2`, `upperChest` (Medium) | — |
| Generate Retarget | `js/app.js:4631` `onGenerateRetarget` → `js/retarget.js` `generateRetarget` | clip id + `retargetOpts()` (`state.mapping` HIỆN TẠI, `retargetMapping()`) | `{clipId, status, notes}` — **không có trường clip/track** (grep: 0 lần "track" trong `js/retarget.js`; 0 lần "tracks" trong `onGenerateRetarget` + `onApplySelected`) | **0 — hàm không chạm track** |
| Accept & Apply | `js/app.js:4659` `onApplySelected` → `applySelected` | `state.retargetResults` + `reviewConfirmed` | Chỉ `state.appliedClipIds` / `acceptedClipIds` (Set id) | **0 — chỉ lật cờ** |
| Resolve clip phát | `js/app.js:185` `resolveClip` | clip id | `{clip: m, procClip: m}` — **identity, không copy** | **0** |
| Bone map lúc phát | `js/app.js` `boneMapForPlayback()` | `state.mapping.map` HIỆN TẠI (+ fallback chuẩn hóa tên: `UpperArm.L` → `UpperArmL` vì tên xương live đã mất dấu `.`) | 7 key → 7 xương thật trong skin | 0 — `diagnosePlayback` coverage 1,0 |
| Play wrapper | `tools/animation.html` inline (quad-guard) → `js/ba-real.js` `adaptClipToRig` + `js/clip-tracks.js` `addKneeBendTracks` | clip 22 track + trục tay đo thật | clip mới 22 track, `_armAdapted: true`; trục tay boss1: fwd=z, out=x (tay buông, trục sagittal là local z) | **0** — x↔z hoán đổi, biên độ giữ nguyên; 0 va chạm (bone,axis); `addKneeBendTracks` no-op với kind `mocap` |
| Tick phát | `js/viewer.js:379` `play` / `tick` | clip đã adapt + boneMap | `bone.rotation[axis] = base + delta` từng track | 0 — diag 22/22 played, 0 skipped |

**Snapshot cũ `c.mappedRoles`:** chỉ dùng làm fallback ở thẻ thư viện
(`js/app.js:439-444`, khi chưa có `state.mapping`) và khởi tạo clip
locomotion. Mọi đường retarget / generate / apply / phát đều đọc
`state.mapping` hiện tại. Đã kiểm bằng test: cùng 1 clip mang snapshot
5 role + mapping hiện tại 21/23 → REVIEW; snapshot 21 role + mapping hiện
tại 5/23 → FAIL. Snapshot không cứu được mapping hiện tại xấu, cũng không
kéo tụt mapping hiện tại tốt.

## 2. Số đo Node (file thật, `test/test-retarget-tracks.js` — 25/25 PASS)

| Đo | Số |
|---|---|
| File → import | 66 channel → `sourceChannelCount` 66 → 22 track convert, 42 frame, 1,37 s |
| Mapping autoMap | 21/23, coverage 0,913; chưa map `spine2`, `upperChest` (Medium, không High) |
| Generate 21/23 | REVIEW ("Mapping coverage 91% < 95%") |
| Apply REVIEW, chưa confirm | blocked 1, applied 0 |
| Apply REVIEW, đã confirm | applied 1 (`mocap-boss1-rigged-14clips-smoothed-walk`), blocked 0 |
| Generate mapping cũ 5/23 | FAIL ("Mapping coverage 22% < 80%"), apply (kể cả đã confirm) blocked — không im lặng áp clip đã lột track |
| Generate không rig / Test Rig 55 chưa accept | FAIL / BLOCKED; Test Rig 55 đã accept → REVIEW |
| Clip sau generate+apply | **=== bản ghi import (identity), vẫn 22 track / 66 channel** |
| Biên độ sau apply | armL 28,0° · armR 28,0° · legL 44,0° · legR 44,0° · hips 6,0° · spine 1,0° · head 0,0° |
| BoneMap 7 key → tên xương skin | đủ 7/7 (`Hips`, `Spine`, `UpperArm.L`, `UpperArm.R`, `UpperLeg.L`, `UpperLeg.R`, `Head`); `diagnosePlayback` 22/22 played, 0 skipped, coverage 1,0 |
| Trục tay đo từ rest pose GLB | armL fwd=z/sign −1, out=x/+1 · armR fwd=z/+1, out=x/+1 · foreArm fwd=x/−1 |
| Sau `adaptClipToRig` | 22 → 22 track, input không bị mutate; 0 va chạm (bone,axis); biên độ armL 28,0° · armR 27,8° · legL/R 44,0°; diag 22/22, coverage 1,0 |
| Per-axis (giải thích số 28°) | Convert: arm x 15,5° / y 17,8° / z 15,1° (28° là độ lệch quaternion 3D tổng hợp, không phải 1 trục); leg x 44,0° / y 0,6° / z 0,5°. Sau adapt: x↔z hoán đổi, các range giữ nguyên |

## 3. Track nào thực sự mất — và mất ở đâu (không phải retarget)

Mô hình phát chỉ có 7 key (`hips/spine/armL/armR/legL/legR/head`).
Ở bước **import** (đã có từ trước, theo thiết kế, có ghi trong
`sourceChannels` — không im lặng):

- `LowerLeg.L/R` (gối, 20,8°) + `Foot.L/R` (20,2°) + `LowerArm.L/R`
  (khuỷu, ~2,9°) + `Shoulder`, `Hand`, `Toe`: `dropped / no-playback-key`.
- Vì vậy khuỷu/gối lúc phát gần như thẳng (đo trình duyệt: khuỷu dao động
  0,3–0,5°, gối 0,3–0,5° quanh ~160°/~171°). Đây là **giới hạn của mô hình
  7-key**, không phải lỗi retarget; muốn khuỷu/gối cong phải thêm key phát
  (việc riêng, ngoài vòng này).

## 4. Số đo trình duyệt thật (headless Chromium + server local, code hiện tại)

Luồng bấm thật: nhập nhân vật → Test Rig → nhập mocap (cùng file) → chọn
Walk → Generate Retarget → Accept & Apply (dialog review) → ▶ phát Walk.

| Đo | Số |
|---|---|
| Nhập nhân vật | 22 joints, 1 skinned mesh, `rigUsable: true`, mapping 21/23, coverage 0,913 |
| Test Rig | 76/100 PASSED (lần chạy trước đó: 66/100 — điểm Test Rig dao động giữa các lần chạy, xem §5) |
| Nhập mocap | 14 clip; Walk `sourceChannelCount` 66, 22 track convert, 42 frame, 1,3667 s; thẻ ghi "Map: 21/23 role (…) · Chưa map: spine2, upperChest" |
| Generate / Apply | REVIEW (coverage 91% < 95%) → dialog review mở → confirm → `appliedClipIds` = [`mocap-boss1-rigged-14clips-smoothed-walk`] |
| Clip đang phát | 22 track, `kind: mocap`, `_armAdapted: true`, `diag` 22/22 played, 0 skipped, coverage 1,0; `__quadGuard.lastPlay.adapted: true` |
| Cổ tay phải (free-run 12 s) | x 0,183 m (lần chạy 2); qua 4 pha: x 0,194 m, y 0,094 m, z 0,073 m → **tay vung thật, ≥ 0,15 m như yêu cầu** |
| Cổ tay trái (free-run) | x 0,021 m, z 0,074 m (cửa sổ mẫu chỉ bao nửa chu kỳ; xem §5) |
| Sải chân (bàn chân z) | 0,251 m (cả 2 lần chạy) |
| Góc xương tay/chân | arm rz range 14,1–15,5° (= đúng range trục z 15,5° sau adapt, không thiếu); leg rx range 40,4–43,9° (≈ 44° đủ) |
| Khuỷu / gối | khuỷu ~159,5–160,2° (dao động 0,3–0,5°), gối ~171,1–172,0° (dao động 0,3–0,5°) — thẳng, do §3 |
| RBD guard lúc phát | `maxDev: 0`, `joints: []` — "khớp lệch lớn nhất 0.0°" lần này nghĩa là **không biến dạng trong khi đang chuyển động thật**, khác với lần live cũ (0,0° + đứng yên ở bind pose) |
| Tốc độ phát headless | 12 s tường → 0,42–0,82 s clip (~3,5–6,8% tốc độ thật) — máy headless chậm, đã biết ở lỗi 3; không phải đứng yên |

Ảnh đã tự xem: `~/workspace/fix-boss1-walk-test/retarget/retarget-walk-u0.png`,
`retarget-walk-u025.png`, `retarget-walk-u05.png`, `retarget-walk-u075.png`
+ ảnh so sánh phóng to `retarget-walk-compare-u05-u075.png` (u≈0,10 vs
u≈0,97: chân trước/sau đổi chỗ, tay đổi vị trí — nhân vật đang bước, không
đứng yên). Lưu ý: u thực tế lúc chụp lệch khỏi u danh nghĩa (headless tick
~150–300 ms) — số u thực ghi trong `probe-browser.json`.

## 5. Giới hạn còn lại / ghi chú

- **Không sửa code** trong vòng này (không có bug retarget để sửa). File
  mới: `test/test-retarget-tracks.js` (+ `.json`), doc này, bằng chứng ở
  `~/workspace/fix-boss1-walk-test/retarget/` (`probe-retarget-node.mjs`,
  `probe-retarget-browser.mjs`, `probe-node.json`, `probe-browser.json`, 4
  PNG + 1 ảnh so sánh). Không đẩy GitHub.
- Test Rig cho 66/100 ở lần chạy 1 và 76/100 ở lần chạy 2/3 trên cùng file
  — điểm dao động giữa các lần chạy (chưa chẩn đoán; không thuộc vòng này,
  nhưng ảnh hưởng đường đi: 66 cần bấm "Vẫn chấp nhận", 76 thì pass luôn).
- Tên xương live đã mất dấu `.` (`UpperArmL` thay vì `UpperArm.L`) trong
  khi `mapping.map` vẫn giữ tên dotted — phát vẫn đúng nhờ fallback chuẩn
  hóa tên ở `boneMapForPlayback()` (đã có từ lỗi trước).
- Tay vung đo được chủ yếu theo x (lateral, 0,19 m) + z (0,07 m): đó là
  chuyển động gốc của file sau khi adapt (trục frontal nguồn cũng ~15°),
  không phải adapt làm lệch hướng.
- Khuỷu/gối thẳng là giới hạn 7-key (§3), không phải retarget bỏ track.

## 6. Test chạy

`test/test-retarget-tracks.js` **25 PASS / 0 FAIL** (mới). Chạy lại test cũ
(trước = sau, không đổi code): `test-mocap-track-count` 33/0,
`test-mocap-import` 48/0, `test-fbx-retarget` 137/0,
`test-playback-loop` 34/0, `test-mapping-normalize` 48/0.
