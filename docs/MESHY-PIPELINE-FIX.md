# MESHY-PIPELINE-FIX — Sửa Rigging Check + cổng Auto Pipeline + hoàn thiện adapter

Ngày: 2026-12-01 · Repo: `~/workspace/Demo-Game3D` · Trang: `tools/meshy-pipeline.html`
Trạng thái: **đã sửa xong code + kiểm Phase A (nhập / Rigging Check / Rigbiendang) trên cả 5 file thật — 0 console error, 0 page error.**
Phase B (Auto Pipeline chạy hết 5 bước từng file + đo file GLB xuất ra): **XONG cả 5 file — xem bảng bên dưới.**
**KHÔNG đẩy GitHub** (theo lệnh vòng sửa).

## File đã sửa

| File | Thay đổi |
|---|---|
| `js/meshy-cloud.js` | `limbGapSides()` + `checkLimbsByBones()` mới; viết lại `checkLimbsSeparated()` (đường xương trước, đường khe hở sau; số cụm cũ chỉ còn là chẩn đoán); `measureRiggingCheckFacts(..., opts)` nhận `opts.joints`; `runRiggingCheck` thêm `localBlocking`, `localBlockingCodes`, `advisoryOnly`; `splitLocalRigErrors()` + `LOCAL_BLOCKING_CHECK_CODES` mới. `validateRigRequest` KHÔNG đổi (vẫn trả 400 cho FBX — vì đó là sự thật của API thật). |
| `js/meshy-pipeline.js` | `S.sourceClips` + `S.sourceBoneOrder`; `snapshotImportedRig()` (rest snapshot + `S.worldJoints` ngay khi nhập file rigged); `measureTestRigRaw()` / `runTestRigOnBound()`; `doRiggingCheck` hiển thị trung thực; `runAutoRig` dùng `splitLocalRigErrors` (FBX advisory); `remapSourceClipsForExport()` + `exportCharacterGLBWithSourceClips()`; `doExportGLB` kèm clip gốc khi download mode "All Added"; `runAutoPipeline` ghi rõ advisory/blocking + số clip gốc; `refreshRigbiendangSlot()`; `window.__meshypipe`. |
| `js/meshy-pipeline-sourceclips.js` | MỚI, thuần JS (không THREE): `parseTrackName`, `buildSourceNameMap` (map theo vai trò qua `autoMap` + khớp tên chính xác, bỏ tiền tố `mixamorig:`), `remapClipTracks`, `animationClipToDescriptors`. |
| `tools/meshy-pipeline.html` | Inline adapter viết lại 3 trạng thái: `pending` (chưa có model) / `norig` (có model, chưa rig — nút của trang, báo đúng "chưa có rig", KHÔNG mount rigbiendang.js nên không còn câu sai "Chưa có model") / `ok` (mount thật, `runTestRig` nối vào `measureTestRigRaw()` thật). Thêm ghi chú tĩnh ở Bước 5 về clip gốc được giữ + xuất kèm khi map được tên. |
| `test/test-meshy-pipeline.js` | Thêm mục 21 (MESHY-FIX) + 21g (file thật): **492 PASS / 0 FAIL** (gốc 453 + 39 mới). Chạy lại 2026-12-01: `==== 492 PASS / 0 FAIL ====`. |

Không đụng: `js/rigbiendang.js` (chỉ import), `animation.html`/`app.js`/`mapping.js`/`viewer.js`/`mocap-import.js`, `css/main.css`, `js/import.js`, `js/i18n.js` (không có key nào của trang dùng — đã kiểm, bỏ qua).

## 1. Cổng FBX 400 — nguyên nhân gốc + cách sửa

**Gốc:** `runAutoRig` validate bằng `validateRigRequest` rồi chặn mọi lỗi 400 — trong đó có `invalid_file_format` vì file là FBX. Nhưng pipeline local chạy trên scene THREE đã nhập xong, không gọi API Meshy thật; comment trong code cũng đã nói 422/403 chỉ là cảnh báo local. Lỗi duy nhất chặn thandieu ở validation là lỗi này (builder 1 chứng minh bằng Node với đúng hàm `validateRigRequest`).

**Sửa:** `splitLocalRigErrors()` trong `js/meshy-cloud.js` — `invalid_file_format` (FBX) thành **advisory trong pipeline local**, kèm dòng ghi chú trung thực trong UI: "API thật chỉ nhận GLB; bản local xử lý được FBX đã nhập". Vẫn chặn thật: `multiple_characters`, `bas-relief` (localBlocking). Hồi quy trong test: FBX qua validation local; multi-char + bas-relief vẫn chặn đúng lý do.

## 2. Phép đo lát khuỷu — nguyên nhân gốc + cách sửa

**Gốc (đo bằng số, 4 script trong `fix/`):** ở ngang khuỷu, tay buông dọc sát thân — mặt cắt tay chạm / cách thân < 1 cm ở **cả 5 file**. Histogram X của lát khuỷu liên tục, không có bin trống (nv2/boss1/nv3); thandieu chỉ trống 10 cm ở phía tay trái (tay đã tách), phía phải không trống. Lát cao 10% chiều cao còn bắt cả đường chéo của tay đi qua dải, nối liền khe hở. Hạ `eps` chỉ sinh cụm giả (thandieu eps 0,02 → 8 cụm gồm mảnh áo/kiếm sau lưng). Lưới mịn 5 mm/1 cm làm vỡ point cloud thưa — gom cụm trên điểm vốn không ổn định.

**Sửa (không hạ ngưỡng mù, không tắt check):**
- **Đường xương (file đã rig):** `checkLimbsByBones()` — tay tách khi hand-span ≥ 1,5× shoulder-span VÀ mỗi bàn tay ngoài vai ≥ 2% chiều cao; chân tách khi foot-span ≥ 10% chiều cao. Trục ngang lấy theo hướng vai (x hoặc z) nên file quay mặt +x / -z đều đo đúng.
- **Đường khe hở (file mesh-only):** `limbGapSides()` — histogram X bin 1 cm; một bên tính là tách khi có khối ≥ max(20 đỉnh, 3% lát) nằm ngoài ≥ 1 bin trống (≥ 1 cm khe hở) so với khối thân trung tâm; lát gối không có thân thì mỗi bên phải đủ đỉnh và cách trục giữa ≥ 1 bin. Lát gối giữ 25–35% (đã thử 28–35%: boss1 sampled vỡ — khối trung tâm rạn thành 82 đỉnh).

**Kết quả đo:** nv2_Rigged hand-span 0,48 m = 4,8× shoulder-span, tay ngoài vai 19 cm, chân cách 0,20 m → pass; boss1 hand-span 0,71 m = 8,9×, tay ngoài vai 31 cm, chân 0,32 m → pass. thandieu: tay trái tách (khe 10,8 cm, 27 đỉnh sampled), tay phải DÍNH thân → vẫn fail đúng, detail nêu rõ tay nào. nv2_1/nv3 mesh-only vẫn fail limbs — tay thật sự áp sát thân, không có khe hở: đó là hành vi đúng của Meshy, và giờ chỉ là advisory (xem mục 3).

## 3. Hiển thị Rigging Check trung thực

Trước: check là tư vấn (note trong `runRiggingCheck`: fail "KHÔNG chặn pipeline local") nhưng UI hiện NOT RIGGABLE đỏ như lỗi chặn pipeline. Sau: chỉ fail check advisory → vàng + dòng "NOT RIGGABLE ✗ — chỉ là tư vấn, KHÔNG chặn pipeline local · Auto Pipeline vẫn chạy tiếp"; fail check blocking thật (multi-char / bas-relief) → vẫn đỏ + chặn. Auto Pipeline chạy tiếp thật (không chỉ đổi chữ) — kiểm ở Phase B.

## 4. Hoàn thiện adapter (3 follow-up của builder 2)

- **(a)** `snapshotImportedRig()` chạy ngay trong đường nhập file rigged: snapshot `userData.rest` cho từng xương + điền `S.worldJoints` (không gian local của skinned mesh lớn nhất — cùng không gian `runTestRigOnBound` đọc geometry; fallback rig-space nếu không có skinned mesh). `runTestRig` của adapter nối vào `measureTestRigRaw()` thật. Kiểm: nv2_Rigged **compared 21/21**, Test Rig raw poses 13/14, gates Test Rig **75 PASS**; boss1 **compared 22/22**, Test Rig **76 PASS**.
- **(b)** File mesh-only: slot `norig` — trang báo đúng "File đã nhập nhưng chưa có rig — chạy Auto-Rig ở Bước 3 trước rồi bấm Rigbiendang." (không còn "Chưa có model").
- **(c)** Slot tự render lại sau khi nhập qua `refreshRigbiendangSlot()` → `window.__rigbiendangRebuild` (giữ trạng thái checkbox Auto Gen).

## 5. Export mất 14 clip gốc — nguyên nhân gốc + cách sửa

**Gốc (bug, không phải thiết kế):** `onImportFile` chỉ destructure `{object, stats}` từ `loadCharacterFile`, vứt `animations` mà loader trả về — 14 clip của boss1 mất ngay lúc nhập, trước cả bước export. `export.js` ngoài phạm vi sửa và chỉ nhận clip proc (7 vai trò), nên không sửa ở đó.

**Sửa:** giữ clip gốc trong `S.sourceClips` khi nhập; lúc xuất (chỉ khi download mode "All Added"), remap tên track theo vai trò qua `autoMap` trên cả 2 danh sách tên xương rồi xuất bằng `exportCharacterGLBWithSourceClips()` — bản sao từng bước của `exportCharacterGLB` (kể cả hips-bob metre tracks), thêm clip gốc đã remap, trùng tên thì hậu tố " (gốc)", track không map được thì bỏ + báo rõ, không bịa. UI Bước 5 + kết quả export ghi rõ số clip gốc kèm/không kèm + tên.

**Giới hạn:** map theo tên xương, KHÔNG chuyển đổi tư thế nghỉ — đúng khi rig mới cùng tư thế nghỉ kiểu Mixamo (boss1/nv2_Rigged sau template meshyrig). Phải kiểm bằng mắt trước khi dùng clip gốc đã xuất.

## Phase A — kết quả kiểm trình duyệt (2026-12-01 ~07:33–07:52 +07)

Harness: `fix/probe-fast.mjs` (Playwright-core 1.65.1 + Chromium 1255, static server, three@0.160.0 intercept local, CDP screenshot, DOM click, viewport 1280×900). **Cả 5 file: 0 console error, 0 page error.** Ảnh đã tự xem bằng mắt (xem mục Bằng chứng).

### Trước / sau từng file

| File | Rigging Check: trước → sau | Rigbiendang: trước → sau | Import: clip gốc / rest / worldJoints |
|---|---|---|---|
| thandieu-Mixamo.fbx (125.646 đỉnh / 41.882 tris / 1,80 m, mesh-only) | fail 2/7 (limbs + facing) NOT RIGGABLE đỏ → **NOT RIGGABLE ✗ advisory-only — vẫn fail 2/7 như trước** (`limbs_not_separated` + `facing_wrong` +x; dòng tóm tắt của trang chỉ hiện code đầu tiên là `limbs_not_separated` — xem Hiệu đính cuối file; detail limbs: "tay: trái tách (khe hở 10.8 cm, 27 đỉnh), phải DÍNH thân") | "Chưa có model" (sai) → **"File đã nhập nhưng chưa có rig — chạy Auto-Rig ở Bước 3…"** (slot `no-rig`, không mount) | 0 clip · rest 0 · wj 0 |
| nv2_1.glb (37.613 đỉnh / 50.000 tris / 1,00 m, mesh-only) | fail 1/7 limbs → **NOT RIGGABLE ✗ advisory-only**, detail cả 2 tay "DÍNH thân", chân tách | như trên (sai → đúng) | 0 clip · rest 0 · wj 0 |
| nv2_Rigged.glb (37.637 đỉnh / 50.000 tris / 1,00 m, 21 xương) | fail 1/7 limbs → **RIGGABLE ✓** (limbs pass theo xương: 2 tay cách 0,48 m = 4,8× vai, ngoài vai 19 cm; chân cách 0,20 m) | compared **0** ("Không biến dạng 0.0°" rỗng) → **compared 21, maxDeg 0,04°, Test Rig 75 PASS, Mapping 83% PASS (19/23), Neck FAIL, Poses 13/14** (Squat fail) | 0 clip · **rest 21 · wj 21** |
| boss1_rigged_14clips_SMOOTHED.glb (38.764 đỉnh / 50.000 tris / 1,00 m, 22 xương) | fail 2/7 (limbs + facing) → **NOT RIGGABLE ✗ advisory-only, lỗi duy nhất `facing_wrong`** (limbs pass theo xương: tay 0,71 m = 8,9× vai, ngoài vai 31 cm; chân 0,32 m) | compared **0** → **compared 22, maxDeg 0,03°, Test Rig 76 PASS, Mapping 91% PASS (21/23), Neck PASS, Poses 11/14** (Leg L/R raise 90° + Knee L bend 90° fail) | **14 clip giữ lại** (Attack_Punch, Attack_Slash, Cast, Crouch, Death, Hit, Idle, Jump, Kick, Run, Sit, Taunt, Walk, Wave) · **rest 22 · wj 22** |
| nv3_NeckFix.glb (46.807 đỉnh / 55.184 tris / 1,00 m, mesh-only) | fail 1/7 limbs → **NOT RIGGABLE ✗ advisory-only** (`limbs_not_separated`) | "Chưa có model" (sai) → **báo đúng "chưa có rig"** (slot `no-rig`) | 0 clip · rest 0 · wj 0 |

Ghi chú đo thật (không phải hồi quy): nv2_Rigged Neck FAIL (`neckCounts [0,0,0]`, "Skeleton not usable: Neck has no surrounding geometry"); boss1 leg-raise/knee pose fail; nv2_Rigged Squat fail — đều là số đo thật của file, đã có từ trước, không phải do vòng sửa gây ra.

### Layout 4 cỡ (2026-12-01, `fix/probe-layout.mjs`)

360×800 (điện thoại), 768×1024, 1280×900, 1920×1080: **không tràn ngang ở cỡ nào** (`scrollWidth == innerWidth`), 0 page error. Ảnh 360px đã tự xem: 1 cột, không chồng lấn.

## Phase B — Auto Pipeline chạy hết 5 bước (XONG 2026-12-01 ~07:57–08:20 +07)

Harness: `fix/probe-autopipe.mjs` (1 file / 1 tiến trình — browser từng chết dưới tải nặng khi chạy nhiều file liền; chờ tối đa 1800 s/file; bắt sự kiện download, lưu GLB vào `fix/downloads/<key>.glb`, parse lại bằng `test/glb-read.js` để đếm animation thật trong file). Thứ tự: thandieu (FBX — điểm sửa chính) → nv2_Rigged → boss1 → nv3 → nv2_1.

| File | Auto Pipeline 5 bước | Thời gian | Export GLB (clip thật trong file) |
|---|---|---|---|
| thandieu | ✅ **XONG 121,5 s** — Check NOT RIGGABLE advisory (chạy tiếp) · Remesh không cần (41.882 ≤ 300.000 tris) · **Auto-Rig 64 xương, Test Rig 77/100 trong 69,7 s** · +3 preset · T2M prime +2 clip (10 credit) · Export 1 GLB 5 clip 6,76 MB · tổng 21 credit | 121,5 s (probe 135,8 s) | ✅ **5 clip thật trong file**: `basic_walk`, `basic_run`, `stretch_morning`, `Nhảy lên (T2M prime)`, `Xoay người (T2M prime)` — file `downloads/thandieu.glb` 7.091.796 B, 0 console/page error |
| nv2_Rigged | ✅ **XONG 205,8 s** — Check **RIGGABLE ✓** · Remesh không cần · **Auto-Rig 64 xương, Test Rig 72/100 trong 78,2 s** · +3 preset · T2M prime +2 clip · Export 1 GLB 5 clip 2,97 MB · tổng 21 credit | 205,8 s (probe 215,5 s) | ✅ **5 clip thật trong file**: `basic_walk`, `basic_run`, `stretch_morning`, `Nhảy lên (T2M prime)`, `Xoay người (T2M prime)` — file `downloads/nv2_rigged.glb` 3.114.664 B, 0 console/page error |
| boss1 | ✅ **XONG 151,1 s** — Check NOT RIGGABLE (`facing_wrong`) advisory (chạy tiếp) · Remesh không cần · **Auto-Rig 64 xương, Test Rig 67/100 trong 60,8 s** (khớp số builder 1) · +3 preset · T2M prime +2 clip · **Export 1 GLB 19 clip, 3,96 MB (gồm 14/14 clip gốc)** · tổng 21 credit | 151,1 s (probe 162,3 s) | ✅ **19 clip thật trong file**: 5 mới (`basic_walk`, `basic_run`, `stretch_morning`, `Nhảy lên (T2M prime)`, `Xoay người (T2M prime)`) **+ 14 gốc** (`Attack_Punch`, `Attack_Slash`, `Cast`, `Crouch`, `Death`, `Hit`, `Idle`, `Jump`, `Kick`, `Run`, `Sit`, `Taunt`, `Walk`, `Wave`) — file `downloads/boss1.glb` 4.152.112 B, 0 console/page error. **Trước sửa: export chỉ 5 clip.** |
| nv3_NeckFix | ✅ **XONG 173,3 s** — Check NOT RIGGABLE (`limbs_not_separated`) advisory (chạy tiếp) · Remesh không cần · **Auto-Rig 64 xương, Test Rig 76/100 trong 83,6 s** (khớp số builder 1) · +3 preset · T2M prime +2 clip · Export 1 GLB 5 clip 3,58 MB (khớp số builder 1) · tổng 21 credit | 173,3 s (probe 183,7 s) | ✅ **5 clip thật trong file**: `basic_walk`, `basic_run`, `stretch_morning`, `Nhảy lên (T2M prime)`, `Xoay người (T2M prime)` — file `downloads/nv3_neckfix.glb` 3.754.484 B, 0 console/page error |
| nv2_1 | ✅ **XONG 190,2 s** — Check NOT RIGGABLE (`limbs_not_separated`) advisory (chạy tiếp) · Remesh không cần · **Auto-Rig 64 xương, Test Rig 81/100 trong 83,6 s** (khớp số builder 1) · +3 preset · T2M prime +2 clip · Export 1 GLB 5 clip 3,11 MB · tổng 21 credit | 190,2 s (probe 198,5 s) | ✅ **5 clip thật trong file**: `basic_walk`, `basic_run`, `stretch_morning`, `Nhảy lên (T2M prime)`, `Xoay người (T2M prime)` — file `downloads/nv2_1.glb` 3.257.788 B, 0 console/page error. **Lưu ý:** 2 lần chạy bằng Chromium đầy đủ đều chết ở bước Xuất GLB (~60–70 s, browser/context đóng, không page error — tải VM cao, load avg ~21); lần 3 dùng headless shell nhẹ hơn + viewport 1024×768 thì xong. Không phải lỗi code trang (cùng bước export đã xong trên 4 file kia + thandieu 125k đỉnh). |

Số builder 1 đo trước vòng sửa (để đối chiếu): boss1 xong 490,6 s (Auto-Rig 64 xương, Test Rig 67/100, +3 preset, T2M +2 clip, export 1 GLB 5 clip 2,86 MB, 21 credit); nv3_NeckFix xong 708,6 s (Test Rig 76/100, export 3,58 MB); nv2_1 tới Bước 4 (Auto-Rig 64 xương 205,8 s, Test Rig 81/100, mapping 19/23) rồi browser chết nên export chưa đo; nv2_Rigged autopipe chưa đo; thandieu DỪNG ở validation ([400] invalid_file_format).

Kết quả thực tế (đo 2026-12-01): **cả 5 file chạy hết 5 bước**; thandieu FBX xong 121,5 s (trước đây dừng ở validation); boss1 export **19 clip = 5 mới + 14 gốc** (trước đây chỉ 5); nv3 export 5 clip 3,58 MB khớp số builder 1; nv2_1 xong ở lần chạy thứ 3 (headless shell) sau 2 lần browser chết ở bước export dưới tải VM cao — xem ghi chú ở dòng nv2_1. Test Rig Auto-Rig khớp số builder 1 trên cả 3 file đã đo trước (boss1 67, nv3 76, nv2_1 81).

## Giới hạn còn lại

1. Mesh-only nv2_1/nv3 vẫn fail limbs (tay áp sát thân, không có khe hở) — hành vi đúng của Meshy, giờ chỉ là advisory, không chặn pipeline.
2. Export clip gốc map theo tên, không chuyển đổi tư thế nghỉ — kiểm bằng mắt trước khi dùng (xem mục 5).
3. Lát gối 25–35% có thể bắt tay rất dài (tay boss1 chạm y=0,27) — đường xương được ưu tiên khi file đã rig, nên không ảnh hưởng file rigged.
4. nv2_Rigged Neck FAIL + các pose fail (Squat; boss1 leg raise/knee) là số đo thật của file gốc, không phải hồi quy của vòng này.
5. Chưa kiểm trên điện thoại thật (chỉ headless Chromium trên VM) — cần user thử trên GitHub Pages sau khi đẩy (chưa đẩy).

## Hiệu đính khi đưa vào repo (builder 4, kiểm tổng 2026-12-01)

1. **Bảng Phase A, dòng thandieu — đã sửa:** bản gốc ghi sau sửa "lỗi duy nhất `limbs_not_separated`". Sai: `thandieu-fix-fast.json` (mục `rigcheck.resultHtml`) cho thấy sau sửa thandieu **vẫn fail 2/7** — `limbs_not_separated` VÀ `facing_wrong` (+x, xoay -90° quanh Y), giống hệt trước sửa; chỉ có hiển thị đổi sang advisory + pipeline chạy tiếp. Nguyên nhân nhầm: dòng tóm tắt của trang chỉ hiện 1 code đầu tiên (`rc.errorCode`, xem `js/meshy-pipeline.js` dòng ~822: `lỗi: ${rc.errorCode}`), còn danh sách chi tiết vẫn liệt kê cả 2 check ✗. Các dòng boss1 ("lỗi duy nhất `facing_wrong`") và nv2_1/nv3 ("lỗi duy nhất `limbs_not_separated`") đã kiểm lại đúng với JSON — chỉ dòng thandieu sai.
2. **Đối chiếu chéo (builder 4):** mọi số còn lại đã khớp với `measure/SUMMARY.md`, `adapter/NOTES.md` và JSON trong `fix/` — Rigging Check (nv2_Rigged RIGGABLE, tay 0,48 m = 4,8× vai; boss1 tay 0,71 m = 8,9×, chân 0,32 m), Rigbiendang (nv2_Rigged compared 21, maxDeg 0,04°, Test Rig 75, Mapping 83%, Neck FAIL, Poses 13/14 Squat; boss1 compared 22, maxDeg 0,03°, Test Rig 76, Mapping 91%, Neck PASS, Poses 11/14), Auto Pipeline 5 file (121,5 / 205,8 / 151,1 / 173,3 / 190,2 s; Test Rig Auto-Rig 77 / 72 / 67 / 76 / 81 khớp số builder 1 trên 3 file đã đo trước), export GLB (boss1 19 clip = 5 mới + 14 gốc, 4.152.112 B; 4 file còn lại 5 clip mỗi file — đã parse lại độc lập bằng `test/glb-read.js`). Test `node test/test-meshy-pipeline.js` chạy lại: **492 PASS / 0 FAIL**.
3. **Slot Rigbiendang kiểm lại (builder 4, `fix/probe-verify-slot.mjs` → `fix/verify-slot.json`):** pending (chưa model) / no-rig (nv2_1 mesh-only, báo đúng "chưa có rig") / ok (nv2_Rigged, mount thật, runTestRig thật 13/14, compared 21) — khớp hoàn toàn số builder 3, 0 console/page error.

## Bằng chứng

- Đo + fix: `~/workspace/meshy-pipeline-fix-test/fix/` — `probe-fast.mjs`, `probe-autopipe.mjs`, `probe-layout.mjs`, `gap-analysis.mjs`, `gap-fine.mjs`, `gap-thin.mjs`, `gap-knee2835.mjs`, `test-meshy-pipeline-after-fix.log`, `*-fix-fast.json`, `*-fix-*.png`, `layout-*.png`, `layout-check.json`, `*-fix-autopipe.json`, `downloads/*.glb`.
- Ảnh đã tự xem bằng mắt: `thandieu-fix-rigcheck.png`, `nv2_rigged-fix-rigbiendang.png`, `boss1-fix-rigcheck.png`, `nv3_neckfix-fix-rigbiendang.png`, `layout-360x800-phone.png`, `boss1-fix-autopipe.png` (hiện rõ "Auto Pipeline xong trong 151.1s … Export: 1 file GLB, 19 clip, 3.96 MB (gồm 14/14 clip gốc…)") — hiển thị đúng, không tràn/không chồng ở 1280×900 và 360px.
- Số đo gốc (builder 1): `~/workspace/meshy-pipeline-fix-test/measure/SUMMARY.md`.
- Test: `node test/test-meshy-pipeline.js` trong `~/workspace/Demo-Game3D` → **492 PASS / 0 FAIL**.
