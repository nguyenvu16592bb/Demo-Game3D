# Auto Rig Pro Gen AI — rig KHÔNG đoán xương

> Doc tổng của hạng mục. Khung doc do điều phối viên tạo trước (2026-12-01 ~01:05);
> builder trang (tools/autorig-genai.html) sẽ MỞ RỘNG doc này, không ghi đè.

## §1. Định nghĩa AUTO — 1 nút, tự động hoàn toàn

Chữ AUTO trong "Auto Rig Pro Gen AI" nghĩa là **TỰ ĐỘNG HOÀN TOÀN**:

- **1 nút bấm, chạy hết từ đầu tới cuối, KHÔNG có bước tay nào ở giữa.** Luồng:
  nhập file → đo landmark → đặt xương → sửa trục tay → vòng lặp kiểm/sửa
  (đo → đặt → kiểm → sửa → đo lại, lặp tới khi cổng pass) → sinh clip
  (Catmull-Rom + bake từng frame + secondary motion) → kiểm biến dạng →
  xuất GLB.
- **Không chờ user bấm từng bước, không chờ user chọn sửa cái gì.**
  Cài đặt trước khi chạy (profile, fps) thì chọn 1 lần trước khi bấm nút —
  không tính là bước tay giữa chừng.
- **Trên giao diện lúc chạy chỉ hiện: % + tên bước đang chạy + nút Hủy thật.**
- **Bước nào engine tự sửa không được thì BÁO THẬT đúng bước đó + DỪNG LẠI
  ở đó** — không giả vờ xong, không tự bịa kết quả.

## §2. Nguyên tắc đo — không đoán xương

- "Không đoán xương" = **đo landmark thật từ hình học mesh rồi mới đặt xương**
  (cổ = mặt cắt hẹp nhất dưới đầu, vai = điểm gắn tay, hông = điểm tách 2 chân,
  khuỷu/gối = giữa đoạn chi + phát hiện gập, cổ tay/cổ chân, đỉnh/đáy đầu,
  chuỗi cột sống). Tỉ lệ chiều cao chỉ là fallback khi không đo được landmark,
  và fallback phải BÁO RÕ là "đoán" kèm độ tin cậy, không được im lặng.
- "Cách của auto claw" = kiểu agent: đo → đặt → kiểm → sửa → đo lại,
  lặp tới khi cổng pass. **KHÔNG dùng API key nào, KHÔNG model cloud,
  KHÔNG tài khoản AutoClaw** (user đã quyết KHÔNG tạo Meta Model API key cho
  AutoClaw ngày 2026-11-23 — cấm hỏi lại). Engine chạy hoàn toàn trong
  trình duyệt theo luật đo được.
- "Cách trên" cho clip = Catmull-Rom + bake từng frame + secondary motion
  (hạng mục riêng, module `js/catmullrom.js`, `js/clip-bake.js`,
  `js/secondary-motion.js` — import chỉ đọc).
- Blender 5.1: nhập qua luồng `.blend` (`js/blend-import.js` — import chỉ đọc)
  + xuất GLB kèm rig + script Python dựng/kiểm tra armature trong Blender 5.1.

## §3. Module (trạng thái 2026-12-01 ~01:05)

| Module | File | Test | Trạng thái |
|---|---|---|---|
| Đo landmark | `js/autorig-measure.js` | `test/test-autorig-measure.js` **179/0** | Xong, đã kiểm chứng (xem §4) |
| Đặt khớp | `js/autorig-place.js` | `test/test-autorig-place.js` **60/0** | Xong, đã kiểm chứng |
| Kiểm + sửa (vòng lặp) | `js/autorig-verify.js` | `test/test-autorig-verify.js` **38/0** | Xong, đã kiểm chứng |
| Trục vung tay | `js/autorig-armaxis.js` | `test/test-autorig-armaxis.js` **65/0** | Xong, đã kiểm chứng |
| Trang Auto Rig Pro Gen AI | `tools/autorig-genai.html` + `js/autorig-genai.js` | (builder trang) | **Chưa làm** — đang chờ giao |
| Script Python Blender 5.1 | `rebuild_rig_blender51.py`, `fix_arm_rig_blender51.py`, `check_arm_rig_blender51.py` | `python -m py_compile` | **Chưa làm** — theo builder trang |

- Đặt khớp: khớp đo được đặt đúng landmark (sai số ≤1e-6), fallback gắn cờ
  `source:'fallback-ratio'` + confidence ≤0,5; autoMap **23/23** (standard64,
  advanced133, winged, four-armed), quadruped **25/25**.
- Kiểm/sửa: vòng lặp tối đa 3 vòng, cổng Test Rig ≥70 / mapping ≥80% /
  neck pass / poses ≥50%; snap chỉ về landmark do `remeasure` trả về
  (không có remeasure thì giữ nguyên + báo `no-remeasure`).
- Trục tay: rig kiểu Mixamo đo ra local forward `z−` (đúng lỗi gốc: local X là
  ngang); sau `fixArmRoll` thành `x+`, 6/6 khớp, correction **90,08°**/khớp.
  Clip walk tổng hợp: vung **0,525 m**, forwardFrac **0,78**, pha tay–chân
  corr **−1,00**, khuỷu tối đa 17,5° không gập ngược.
- Đo landmark: sai số tệ nhất trên mesh tổng hợp (mm): headTop 1,7,
  headCenter 5,9, neck 18,4, shoulder 15,1, elbow 15,8–15,9, wrist 8,1–8,6,
  pelvisCenter 12,1, hip 12,1, knee 11,5, ankle 8,1, chestCenter 16,2
  (đều trong ngưỡng 20 mm).

## §4. Hồ sơ sửa: test-autorig-measure.js 175/4 FAIL → 179/0

### 4.1. Phát hiện

Full suite của builder boss1 (log `~/workspace/boss1-smooth/full-suite.log`,
chạy 2026-12-01 ~00:58 +07) ghi:
`test/test-autorig-measure.js: pass=175 fail=4`. 4 FAIL gồm:

- 2 fail `nose: armBendL/R straight-rest` — đo được bend **55,9°/56,0°**,
  khuỷu lệch **0,044H**, trong khi test mong `dir === null` (tay thẳng lúc nghỉ).
- 2 fail `blob` — module không throw như test mong đợi ở dạng suy biến mà
  trả fallback: flag fallback cho
  neck/elbowL/wristL/armBendL/hipL/kneeL/hipR/kneeR/pelvisCenter;
  armSwing omitted (test đòi các flag này + `ARM_SWING_UNMEASURED`).

### 4.2. Chẩn đoán bằng số — lỗi đo thật, KHÔNG phải ngưỡng test sai

Cả 4 FAIL khớp chính xác với **2 bug đo thật** mà builder đo đã tìm ra và
sửa trong lúc làm (ghi trong `~/workspace/autorig-genai-test/measure/REPORT.md`):

1. **Chest bump làm cong tay thẳng 56°.** Nguyên nhân: khung chuẩn lấy tâm
   theo `cz` (midhinge của cột thân); gờ ngực nhô một phía kéo `cz` +0,05H
   về trước, cả chuỗi tay nằm ở z ≈ −0,09 trong khung đã căn giữa trong khi
   vai bị ghim ở `cz` (z = 0) — tay thẳng bị đọc thành cong 56°. Con số
   55,9°/56,0° của full suite và khuỷu lệch 0,044H (≈ 0,079 m ở H = 1,8 m,
   khớp z ≈ −0,09) chính là bug này. **Sửa ở chỗ đo** (không hạ ngưỡng):
   z của vai giờ đo từ đỉnh tay ở mép thân (median z của các đỉnh trong
   khoảng x của vai ở độ cao vai), không lấy từ `cz`.
2. **Blob không chi giữ ankle "measured" giả.** Ankle được chốt là đo được
   trước khi chuỗi chân được trace, nên vòm thân có đáy trông như band mắt
   cá giữ ankle đo được trong khi hip/knee đã fallback đúng; trước fix 1,
   blob còn giữ khuỷu/cổ tay phải giả. **Sửa ở chỗ đo:** ankle cũng fallback
   khi chuỗi chân trace lên quá ngắn (không có cột chân thật bên dưới).

Ngưỡng test KHÔNG đổi và KHÔNG hạ chuẩn: `straight-rest` vẫn đòi `dir === null`,
blob vẫn đòi đủ flag fallback + `ARM_SWING_UNMEASURED`.

### 4.3. Vì sao full suite thấy 175/4 trong khi code cuối đã đúng — race giữa chừng

Mốc thời gian (giờ UTC):

| Thời điểm | Sự kiện |
|---|---|
| 17:44:49 | `test/test-autorig-measure.js` ghi lần cuối (đã có check nose/blob) |
| 17:45–17:56 | Runner full suite (chạy nối tiếp, theo thứ tự alphabet) tới lượt test này — **test cuối chạy với module CHƯA sửa** |
| 17:56:36 | `js/autorig-measure.js` ghi lần cuối (đã có fix 1 + fix 2) |
| 17:58:55 | Builder đo báo xong |
| 18:00:50 | JSON từ lần chạy kiểm chứng của điều phối viên |

Runner chạy đúng lệnh `node test/test-autorig-measure.js` trong repo (đọc
`~/workspace/animation-redesign-test/run-full-suite.sh`) — không khác gì
lần chạy tay. Test không có `Math.random` (đã grep: 0 lần trong cả test và
module) nên không flaky. Kết luận: full suite chạy test trong cửa sổ
~12 phút giữa lần ghi cuối của test và lần ghi cuối của module — tức là
test cuối + module trước-fix. Đây là race tiến trình (suite chạy chồng lên
builder đang sửa), không phải lỗi còn tồn tại trong code.

### 4.4. Xác minh sau sửa (không đụng code đo/ngưỡng)

- `node test/test-autorig-measure.js`: **179 PASS / 0 FAIL, 4 lần chạy liên
  tiếp** (1 lần lúc kiểm chứng builder + 3 lần lúc chẩn đoán), không đổi.
- Số đo từ `test/test-autorig-measure.json` (lần chạy 18:00:50Z):
  - nose `armBendL`: `dir: null`, `angleDeg: 3.19e-06` (≈ 0,000003°),
    `method: 'straight-rest'` — tay thẳng thật, không phải ngưỡng nới.
  - nose `facing`: measured +Z, confidence 0,7; `armSwingL`: axis ≈ [0, 1, 0],
    measured, confidence 0,85.
  - blob `unmeasured`: neck, elbowL/R, wristL/R, armBendL/R, ankleL/R,
    hipL/R, kneeL/R, pelvisCenter (đủ flag, ankleL đã có sau fix 2);
    `facing`: fallback-ratio, confidence 0,35; armSwing omitted.
  - bent mesh `armBendL`: dir [−0,63, −0,77, +0,09], 37,2° — gập
    xuống-trước, KHÔNG phải thuần +Z (test assert đúng: forward > 0 và
    downward < −0,5).
- Code fix đã có trong module: shoulder z từ đỉnh tay ở mép thân
  (dòng ~834, ~1183), guard ankle chuỗi chân quá ngắn (dòng ~1486).
- **Không sửa gì thêm vào module đo hay test cho vụ này** — vì lỗi đã sửa
  đúng chỗ đo và test đã xanh ổn định. Nếu full suite chạy lại từ đầu trên
  code hiện tại, test này ra 179/0.

### 4.5. Giới hạn còn lại (của module đo)

- Chưa kiểm trên mesh thật (GLB/FBX) — mọi số trên là mesh tổng hợp.
- `cz` bias với gờ trước một phía lớn vẫn còn (tối đa ~0,05H): landmark
  vẫn tự nhất quán, chỉ mất biên của cue facing.
- Facing chỉ từ chân thì cố ý không đo (chân có thể xoay).

## §5. Việc còn lại (cho builder trang)

- Trang `tools/autorig-genai.html` + `js/autorig-genai.js`: 1 nút chạy toàn bộ
  pipeline theo §1 (đo → đặt → sửa trục tay → vòng lặp kiểm/sửa → sinh clip
  Catmull-Rom + bake + secondary motion → kiểm biến dạng → xuất GLB tự động),
  chỉ hiện % + tên bước + Hủy thật; bước nào không tự sửa được thì báo thật
  bước đó + dừng ở đó. Import 4 module trên + `js/catmullrom.js`,
  `js/clip-bake.js`, `js/secondary-motion.js`, `js/blend-import.js`,
  `js/autogen-progress.js`, `js/export.js` (chỉ đọc — KHÔNG sửa file của
  điều phối khác). 1 dòng link index.html.
- Script Python Blender 5.1: `rebuild_rig_blender51.py` (dựng/kiểm tra
  armature từ khớp đã đo) + `fix_arm_rig_blender51.py` (tiếp tục/sửa rig tay:
  vị trí + roll xương tay, làm mượt weight vai/khuỷu/cổ tay, kiểm hướng gập
  khuỷu) + `check_arm_rig_blender51.py` (kiểm rig tay: lệch mm, trục vung
  đúng/sai, weight vùng tay). Kiểm cú pháp bằng `python -m py_compile`
  (VM không có Blender thật — user chạy trong Blender 5.1 trên máy họ).
- Kiểm chứng trình duyệt thật 390/768/1280/1919 với nv2/nv3 + Mixamo FBX
  1,8 m + boss/monster + soidown + nv2_Rigged.glb (ground truth 21 khớp:
  báo sai số đặt khớp từng khớp bằng mm, SO SÁNH với cách tỉ lệ chiều cao cũ);
  mapping 23/23, Test Rig ≥70, clip phát đúng, xuất GLB đọc lại được,
  0 console error mới, không tràn. Chạy lại full suite.
- Bằng chứng: `~/workspace/autorig-genai-test/` (thư mục con theo từng phần).
- KHÔNG đẩy GitHub.

## §6. Trang Auto Rig Pro Gen AI (làm xong 2026-12-01)

### 6.1. File

| File | Vai trò |
|---|---|
| `tools/autorig-genai.html` | Trang: import (GLB/FBX/.blend), chọn profile/fps/dạng cơ thể, 1 nút `Auto Rig Pro Gen AI`, thanh tiến trình + Hủy, bảng landmark, bảng cổng kiểm, bảng vung tay, bảng clip, nút tải lại GLB/JSON khớp, link tải 3 script Blender |
| `js/autorig-genai.js` | Logic trang (xem §6.2) |
| `js/autorig-genai-worker.js` | Module Web Worker cho các bước thuần chậm (measure, place+bind, verify) |
| `js/autorig-pipeline.js` | Bộ chạy tuần tự thuần (không `three`, không DOM) — test `test/test-autorig-pipeline.js` **37/0** |
| `index.html` | 1 dòng link `tools/autorig-genai.html` (sau dòng animation-spline), dùng key i18n `homeCardAutoRigGenai` / `homeCardAutoRigGenaiDesc` |
| `js/i18n.js` | CHỈ THÊM key (VI+EN, cùng tập): `homeCardAutoRigGenai`, `homeCardAutoRigGenaiDesc` + ~55 key `arg*` — không sửa key cũ |

### 6.2. 8 bước (1 nút, không bước tay ở giữa)

1. **import** — GLB/FBX qua `loadCharacterFile` (read-only); `.blend` qua `analyzeBlend` → báo cáo header/block/SDNA + **dừng thật ở bước này** (trình duyệt không đọc được geometry/rig/animation trong `.blend`; thông báo chỉ tới `scripts/export_blend_to_glb.py` — file này đã có sẵn trong repo).
2. **measure** (worker) — `measureLandmarks` trên geometry world-space đã gộp.
3. **place** (worker) — `placeJoints` + `bindWeights` (skinIndex `Uint16Array` / skinWeight `Float32Array` chuyển qua worker).
4. **armfix** (main thread) — `armAxesForChain` + `fixArmRoll`.
5. **verify** (worker) — `verifyRig` maxRounds 3, `remeasure` nối lại `measureLandmarks`; cổng nào fail thì **ném lỗi ghi đúng tên cổng + dừng ở đó** (không xuất file, không bịa kết quả).
6. **clip** — clip Walk procedural → 5 pose → `buildPoseCurve` (Catmull-Rom + SQUAD) → `bakePoseCurve(fps)` → `applySecondaryMotion` → `measureArmSwing`. Dạng quadruped dùng clip `quad-walk`, vung tay ghi `N/A` thật (không có chuỗi tay trong tên xương quadruped26); xuất GLB dạng quadruped là rig-only (không có track clip — `exportCharacterGLB` không map được tên xương quadruped, xem §8.5).
7. **deform** — sai số bake phải ≤5° / ≤5 mm, không thì dừng.
8. **export** — dựng skeleton THREE từ khớp đã đặt, re-skin mesh bằng skin array của worker, `exportCharacterGLB` → **tự tải GLB về** + JSON khớp; đọc lại GLB bằng GLTFLoader độc lập (đếm node/skinned/clip) + preview trong viewport + tự phát clip Walk.

### 6.3. Worker + Hủy thật

- `measure` / `place+bind` / `verify` chạy trong Worker để không chặn UI (đo thật: measure 1,4–7,9 s, bindWeights 5,3 s với 37k verts/64 khớp, verify 25–60 s — không thể chạy đồng bộ).
- Hủy: nút Hủy của thanh tiến trình abort AbortSignal; pipeline kiểm tra trước/sau mỗi bước; worker đang chạy bị terminate trong ≤200 ms (poll) và promise reject `AbortError` → pipeline trả `cancelled: true`, các bước đã xong giữ nguyên. Đã chứng minh bằng click thật trong trình duyệt (xem §8.4).
- LƯU Ý đo được: nút Hủy của thanh tiến trình nhấp nháy text thời gian mỗi 250 ms nên `locator.click` của Playwright không bao giờ thấy nút "ổn định" (timeout 5 s) — phải click bằng DOM (`el.click()`); đó là giới hạn của công cụ kiểm, không phải lỗi trang.

### 6.4. Quyết định up:'y' — đo được, không phải đoán

`measureLandmarks` không có hint up sẽ chạy `pickOrientation`; trên **boss1_original.glb** nó đè kết quả Y tin cậy cao bằng `up:'z'` (cảnh báo `UP_AXIS_CORRECTED`, `PROPORTIONS_WRONG_FRAME`): chiều cao chuẩn 0,7445 m thay vì 1,07 m thế giới, dạng `quadruped`, landmark đầu ở [0, 0,66, −0,406] thay vì đỉnh mesh y=1,07. Skeleton dựng từ đó sẽ không khớp mesh.

Trang/worker **luôn truyền `up:'y'`**: geometry trên trang luôn là THREE Y-up thế giới (FBXLoader chuyển FBX Z-up về Y-up, GLTFLoader vốn Y-up), và doc của module đo nói hint tường minh được tin cậy. Hiệu quả đo được:

- boss1: dạng `horned-humanoid` (2 chân 2 tay), H=1,072, đầu y=0,819, 19/64 đo được.
- soidown: tự nhận đúng `quadruped` (0,90) thay vì `standard`; đo được 23/26 (trước đó 6/26).
- nv2: tay phải đo được→fallback (elbowR/wristR không đo được khi có hint — xem §8.3), điểm Test Rig 72→67.

### 6.5. Chọn dạng cơ thể (form override) — chỉ nhận id thật

Select dạng có 3 giá trị: `auto` / `standard` / `quadruped`. Giá trị `human` **không tồn tại** trong module đo (id lạ → cảnh báo `FORM_UNKNOWN` → rơi về tự nhận dạng) nên không dùng. Khi chọn `quadruped`, form được truyền vào cả `measureLandmarks` lẫn `verifyRig` (verify mới định tuyến đúng `autoMapQuadruped`).

### 6.6. Sửa trong lúc kiểm chứng (lỗi thật, đã sửa + kiểm lại)

1. **ID nút chạy lệch nhau — lỗi thật, trang chết lúc tải.** JS dùng `$('run-btn')` ở 4 chỗ nhưng HTML có `id="btn-run"` (đúng quy ước repo: model-validator, physics-app đều dùng `btn-run`). `init()` văng `TypeError: Cannot read properties of null (reading 'addEventListener')` ở dòng gắn listener, nút chạy không bao giờ bật. Sửa: JS → `$('btn-run')` (4 chỗ). Sau sửa: 4 cỡ màn hình 0 lỗi.
2. **Ô "Cổ / đầu" hiện `[object Object]`** khi cổng cổ fail — `v.neck.detail` là object `{...neckCheck, axis}`, render thô. Sửa: hiện `v.neck.detail.error` (chuỗi) hoặc `CHƯA ĐẠT`. Sau sửa, nv2 hiện đúng: "Skeleton not usable: Neck has no surrounding geometry. Skin weights were not generated."
3. **Bảng remeasure của worker thiếu vai trò quadruped** — verify soidown để 14 khớp `remeasure-returned-null` (shoulderFL/elbowFL/wristFL/hipHL/kneeHL/ankleHL…). Sửa: thêm map quadruped vào `ROLE_TO_LANDMARK` (`shoulderFL→shoulderL`, `elbowFL→elbowL`, `wristFL→wristL`, `hipHL→hipL`, `kneeHL→kneeL`, `ankleHL→ankleL`) + `DIRECT_LANDMARK` (`Pelvis→pelvisCenter`, `Tail01→tailBase`, …). Bàn chân quadruped (pawFL/pawFR/pawHL/pawHR) không có landmark → vẫn trả null thật.

## §7. Script Python Blender 5.1 (chạy thật headless, không chỉ py_compile)

> Đính chính §5: VM **CÓ** Blender 5.1.2 thật (`~/workspace/blender/blender-5.1.2-linux-x64/`, chạy headless được). Cả 3 script đã chạy thật trên VM, không chỉ `py_compile` (3/3 OK). File `.blend` thật chỉ đọc; mọi lần chạy đều trên bản sao trong `~/workspace/autorig-genai-test/page/`.

| Script | Chạy | Ghi chú |
|---|---|---|
| `scripts/rebuild_rig_blender51.py` | `blender --background IN.blend --python rebuild_rig_blender51.py -- --joints joints.json [--out OUT.blend] [--armature NAME]` | Dựng armature từ joints JSON (THREE Y-up → Blender Z-up `(x,y,z)->(x,-z,y)`), cha-con đúng JSON (connected ≤1 mm), roll tay theo phương pháp armfix, lưu BẢN SAO (không ghi đè input). Không skin lại (page đã tính bind weights cho GLB); mesh cần parent lại trong Blender nếu muốn dùng armature mới (modifier vẫn trỏ armature cũ). |
| `scripts/fix_arm_rig_blender51.py` | `blender --background IN.blend --python fix_arm_rig_blender51.py -- [--joints joints.json] [--out OUT.blend]` | Dời xương tay về vị trí đã đo (nếu có `--joints`), đặt lại roll tay, làm mượt weight vùng vai/khuỷu/cổ tay (`vertex_group_smooth` factor 0,5 ×2), kiểm gập khuỷu 90° (cổ tay tiến −Y + trôi ngang + mesh dịch chuyển), khôi phục pose, lưu BẢN SAO. |
| `scripts/check_arm_rig_blender51.py` | `blender --background IN.blend --python check_arm_rig_blender51.py -- [--joints joints.json]` | CHỈ ĐỌC: head/tail/roll/parent/độ dài từng xương, hinge dot, lệch khuỷu mm + hướng, góc trong khuỷu, sai số head từng xương so với joints JSON, thống kê weight-group tay, kiểm gập 90°. Ngưỡng: hinge dot ≥0,9995, lệch khuỷu ≤2 mm, trôi ngang lúc gập ≤5 mm. In `CHECK_JSON_BEGIN/END`. |

### 7.1. Giá trị tham chiếu — check script tái tạo đúng cả 4 file (Blender 5.1.2)

| File | Roll tay L (°) | Hinge dot | Lệch khuỷu (mm) | Góc trong khuỷu | Trôi ngang gập 90° (mm) |
|---|---|---|---|---|---|
| `nhanvat2_rig.blend` (gốc, 21 xương, roll 0) | 0 / 0 | 0,9912 / 0,9417 — FAIL | 15,75 — FAIL | 167,97° | 100,36 — FAIL |
| `nhanvat2_rig_armfix.blend` | −7,59 / −19,65 | 1,0000 / 1,0000 | 15,75 | 167,97° | 53,36 — FAIL |
| `nhanvat2_rig_armfix2.blend` | −19,55 / −7,49 | 1,0000 / 1,0000 | 15,75 | 167,97° | 20,65 — FAIL |
| `nhanvat2_rig_armfix3.blend` | 0 / 0 | 1,0000 / 1,0000 | 0,00 — ĐẠT | 180,00° | 0,00 — ĐẠT |

Check script đo đúng mọi số đã biết (armfix −7,59/−19,65, dot 1,0000; armfix2 −19,55/−7,49; armfix3 lệch 0,00 mm / trôi 0,00 mm / góc 180°).

### 7.2. Fix script tái tạo đúng armfix1 — và giới hạn khi vị trí đo xấu

- **Không `--joints` (chỉ sửa roll trên vị trí gốc):** roll ra đúng −7,59/−19,65 (trái, phải gương +7,59/+19,65), hinge 1,0000, trôi ngang 53,36 mm, mesh dịch tối đa 0,4625 m — **khớp từng số với file armfix.blend** (check script xác nhận giống hệt). Weight 6/6 nhóm tay `smoothed`.
- **Có `--joints` (joints JSON đo từ nv2):** hinge vẫn 1,0000, weight vẫn smoothed, nhưng roll ra +8,67/+23,42 (trái), lệch khuỷu tệ hơn 15,75→53,52 mm, trôi ngang 105,69 mm. Nguyên nhân: vị trí đo của nv2 xấu (cổ tay trái sụp về tâm thân — xem §8.3); script làm đúng lệnh (dời về vị trí đo) nhưng vị trí đo sai thì rig tệ hơn. **Kết luận: `--joints` chỉ tốt khi đo tốt; với nv2 nên dùng fix không joints (chỉ roll).**
- Sửa trong lúc kiểm: làm mượt weight ban đầu fail toàn bộ (`vertex_group_smooth.poll() failed, context is incorrect`) vì operator này chỉ chạy ở chế độ Weight Paint — đã sửa (chuyển `WEIGHT_PAINT` trước khi gọi, về `OBJECT` sau); sau sửa 6/6 nhóm `smoothed`.

### 7.3. Rebuild — lỗi thật đã sửa: script từng xóa mesh

Lần chạy đầu: file ra chỉ 97 KB, chỉ còn armature, mesh 37.613 verts biến mất. Nguyên nhân: khi không truyền `--blend`, script gọi `bpy.ops.wm.read_factory_settings(use_empty=True)` — xóa luôn scene mà Blender đã mở từ dòng lệnh (`blender --background IN.blend --python ...`). Đã sửa: chỉ reset scene trống khi thật sự không có object nào (`elif not bpy.data.objects`), còn không thì dùng scene đã mở. Sau sửa: file ra 8,67 MB, đủ mesh 37.613 verts + armature cũ + armature mới `AutoRigGenAI` 64 xương, `parent_errors: []`, hinge dot 1,0000 cả 8 xương tay (gồm twist 180°), roll UpperArm_L +8,67° / ForeArm_L +23,42° (theo vị trí đo nv2 — xem §7.2). Lệch khuỷu trên rig rebuild: trái 53,52 mm / phải 8,24 mm (vị trí đo nv2).

## §8. Kiểm chứng (2026-12-01, số đo thật)

Bằng chứng: `~/workspace/autorig-genai-test/page/` — `REPORT.md`, `integration-node.json` (+ `integration-node-3.log`, `verify-more.log`), `browser-results.json`, `browser-test.log`, `cancel-probe.json`, `check-*.json`, `fix-output.json`, `fix2-output.json`, `fix3-output.json`, `rebuild-output.json`, `nv2-placed-joints.json`, `shots/*.png`, `downloads/*.glb`, `full-suite.log`.

### 8.1. Node — test mới + chuỗi tích hợp

- `node test/test-autorig-pipeline.js`: **37 PASS / 0 FAIL** (chạy hết các bước không chạm tay; hủy giữa chừng dừng thật; bước lỗi → đúng `failedStep` + không chạy bước sau + không bịa kết quả).
- Chuỗi tích hợp measure→place→armaxis→verify→clip trên fixture tổng hợp (từ `test-autorig-measure.js`), có `up:'y'`: measure 308 ms, place 5 ms, verify 10,6 s, clip 107 ms. Cổng **4/4 pass**, Test Rig **92**, mapping **23/23**, 3 vòng. Walk bake: lệch 0,194° / 0,0003 mm; secondary settle 0,5 s; foot slide 227,6 mm trước VÀ sau secondary (không đổi). Vung tay: **0,399 m, hướng đúng (forwardFrac 0,84), pha ngược chân −0,98, khuỷu tối đa 19,9°, jitter 3,3°**, cờ `elbow-backward` (signed bend < −5° ở 1 frame — rest-geometry, xem §8.3).
- Thời gian trên mesh thật (Node): measure 1,4–7,9 s; `bindWeights` 37k verts/64 khớp **5,3 s**; verify nv2 **24,7 s** (3 vòng), boss1 **23 s**, soidown-quad **5,2 s** (1 vòng trong harness Node) — vì vậy trang chạy các bước này trong Worker.

### 8.2. Ground truth — sai số đặt khớp từng khớp (mm) so với 21 khớp thật của `nhanvat2_Rigged.glb`

So sánh cùng file: cột "đo" = khớp đặt từ landmark đo được (`placeJoints` trên `measureLandmarks` với `up:'y'`), cột "cũ" = đặt bằng tỉ lệ chiều cao (generateRig cũ). Vai trò (role) map qua `autoMap`.

| Khớp (role) | Đo (mm) | Cũ (mm) | Nguồn khớp đo |
|---|---|---|---|
| hips (Hips) | 50,0 | 50,0 | fallback-ratio |
| neck (Neck) | 63,2 | 63,2 | fallback-ratio |
| head (Head) | 117,3 | 41,2 | measured |
| shoulderL/R | 175,4 / 175,4 | 102,0 / 102,0 | measured |
| upperArmL / upperArmR | 87,9 / 83,9 | 64,0 / 64,0 | measured / fallback |
| foreArmL / foreArmR | 128,5 / 86,0 | 86,0 / 86,0 | measured / fallback |
| handL / handR | 180,8 / 91,7 | 91,7 / 91,7 | measured / fallback |
| thighL / thighR | 225,2 / 64,0 | 64,0 / 64,0 | measured / fallback |
| calfL / calfR | 114,8 / 57,4 | 57,4 / 57,4 | measured / fallback |
| footL / footR | 48,3 / 46,9 | 46,9 / 46,9 | measured / fallback |
| toeL / toeR | 43,6 / 43,6 | 43,6 / 43,6 | fallback-ratio |

**Trung bình 19 khớp: đo 99,2 mm / tối đa 225,2 mm; cũ 66,6 mm / tối đa 102 mm — cách tỉ lệ chiều cao cũ TỐT HƠN trên file chibi nv2 này.** Không có hint up thì đo tệ hơn nữa (trung bình 93,5 / tối đa 342,6 — cổ tay trái 342,6 mm). Nguyên nhân đo được:

- **Cổ tay trái sụp về tâm thân:** landmark wristL trace về x≈0,005 (tâm thân) thay vì tay trái thật [0,240, 0,410, 0,040] — tay ngắn áp sát thân nên trace theo thân thất bại. Tay phải cũng không đo được với `up:'y'` (elbowR/wristR fallback; không hint thì elbowR đo sai y=0,758 so với GT 0,550, +209 mm).
- **Vai đo ≠ vai GT (một phần định nghĩa):** vai đo = điểm gắn tay (ngoài, x=±0,110, y=0,796), vai GT = khớp clavicle (trong, x=±0,050, y=0,700) — lệch 175 mm một phần do định nghĩa khác nhau.
- **Chân là fallback ở cả hai cách** (hip/knee/ankle không đo được trên nv2) nên sai số chân = chính baseline tỉ lệ; thighL 225,2 mm là ngoại lệ (hipL đo được nhưng đặt sai hướng).

### 8.3. Soidown (thú 4 chân) — đo thắng về trung bình, thua ở cổ/vai trước

Tự nhận dạng với `up:'y'` đúng `quadruped` (0,90); đo được **23/26** (chỉ tailBase fallback). 21 vai trò so với GT, key quadruped đã kiểm khớp thật (shoulder=vai trước, elbow=khuỷu trước, wrist=cổ chân trước, knee=gối sau, ankle=cổ chân sau — `autoMapQuadruped` **25/25**):

| Khớp | Đo (mm) | Khớp | Đo (mm) | Khớp | Đo (mm) |
|---|---|---|---|---|---|
| pelvis | 230,1 | neck | **420,0** | head | 133,2 |
| spine01 | 63,2 | chest | 97,7 | shoulderFL/FR | 330,0 / 269,7 |
| elbowFL/FR | 290,2 / 274,6 | wristFL/FR | 99,1 / 129,2 | pawFL/FR | 23,1 / 21,0 |
| hipHL/HR | 272,7 / 280,1 | kneeHL/HR | 136,2 / 140,9 | ankleHL/HR | 43,3 / 44,4 |
| pawHL/HR | 8,4 / 3,2 | | | | |

**Trung bình 21 khớp: đo 157,6 mm / tối đa 420 mm; cũ 210,3 mm / tối đa 255,2 mm** (cũ chỉ so được 3 khớp neck/chest/head — rig cũ 2 chân không có vai trò quadruped — nên trung bình cũ tính trên n=3). Đo thắng về trung bình nhưng thua ở tối đa: **cổ đo sai 420 mm** (neck đo ở bên thân x=0,245 thay vì GT [0, 0,580, 0,190]) và **đỉnh chân trước đo quá thấp ~330 mm** (trace chân trước dừng thấp, shoulderL y=0,110 so với GT 0,440). Không có `up:'y'` thì thảm hơn (trung bình 344,5, đầu 962,5 mm — trục trước/sau sai).

Verify quadruped (Node, form truyền vào): Test Rig **85**, mapping **25/25**, neck pass, **poses FAIL** → trang dừng ở verify. Cổng poses dùng pose 2 chân (squat…) nên thú 4 chân không pass được — giới hạn của module verify (file cấm sửa), không phải lỗi trang.

### 8.4. Trình duyệt thật (playwright-core + headless shell, server HTTP local, three@0.160.0)

Ghi chú môi trường: trình duyệt VM không ra được CDN jsdelivr qua egress proxy (`ERR_TUNNEL_CONNECTION_FAILED`) trong khi `curl` ra được (200). Kiểm chứng dùng route interception của Playwright để phục vụ three@0.160.0 từ tarball npm tải về local — **trang không bị sửa** để kiểm. 4 cỡ **390/768/1280/1919: 0 console error, 0 pageerror, không tràn ngang** (scrollW == innerW ở cả 4 cỡ). (Ảnh layout-390 cho thấy tab nav trên cùng bị cắt chữ ở mép phải — đó là nav dùng chung của `main.css`, không phải CSS của trang này; file cấm sửa.)

| File | Kết quả trình duyệt | Thời gian |
|---|---|---|
| boss1_original.glb (auto) | **Xong, xuất GLB** — Test Rig 86, mapping 23/23, neck pass, poses 14/14, 3 vòng | 105,7 s |
| monster2_original.glb (auto) | **Xong, xuất GLB** — Test Rig 78, mapping 23/23, neck pass, poses 14/14, 3 vòng | 121,6 s |
| nhanvat2_Rigged.glb | **Dừng thật ở verify** — Test Rig 67 (<70), neck FAIL, mapping 23/23, poses 13/14; fail msg: "verify gates failed: testRig, neck (Test Rig 67, mapping 23/23, rounds 3, unfixed 56)" | 35,8 s |
| soidown (form=quadruped) | **Dừng thật ở verify** — Test Rig 85, mapping 25/25, neck pass, **poses 4/14 FAIL**; fail msg: "verify gates failed: poses (Test Rig 85, mapping 25/25, rounds 3, unfixed 34)" | 28,4 s |
| Mixamo FBX 1,8 m | **Dừng thật ở verify** — Test Rig 67, neck FAIL, mapping 23/23, poses 13/14; dạng "Người chuẩn", H=1,800 m | 68,7 s |
| nhanvat2_rig.blend | **Dừng thật ở import (2,0 s)** — báo cáo header OK (version 4.0, 1 block REND) + hướng dẫn export GLB/FBX | 2,0 s |

GLB đã xuất (đọc lại độc lập bằng Node `parseGLB`, không chỉ GLTFLoader của trang):

- boss1: **55.452.356 B**, 66 nodes, 1 mesh, 1 skin, **64 khớp**, clip `walk` 6 channel (UpperArm_L/R + Pelvis + Thigh_L/R rotation, Pelvis translation), 37 frame, 0–1,2 s; trang đọc lại: 67 nodes (kể cả scene root), 1 skinned, 1 clip.
- monster2: **56.611.340 B**, 66 nodes, 1 mesh, 1 skin, 64 khớp, clip `walk` 6 channel như trên, 37 frame.
- Clip xuất ra chỉ có 6 track (vai + hông + đùi) — đó là track set của clip Walk procedural (`packs.js`), không phải trang bịa thêm; tay KHÔNG đơ vì UpperArm có track (xem §8.5).

**Hủy thật — đã chứng minh:** click DOM vào nút Hủy lúc 10,6 s (đang verify round 1/3, 50%) → status "Đã hủy — các bước đã xong vẫn giữ nguyên.", thanh "Đã hủy sau 10 s", nút chạy bật lại, không fail box, 0 lỗi. (Lần thử đầu bằng `locator.click` timeout 5 s vì text thời gian của thanh nhảy mỗi 250 ms làm nút không "ổn định" — xem §6.3.)

**Vung tay trên rig mới (đo bằng `measureArmSwing` trên clip Walk đã bake + secondary):**

| File / rig | Vung (m) | Hướng đúng? | Pha ngược chân | Khuỷu tối đa | Cờ |
|---|---|---|---|---|---|
| Tổng hợp | 0,399 | Đúng (0,84) | Đúng (−0,98) | 19,9° | elbow-backward |
| nv2 (rig mới) | 0,228 | Đúng (0,84) | Đúng (−0,98) | 6,6° | elbow-backward |
| boss1 (rig mới) | 0,210 | Đúng (0,77) | Đúng (−0,98) | 79,3° | elbow-backward |
| monster2 (rig mới) | 0,213 | Đúng (0,72) | **Sai (+0,98)** | 42,0° | phase-same-side |
| nv3 (rig mới) | 0,260 | Đúng (0,79) | Đúng (−0,98) | 35,4° | — |
| soidown (quad) | — | — | — | — | no-arm-chain (N/A thật) |

**Tay KHÔNG đơ trên rig mới** — vung 0,21–0,26 m, hướng đúng, pha ngược chân đúng (trừ monster2 cùng pha). Khác với rig Standard 64 của nhanvat3_1.glb trên trang live (tay đơ cả 3 clip, Attack 52% không tay nào duỗi ra đấm — lỗi truyền clip thuộc phạm vi packs/clip-tracks, không sửa ở đây). 3 cờ còn lại báo thật, không giấu: `elbow-backward` (signed bend < −5° ở 1 frame — khuỷu nghỉ đã cong sẵn: boss1 79,3°/nv2 6,6° là góc cong rest-geometry, clip Walk không có track khuỷu nên góc này là hằng số của rig, không phải khuỷu gập ngược khi vung), `phase-same-side` trên monster2 (tay trái vung cùng pha chân trái, corr +0,98 — tay fallback-ratio nên chuỗi tay không đáng tin bằng tay đo được).

Bake: lệch so với curve **0,19° / 0,000 mm** ở mọi file; foot slide **227,6 mm trước/sau secondary (không đổi)** — secondary motion không sửa được trượt chân của clip Walk procedural (clip gốc không có khóa chân; sửa thuộc phạm vi clip, không phải trang này).

### 8.5. Chưa làm được + lý do thật

- **Không file nào trong 4 file chibi/FBX pass hết cổng verify** (nv2/nv3/Mixamo fail cổ + Test Rig 67; soidown fail poses 4/14) — chỉ boss1/monster2 xuất được GLB đầy đủ. Đó là kết quả đo thật của file, không phải lỗi trang: trang dừng đúng chỗ và báo đúng cổng.
- **Xuất GLB dạng quadruped không có clip** — `exportCharacterGLB` (file cấm sửa) không map được tên xương quadruped26 sang track; trang xuất rig-only và ghi rõ trên giao diện. Muốn có clip cần sửa exporter (ngoài phạm vi).
- **Cổng poses cho thú 4 chân** — module verify dùng pose 2 chân; soidown không thể pass (4/14). Cần verify riêng cho quadruped (ngoài phạm vi — file verify cấm sửa).
- **Đo landmark trên chibi tay ngắn áp thân còn yếu** (cổ tay sụp về tâm, vai đo lệch định nghĩa) — đo thắng tỉ lệ cũ ở soidown nhưng thua ở nv2 (§8.2). Cải thiện thuộc về module đo, không sửa trong vòng này.
- **3 FAIL còn lại của full suite là test-i18n** (chuỗi VI cứng trong `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` — file của builder khác, cấm sửa). File mới của vòng này: 0 chuỗi VI cứng (kiểm bằng đúng regex của test-i18n), 47/47 key `data-i18n` trong HTML đều có trong `js/i18n.js`.
- **Chưa kiểm trên điện thoại thật** — kiểm trình duyệt ở đây là headless shell trên VM (SwiftShader). User kiểm lại bằng GitHub Pages trên điện thoại sau khi duyệt đẩy.
- **Nav trên cùng bị cắt chữ ở 390px** (tab "Auto Rig Pro G…") — nav dùng chung `main.css` (cấm sửa); ghi nhận, không sửa ở đây.

### 8.6. Full suite

`~/workspace/animation-redesign-test/run-full-suite.sh`: **8.341 PASS / 3 FAIL, 105 suite**. 3 FAIL duy nhất là test-i18n (xem §8.5). `test-autorig-pipeline.js` **37/0** trong suite. Baseline trước vòng này: 4.421/0, 50 suite (theo `AGENTS.md`) — cây đã lớn thêm nhiều suite của các vòng khác trong lúc vòng này chạy, nên tổng không so trực tiếp được.


