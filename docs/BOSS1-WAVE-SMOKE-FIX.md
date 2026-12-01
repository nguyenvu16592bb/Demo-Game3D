# BOSS1 — Lỗi Wave "?" ở bước kiểm thử Auto Rig (BOSS1-SMOKE-FIX)

Ngày: 2026-12-01. Repo: nguyenvu16592bb/Demo-Game3D (main). **Không đẩy GitHub** (chỉ sửa local).

## 1. Triệu chứng (ảnh điện thoại thật của user, 2026-12-01 07:28, trang animation.html live)

User bấm Auto Rig trên `boss1_rigged_14clips_17_fz18.glb`, kết quả tốt:

> "Hoàn tất: Auto Rig xong: 64 xương THREE thật đã bind, Test Rig 88/100,
> mapping 23/23 roles mapped (100%)"

nhưng hộp đỏ bên dưới ghi:

> "Clip Wave: xương ? xoay tới ?° — đỉnh mes..." (bị cắt), thanh đỏ 83%,
> chữ "Dừng sau 4 s", nút Hủy.

Rig không hỏng — lỗi ở bước **kiểm thử Wave** (bước smoke, bước 10/12 → 83%).

## 2. Tái hiện + error thật

Tái hiện bằng headless Chromium + server local
(`~/workspace/fix-boss1-walk-test/smoke/probe-autorig-boss1.mjs`).

### Tái hiện lần 2 — user báo lại trên PC, 2026-12-01 10:02 (site live chưa sửa)

Chip xanh: `boss1_rigged_14clips.glb · 64 joints · 1 skinned mesh`.
Dòng trạng thái y hệt lần 1: "Hoàn tất: Auto Rig xong: 64 xương THREE
thật đã bind, Test Rig 88/100, mapping 23/23 roles mapped (100%).
Sẵn sàng chọn clip + Retarget." Hộp đỏ ngay dưới: "Clip Wave: xương ?
xoay tới ?° — ... 83%", thanh đỏ 83%, **"Dừng sau 765 ms"**, nút Hủy.

Chỉ khác lần 1 (điện thoại 07:28, "Dừng sau 4 s") ở thời gian đếm
dừng: 765 ms trên PC vs 4 s trên điện thoại. Bước smoke lỗi rất nhanh,
không phải do chờ lâu/timeout — khớp với nguyên nhân §3: lỗi ném đồng
bộ ngay lúc tra tên xương (`measureBoneRotation` ném ở dòng tìm xương),
không có chờ đợi nào trong đường lỗi đó. Rig tốt cả 2 lần (88/100,
23/23) — chỉ bước kiểm Wave tự lỗi rồi hiển thị "?" + kết luận sai.
(Lưu ý: lần 2 báo trên site live vẫn chạy code cũ — bản sửa này chỉ ở
local, chưa đẩy GitHub nên user vẫn thấy lỗi; sau khi đẩy, kiểm lại
đúng kịch bản này trên live.)

### Tái hiện ở local (trước sửa)

- **Chỉ nhập boss1 rồi bấm Auto Rig:** smoke PASS — `bone UpperArmR,
  peak 120°, maxDisp 0.968 m, 2000/2000 đỉnh`, Test Rig 66/100,
  mapping 21/23. Không tái hiện được lỗi.
- **Đúng chuỗi trên điện thoại — bấm "Tạo bộ xương & Skin" TRƯỚC rồi mới
  bấm Auto Rig** (`GEN_RIG_FIRST=1`): tái hiện **y hệt** ảnh user, kể cả
  từng con số (64 xương, Test Rig 88/100, mapping 23/23):

  `report.smoke.error` thật (đọc từ `window.__autoRig.getReport()`):

  > **`measureBoneRotation: bone UpperArm_R not found`**
  > (ném tại `js/auto-rig.js:292`, trong `measureBoneRotation`)

  Bước smoke khi đó: `Clip Wave: xương ? xoay tới ?° — đỉnh mesh dịch tối
  đa 0.000 m, 0/0 đỉnh cử động — mesh không cử động.` — giống hệt ảnh user.

## 3. Nguyên nhân gốc — (b): tên xương đã map khác tên xương thật

`onGenerateRig` ("Tạo bộ xương & Skin", `js/app.js:2133`, **không sửa file
này**) thay `state.character.bones` bằng 64 tên rig **ảo** vừa sinh
(`UpperArm_R`, có gạch dưới) và đặt `skinnedMeshes: 1`, trong khi
skeleton THREE thật trong `characterObj` vẫn là 22 xương **import**
(`UpperArmR`, không gạch dưới) — nút này tự ghi chú rig của nó là
"virtual (no THREE bones)".

Auto Rig sau đó:

1. `imported = skinnedMeshes(1) > 0 && bones.length(64) >= 15` → `true`
   → nhánh **giữ xương import**: `joints` thu thập từ skeleton thật
   (22 xương `UpperArmR`…), `state.generatedRig = null`.
2. Nhưng bước mapping dùng `state.character.bones` (64 tên ảo) →
   `mapping.map.upperArmR = 'UpperArm_R'`, mapping 23/23.
3. Smoke: `measurePlaybackDisplacement` → `measureBoneRotation(...,
   'UpperArm_R', 'z', 120)` → skeleton không có xương đó → **ném lỗi**.
4. `catch` chỉ lưu lỗi vào `report.smoke.error`; UI không hiện lỗi thật
   mà in `?` + kết luận sai "mesh không cử động".

Các giả thuyết khác đã loại trừ bằng tái hiện:

- (a) `getClip` null vì `packs.json` không tải: **không phải** —
  `packs.js` import JSON tĩnh (`import packsData from '../data/packs.json'
  with { type: 'json' }`); nếu file này lỗi thì cả module/app chết từ
  đầu, user đã không chạy được tới bước smoke. Clip `basic_wave` có đủ
  trong `data/packs.json` (kind `wave`, `KIND_TRACKS.wave` đỉnh 120°).
- (c) "no bound skeleton": **không phải** — skeleton thật tồn tại suốt
  (1 skinned mesh, 22 xương); lỗi là tên xương, không phải thiếu skeleton.
- (d) `skinnedVertexWorld` ném lỗi: **không phải** — hàm này không được
  gọi tới vì `measureBoneRotation` ném ngay ở bước tìm xương.

Cùng một gốc rễ còn làm hỏng bước **verify** ở nhánh generate (rig mới
sinh): verify đọc `state.mapping?.map?.upperArmR` — map cũ từ lúc load
file (`UpperArmR`) — trong khi skeleton mới bind dùng tên generated
(`UpperArm_R`, hoặc `RightArm` ở basic35) → verify ném "bone UpperArmR
not found" và pipeline dừng với kết luận sai "DA KHÔNG DÍNH XƯƠNG"
(trước sửa: chạy `FORCE_GENERATE=1` dừng ở verify, `reason:
'skin-not-following'`, dù bind 64 xương hợp lệ).

## 4. Sửa (chỉ `js/auto-rig.js` + test mới + docs này)

| Chỗ | Sửa |
|---|---|
| `measurePlaybackDisplacement` (~dòng 339) | Đường lỗi **ném lỗi rõ ràng** thay vì im lặng: clip null/không track → `measurePlaybackDisplacement: không có clip để kiểm thử (clip null hoặc không có track)`; vai trò chưa map → `... vai trò upperArmR (track armR.z, đỉnh 120°) chưa map được xương nào — kiểm thử Wave không chạy được`. Chỉ clip thật sự không có track xoay mới trả shape 0 (UI ghi `skip`). |
| Bước mapping trong `runAutoRigPipeline` (~dòng 1306) | Rig import thì map theo **`joints` thu từ skeleton thật** (`joints.map(j => j.name)`), không theo `state.character.bones` (có thể là tên ảo). `state.character.bones` được sửa lại thành đúng 22 tên thật ngay sau đó. |
| Bước smoke (~dòng 1338) | Guard clip null (`Không tìm thấy clip basic_wave trong pack basic-states-12 — kiểm thử Wave không chạy được.`). UI 3 nhánh, **không bao giờ in `?`**: có `smoke.error` → `fail` + `Kiểm thử Wave lỗi: <message> — chưa kết luận được da có cử động hay không (lỗi ở phép kiểm, không phải ở rig).`; không có track xoay → `skip` + ghi rõ bỏ qua, không phải lỗi da; đo được → tên xương + số độ + số đỉnh thật. |
| Bước verify (~dòng 1193–1215) | `armBone` lấy từ map của **rig vừa sinh** (`autoMap(state.generatedRig.joints…)`) trước, rồi mới tới map cũ/`UpperArm_R`. Khi phép đo lỗi thì detail ghi `Kiểm chứng da lỗi: <message> — chưa kết luận được…`, không kết luận "DA KHÔNG DÍNH XƯƠNG". |
| `test/test-auto-rig-smoke.js` (mới) + `test/three-resolve-hook.mjs` (mới, hook resolve `three` cho node) | 20 checks, xem §5. |

Grep lại toàn bộ `js/auto-rig.js`: không còn `|| '?'` nào trong code
(chỉ còn chữ `?` trong comment mô tả lỗi cũ). Không chạm `js/app.js`,
`js/mapping.js`, `js/packs.js`, `tools/animation.html`, hay file của các
nhóm khác.

Hệ quả đúng đắn (không phải regression): sau sửa, chuỗi gen-rig-trước
báo **"22 xương THREE thật đã bind, mapping 21/23 (91%)"** thay vì
"64 xương / 23/23" — vì chỉ có 22 xương THREE thật được bind; 64 là tên
rig ảo chưa từng thành xương. Test Rig vẫn 88/100 như trước.

## 5. Kiểm thử

### Node — `test/test-auto-rig-smoke.js` (mới)

Rig giả bằng three r160 thật (chuỗi xương `Root→…→UpperArm_R→ForeArm_R`,
box 24 đỉnh skin 100% vào `UpperArm_R`) + clip wave thật từ
`data/packs.json`. **20 PASS / 0 FAIL:**

- Happy: `bone UpperArm_R`, `peak 120°`, `track armR.z`,
  `maxDisp 0.883 m` (= 2·0,51·sin 60°, đúng hình học — bản đầu đo 3,098 m
  là sai do bind khi `matrixWorld` còn stale; đã sửa test bind sau
  `updateMatrixWorld`), `affected 24/24`, `restoreErr 0`.
- Lỗi đều ném message rõ, không `?`: clip null, clip không track,
  vai trò chưa map (`vai trò upperArmR … chưa map được xương nào`),
  xương không có (`bone UpperArm_R_MISSING not found`), không skeleton
  (`no bound skeleton`).
- Clip chỉ có track `hips` đơn vị `m` → trả shape 0, không ném (UI: skip).
- Hygiene: không còn `|| '?'`; bước smoke có chuỗi `Kiểm thử Wave lỗi:`.

### Trình duyệt thật (headless Chromium, server local)

| Chạy | Trước sửa | Sau sửa |
|---|---|---|
| boss1 trực tiếp | smoke ok: UpperArmR, 120°, 0.968 m, 2000/2000 | smoke ok: **UpperArmR, 120°, 0.968 m, 2000/2000** (không đổi — không regression), Test Rig 66/100, mapping 21/23 |
| boss1 gen-rig-trước (= chuỗi trên điện thoại) | smoke **FAIL**: `bone UpperArm_R not found`, UI `xương ? xoay tới ?°`, 83% đỏ | smoke **ok**: **UpperArmR, 120°, 0.801 m, 2000/2000**, thanh xanh 100%, done "22 xương… Test Rig 88/100, mapping 21/23 (91%)" |
| boss1 ép nhánh generate (`FORCE_GENERATE=1`) | dừng ở verify: `bone UpperArmR not found`, `skin-not-following` | verify **ok**: UpperArm_R 30°, 0.325 m, 2000/2000 "da dính xương"; smoke **ok**: **UpperArm_R, 120°, 0.589 m, 1830/1830**, Test Rig 82/100, mapping 23/23, done 64 xương (đúng — rig sinh thật sự đã bind) |
| nhanvat2_Rigged.glb trực tiếp | — | smoke **ok**: **RightArm, 120°, 0.455 m, 2000/2000**, Test Rig 75/100, mapping 19/23 (83%), 21 xương |
| nhanvat2 gen-rig-trước | — | giống hệt trực tiếp (RightArm, 120°, 0.455 m, 2000/2000) — vì "Tạo bộ xương & Skin" **từ chối** trên nv2 (neck check FAIL: "Skeleton not usable: Neck has no surrounding geometry", `rigStatus NOT_USABLE`, bones giữ 21), nên chuỗi này trên nv2 thực chất bằng chuỗi trực tiếp; đã kiểm riêng bằng `genrig-check.mjs` |

Ảnh tự xem (đã xem bằng mắt):

- Trước: `~/workspace/fix-boss1-walk-test/smoke/boss1-genrig-first-before.png`
  — hộp đỏ `Clip Wave: xương ? xoay tới ?°`, thanh đỏ 83%, đúng như ảnh user.
- Sau: `~/workspace/fix-boss1-walk-test/smoke/boss1-genrig-first-after.png`
  — thanh xanh "Hoàn tất 100%", `Hoàn tất: Auto Rig xong: 22 xương THREE
  thật đã bind, Test Rig 88/100, mapping 21/23 roles mapped (91%)`,
  không còn hộp đỏ/`?`.
- Sau (nv2): `~/workspace/fix-boss1-walk-test/smoke/nv2-after.png` — thanh
  xanh 100%, `Hoàn tất: Auto Rig xong: 21 xương THREE thật đã bind,
  Test Rig 75/100, mapping 19/23 roles mapped (83%)`, không hộp đỏ/`?`.
  (Chi tiết smoke từng lần chạy nằm trong JSON báo cáo, đã đọc: nv2
  RightArm 120°, 0.455 m, 2000/2000.)
- Toàn bộ JSON báo cáo + ảnh ở `~/workspace/fix-boss1-walk-test/smoke/`
  (`boss1-*-report.json`, `nv2-*-report.json`, `*.png`).

### Full suite

Chạy `~/workspace/animation-redesign-test/run-full-suite.sh` sau sửa
(baseline 8.341 PASS / 3 FAIL — 3 FAIL i18n có sẵn). Hai lần chạy
nguyên vẹn đều bị **runtime restart giết giữa chừng** (lần 1 tới ~60%
mất output vì pipe `tail` đệm; lần 2 dừng ở 24/133 file, log còn lại
`full-suite-after.log`) nên chạy **theo lát** (script
`~/workspace/fix-boss1-walk-test/smoke/run-suite-slice.sh`, cùng cách
đếm dòng tổng kết như runner, cộng dồn khử trùng theo tên file vào
`full-suite-chunks.log`): 1–20, 21–40, 41–60, 61–80, 81–100 (kẹt ở
`test-mocap-video.js` — test nặng số, CPU đói dưới load 30 — tách ra
chạy sau, xong 15/0), 93–100, 101–136, + 9 file builder khác thêm vào
giữa lúc chạy. **Tổng cuối: 143 file, 10.193 PASS / 3 FAIL** — 3 FAIL
duy nhất vẫn là `test-i18n.js` 45/3 có sẵn; suite mới
`test-auto-rig-smoke.js` **20/0**, không suite cũ nào hỏng. Hai file
0/0 (không có dòng tổng kết nên runner tính 0/0, không tính fail):
`test-round5-schema.js` (thoát 0, không in gì — có sẵn) và
`test-accurig-speed.js` (**mới, hỏng: không load được** —
`SyntaxError: ... does not provide an export named
'requestBoneHeatCancel'` — test mới của builder khác (tạo 03:07) đòi
export mà `js/auto-weights.js` (sửa 03:03, builder khác) không có;
không phải do vòng này, đã ghi để coordinator chuyển cho chủ quản
AccuRIG). Lưu ý: số file test tăng 133 → 143 trong lúc chạy vì các
builder khác thêm file mới; `test-autorig-calibration.js` fail 1 lần
(100/1) trong lần chạy suite nhưng **chạy lẻ lại 102/0** — flake do
file bị sửa giữa lúc chạy (đã ghi nhận trước đây), không liên quan
vòng này (test đó không import `auto-rig.js`).

Các test auto-rig cũ chạy lẻ sau sửa: `test-auto-rig.js` 34/0,
`test-autorig-pipeline.js` 37/0, `test-autorig-verify.js` 38/0.

## 6. Giới hạn còn lại

- **Gốc rễ nằm ở `app.js:onGenerateRig`** (thay `state.character.bones`
  bằng tên rig ảo nhưng không bind xương thật) — ngoài phạm vi file được
  sửa của vòng này nên chỉ sửa phía Auto Rig (dùng tên skeleton thật).
  Nếu vòng khác sửa `onGenerateRig` để không thay `bones` khi rig còn
  ảo, thì nhánh mapping này vẫn đúng (fallback `state.character.bones`
  chỉ dùng khi không thu được `joints`).
- Test Rig 88/100 ở chuỗi gen-rig-trước được đo trên đầu vào chứa tên
  rig ảo (do `collectTestRigInput` ở `app.js` đọc `state.character`),
  nên con số 88 đó đo không đúng skeleton thật; không thuộc phạm vi
  vòng này (cần sửa ở `app.js`, đã ghi nhận để coordinator quyết).
- `maxDisp` smoke dao động giữa các lần chạy (0,968 m trực tiếp vs
  0,801 m sau gen-rig-trước) do tư thế nghỉ của xương khác nhau sau các
  bước Test Rig/Auto Gen; cả hai đều là số đo thật, `affected 2000/2000`,
  `restoreErr ~0`.
- Chưa kiểm trên điện thoại thật — chỉ headless Chromium local (mạng
  local, không tái hiện được mạng 1,30 K/s trên điện thoại user, nhưng
  nguyên nhân đã xác định là tên xương, không phải mạng).
