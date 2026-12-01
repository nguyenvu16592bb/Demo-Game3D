# Auto Gen Rig AI Pro — Sinh Rig từ dữ liệu AutoClaw

Trang: `tools/autorig-rig-generator.html` · App JS: `js/autorig-rig-generator.js` · Test: `test/test-autorig-rig-generator.js` (106 PASS / 0 FAIL) · Ngày kiểm trình duyệt: 2026-12-01.

> **Không API key, không model cloud, không tài khoản AutoClaw — đo và sinh rig bằng luật đo được trong trình duyệt.** Cách AutoClaw ở đây là vòng lặp agent theo luật đo được: đo → đặt → kiểm → sửa → đo lại. User đã quyết không tạo Meta Model API key ngày 2026-11-23 — trang này không gọi bất kỳ API ngoài nào.

## 1. Phương pháp — 6 bước trong trình duyệt

| # | Bước | Làm gì (tái dùng module nào) | Đầu ra hiện trên trang |
|---|---|---|---|
| 1 | **import** | Nhập GLB / FBX / .blend, local only (`js/import.js`, `js/blend-import.js`) | Tên file, số verts, số xương GT của file nhập, facing, chiều cao H |
| 2 | **measure** | Đo landmark từ mesh (`js/autorig-measure.js`, chạy trong worker `js/autorig-genai-worker.js`) | Bảng landmark: vị trí (m), độ tin cậy, cách đo (đo được / đoán fallback-ratio) |
| 3 | **calibrate** | Đọc bảng hiệu chuẩn live từ `js/autorig-calibration.js` (contract builder 1: `CALIBRATION_TABLE`, `FORMS`, `getCalibration`, `correctPlacement`, `calibrationErrorMm`, `measureErrorMm`); chọn form theo alias, nếu không khớp thì theo dải chiều cao của module | Bảng hiệu chuẩn live: ratio predicted (m) / measured GT (m) / ratio error (mm) / correction (m) từng khớp, kèm câu ghi rõ đường nào đã dùng |
| 4 | **build** | Đặt xương + hiệu chỉnh + dựng rig + skin (`js/autorig-place.js` — hiệu chuẩn áp NGAY TRONG place, trang không áp lại để tránh nhân đôi offset) | Bảng 64 xương đã đặt (vai trò, vị trí, nguồn đo/đoán) + dòng ghi rõ đã áp bao nhiêu hiệu chỉnh |
| 5 | **verify** | Test Rig + mapping + neck-check + 14 pose (`js/autorig-verify.js`) + sai số từng khớp (mm) so với (a) vị trí chuẩn hiệu chuẩn và (b) rig gốc của file nhập (map role → tên xương GT bằng `autoMap`/`autoMapQuadruped`) | Bảng cổng kiểm, bảng sai số (a) + (b); nếu cổng nào fail thì DỪNG và hiện rõ "DỪNG Ở BƯỚC NÀY — KHÔNG GIẢ VỜ XONG" |
| 6 | **export** | Xuất GLB rig-only (không clip) bằng `GLTFExporter` + tải JSON khớp + link script Blender 5.1 `scripts/autorig_generate_rig_blender51.py` để lấy FBX | Tên file, dung lượng, đọc lại được: nodes / skinned / bones / clips |

**Vòng sửa:** tối đa N vòng (chọn 1–5, mặc định 3). Mỗi vòng ghi rõ: điểm số, cổng nào pass, và từng lần snap-to-landmark đã làm (`buildFixRoundLog`); khớp không sửa được ghi rõ lý do (`re-measure-returned-null`, `max-rounds-reached`…).

**Nút chạy lâu:** thanh loading % + tên bước + ETA khi đo được (không thì thời gian đã chạy) + nút **Hủy thật** (AbortSignal; worker bị terminate khi hủy; các bước đã xong vẫn giữ nguyên). Đã kiểm bằng trình duyệt: bấm Hủy giữa bước measure của boss1 → dừng đúng, trạng thái "Đã hủy — các bước đã xong vẫn giữ nguyên", nút Sinh Rig bật lại, 0 lỗi console.

## 2. Bảng hiệu chuẩn — số thật

### 2.1. Kết quả âm tính đã biết — đo landmark THUA tỉ lệ chiều cao cũ trên chibi nv2

Bảng gốc trong `docs/AUTORIG-PRO-GENAI.md` §8.2 (21 khớp thật của `nhanvat2_Rigged.glb`, vai trò map qua `autoMap`); cột "đo" = khớp đặt từ landmark đo được, cột "cũ" = đặt bằng tỉ lệ chiều cao:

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

**Trung bình 19 khớp: đo 99,2 mm / tối đa 225,2 mm; cũ 66,6 mm / tối đa 102 mm — tỉ lệ chiều cao cũ TỐT HƠN trên file chibi nv2 này.** Nguyên nhân: cổ tay trái sụp về tâm thân (tay ngắn áp sát thân, trace theo thân thất bại); vai đo ≠ vai GT một phần do định nghĩa (vai đo = điểm gắn tay ngoài x=±0,110; vai GT = khớp clavicle trong x=±0,050); chân là fallback ở cả hai cách nên sai số chân = baseline tỉ lệ, riêng thighL 225,2 mm là hipL đo được nhưng đặt sai hướng. Trang mới hiện rõ điểm này trong hộp cảnh báo ở đầu bảng hiệu chuẩn, không giấu.

### 2.2. Bảng hiệu chuẩn live — số đo từ 4 lần chạy trình duyệt thật (2026-12-01)

Mỗi form là một hàng trong `CALIBRATION_TABLE` của `js/autorig-calibration.js`. Cột "ratio error" = sai số của vị trí dự đoán bằng tỉ lệ chiều cao so với vị trí GT đã đo (càng lớn càng cần hiệu chỉnh).

| Form (file) | H (m) | n khớp | Ratio error mean / max (mm) | Hiệu chỉnh place đã áp |
|---|---|---|---|---|
| Chibi 1,0 m (nv2) | 1,00 | 21 | 63,6 / 102,0 (shoulderL/R) | 0 — xem §5, compound-id |
| Quai 2 chân, boss1 (boss1) | 1,00 | 21 | 142,6 / 291,3 (handL/R) | 10 (Root, Pelvis, Thigh_L/R, Calf_L/R, Foot_L/R, Toe_L/R) |
| Người chuẩn 1,8 m, Mixamo X-Bot (thandieu-Mixamo.fbx) | 1,8092 | 18 | 84,8 / 162,6 (upperArmL/R) | 10 (Root, Pelvis, Thigh_L/R, Calf_L/R, Foot_L/R, Toe_L/R) |
| Thú 4 chân, soidown | 0,8125 | 21 | 223,7 / 335,2 (head) | 0 — xem §5, compound-id |

Chi tiết ratio error (mm) từng khớp — chibi nv2: hips 50,0 · spine 42,4 · spine2 28,3 · neck 63,2 · head 41,2 · shoulderL/R 102,0 · upperArmL/R 64,0 · foreArmL/R 86,0 · handL/R 91,7 · thighL/R 64,0 · calfL/R 57,4 · footL/R 46,9 · toeL/R 43,6. Boss1: hips 102,0 · spine 53,2 · chest 78,1 · neck 92,2 · head 144,2 · shoulderL/R 117,5 · upperArmL/R 102,0 · foreArmL/R 240,5 · handL/R 291,3 · thighL/R 142,6 · calfL/R 133,2 · footL/R 115,7 · toeL/R 119,3. Mixamo: hips 103,5 · spine 61,7 · spine2 13,7 · chest 35,3 · neck 64,6 · head 32,4 · shoulderL/R 160,7 · upperArmL/R 162,6 · thighL/R 75,7 · calfL/R 51,3 · footL/R 56,4 · toeL/R 100,9. Soidown: pelvis 210,8 · spine01 115,4 · chest 230,3 · neck 276,6 · head 335,2 · shoulderFL/FR 200,1 · elbowFL/FR 226,3 · wristFL/FR 220,1 · pawFL/FR 193,5 · hipHL/HR 228,8 · kneeHL/HR 211,8 · ankleHL/HR 226,4 · pawHL/HR 258,1. Lưu ý: bảng soidown là 1 file nguồn duy nhất, chưa cross-validate — các correction lớn (mean 223,7 mm) là đúng ý nghĩa của bảng, không phải lỗi.

## 3. Kết quả trình duyệt thật (headless Chromium, server local, three@0.160.0)

Bằng chứng: `~/workspace/autorig-rig-generator-test/page/` — `run-{nv2,cancel,boss1,mixamo,soidown}.json`, `shots/` (layout 390/768/1280/1919 + run-*-1280), `downloads/` (2 GLB đã xuất). 0 console error, 0 page error trong mọi lần chạy.

### 3.1. Tổng kết 4 file

| File | Kết quả | Test Rig | Mapping | Neck | Poses | Vòng sửa |
|---|---|---|---|---|---|---|
| `nhanvat23/nhanvat2_Rigged.glb` (37.637 verts, 21 GT bones) | DỪNG ở verify | 67/100 ❌ | 23/23 ✅ | ❌ "Skeleton not usable: Neck has no surrounding geometry…" | 13/14 ✅ | 3 |
| `boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb` (38.764 verts, 22 GT bones) | XONG, đã xuất GLB | 86/100 ✅ | 23/23 ✅ | ✅ | 13/14 ✅ | 3 |
| `user/files/thandieu-Mixamo.fbx` (125.646 verts, 0 GT bones — mesh-only, xem §5) | XONG, đã xuất GLB | 73/100 ✅ | 23/23 ✅ | ✅ | 12/14 ✅ | 3 |
| `nhanvat23/soidown_NeckFix_v3_Rigged.glb` (46.324 verts, 21 GT bones), form=quadruped | DỪNG ở verify | 85/100 ✅ | 25/25 ✅ | ✅ | **4/14 ❌** | 3 |

### 3.2. Sai số đặt khớp (mm) — so với rig gốc của file nhập (bảng b)

**nv2** (n=19/64 · mean 101,4 · max 225,2 Thigh_L): Pelvis 50,0 · Neck01 63,2 · Head 117,3 · Clavicle_L/R 175,4 · UpperArm_L/R 102,3 · ForeArm_L 128,5 · ForeArm_R 86,0 · Hand_L 180,8 · Hand_R 103,3 · Thigh_L 225,2 · Thigh_R 62,1 · Calf_L 114,8 · Calf_R 57,4 · Foot_L 48,3. (Số sau verify — hơi khác §2.1 vì verify đã snap một số khớp: ví dụ UpperArm 102,3 thay vì 87,9/83,9.)

**boss1** (n=21/64 · mean 97,1 · max 309,0 Hand_R): Pelvis 0,0 · Spine01 193,0 · Chest 141,5 · Neck01 202,4 · Head 63,8 · Clavicle_L/R 100,3 · UpperArm_L 93,2 · UpperArm_R 96,3 · ForeArm_L 219,5 · ForeArm_R 244,3 · Hand_L 276,0 · Hand_R 309,0 · Thigh_L/R 0,0 · Calf_L/R 0,0 · Foot_L/R 0,0. Chân = 0,0 vì hiệu chỉnh đã kéo đúng GT; tay boss (arms-out ~40°) vẫn lệch lớn — tay là điểm yếu còn lại.

**Mixamo**: file mesh-only, không có GT để so — bảng hiệu chuẩn là tham chiếu duy nhất (bảng a: form standard · H=1,8 m · n=18 · mean 108,0 · max 305,2: Pelvis 0,0 · Spine01 25,5 · Spine02 76,4 · Chest 83,4 · Neck01 60,1 · Head 213,5 · Clavicle_L/R 305,2 · UpperArm_L/R 232,1).

**soidown** (n=21/26 · mean 165,5 · max 420,0 Neck): Pelvis 230,1 · Spine01 63,2 · Chest 97,7 · Neck 420,0 · Head 133,2 · Shoulder_L 330,0 · FrontUpper_L 268,3 · FrontLower_L 135,9 · FrontPaw_L 23,1 · Shoulder_R 269,7 · FrontUpper_R 298,6 · FrontLower_R 176,5 · FrontPaw_R 21,0 · Hip_L 272,7 · HindUpper_L 171,7 · HindLower_L 49,8 · HindPaw_L 8,4 · Hip_R 280,1 · HindUpper_R 172,8 · HindLower_R 50,0 · HindPaw_R 3,2. Cổ/vai trước lệch lớn — khớp với ratio error lớn ở §2.2; chân sau (paw) lại rất chính xác (3–50 mm).

Bảng (a) — so với vị trí chuẩn hiệu chuẩn: nv2 form chibi H=1 m n=21 mean 96,9 / max 225,2; boss1 form boss-biped H=1 m n=21 mean 97,1 / max 309,0; Mixamo form standard H=1,8 m n=18 mean 108,0 / max 305,2; soidown form quadruped H=0,8125 m n=21 mean 165,5 / max 420,0.

### 3.3. Thời gian chạy từng bước (giây)

| File | import | measure | calibrate | build | verify | export | Tổng wall |
|---|---|---|---|---|---|---|---|
| nv2 | 1,1 | 11,5 | 4,0 | 7,7 | 34,5 | — (dừng ở verify) | 58,9 |
| boss1 | 0,6 | 6,7 | 2,1 | 4,2 | 34,4 | 50,1 | 98,4 |
| Mixamo | 1,2 | 10,4 | 1,9 | 13,3 | 83,3 | 21,2 | 131,9 |
| soidown (lần 2) | 1,3 | 22,0 | 8,9 | 10,1 | 57,2 | — (dừng ở verify) | 99,7 |
| soidown (lần 3, chụp CDP) | 1,7 | 26,1 | 12,2 | 23,7 | 65,0 | — | 128,9 |

Verify là bước đắt nhất (34–83 s); export GLB boss1 50,1 s (mesh 38.764 verts, GLB 3 MB). Thời gian measure/build/verify dao động giữa các lần chạy theo tải máy (soidown measure 20,9 → 22,0 → 26,1 s).

### 3.4. GLB đã xuất — kiểm lại độc lập (Node parseGLB, không qua loader của trang)

| File xuất | Dung lượng | Nodes | Mesh | Skinned | Bones | Clips | Weight |
|---|---|---|---|---|---|---|---|
| `boss1_rigged_14clips_SMOOTHED-autorig-riggen.glb` | 3.106.608 B (3.034 KB) | 66 | 1 | 1 | 64 | 0 (rig-only, đúng thiết kế) | tổng/đỉnh 1,000 · 0 đỉnh weight 0 |
| `thandieu-Mixamo-autorig-riggen.glb` | 7.050.160 B (6.885 KB) | 66 | 1 | 1 | 64 | 0 (rig-only) | tổng/đỉnh 1,000 · 0 đỉnh weight 0 |

Cả hai file đều đọc lại được trong trang (67 nodes theo đếm của GLTFLoader — gồm root — 1 skinned, 64 bones, 0 clip). File trong `page/downloads/`.

### 3.5. Ảnh chụp — đã tự xem

- `shots/layout-390.png`, `layout-768.png`, `layout-1280.png`, `layout-1919.png` (chụp lại sau khi sửa lỗi empty-state, xem §4): không tràn ngang ở cả 4 cỡ (`scrollW == innerW`), bảng hiệu chuẩn đọc được, không nút chồng nhau. Lưu ý: tab nav "Auto Gen Ri…" bị cắt ở 390 px — đây là trait sẵn có của nav dùng chung (main.css, xem cả ảnh genai `layout-390.png` cũng vậy), không phải lỗi của trang này.
- `shots/run-nv2-1280.png`: mô hình goblin chibi hiện rõ trong viewport, bảng hiệu chuẩn 21 dòng, 2 bảng sai số, cổng kiểm, vòng sửa — đã xem.
- `shots/run-boss1-1280.png`: boss hiện rõ, thanh tiến độ 100% "Xong trong 1 ph 38 s", toàn bộ cổng Đạt — đã xem.
- `shots/run-mixamo-1280.png`: nhân vật Mixamo hiện rõ, 100%, cổng Đạt — đã xem.
- `shots/run-soidown-1280.png`: sói hiện rõ, form "Thú 4 chân", cổng poses 4/14 đỏ — đã xem. (Ảnh này chụp bằng CDP `Page.captureScreenshot` vì Playwright screenshot treo 2 lần ở "waiting for fonts to load" trên trạng thái sau chạy của file này; xem §5.)
- `shots/run-cancel-1280.png`: trạng thái sau khi bấm Hủy — đã xem.

## 4. Sửa trong quá trình kiểm

1. **Bảng sai số GT từng khớp ban đầu n=0/64** — nguyên nhân: map role qua `mapping.map` của verify (role → tên xương rig MỚI, không khớp tên xương GT). Sửa: map role → tên xương GT bằng `autoMap`/`autoMapQuadruped` trên `Object.keys(S.gtBones)` rồi mới `computeJointErrors`. Node probe xác nhận nv2: mean 99,2 / max 225,2 khớp §8.2.
2. **Empty-state bị toolbar che** (ảnh layout đầu tiên: "Chưa tải mô hình" nằm sau 2 nút toolbar ở cả 4 cỡ) — nguyên nhân: id của trang là `rg-viewport`/`rg-empty-state` nên selector `#viewport`/`#empty-state` của main.css không áp vào; `.toolbar` absolute vẫn áp (class). Sửa bằng CSS cục bộ trong `<style>` của trang: `#rg-viewport { height: 420px; overflow: hidden; … }` + `#rg-empty-state { position: absolute; inset: 0; display: flex; … justify-content: center; }` + media 320 px dưới 900 px. Đã chụp lại 4 cỡ và xem lại — hết chồng.
3. **Race thoáng qua trong lúc builder 1 sửa file live**: lần chạy nv2 thứ 2 fail `form is not defined`, cổng trống, trong khi `js/autorig-verify.js` / `js/autorig-calibration.js` / `js/autorig-place.js` đang bị sửa (23:44–23:47 UTC 2026-11-30). Cùng code pass ở Node và pass lại ở trình duyệt sau khi file ổn định (~23:49, không đổi từ 23:48:07) — coi là race do sửa file giữa chừng, cùng pattern với `docs/AUTORIG-PRO-GENAI.md` §4.3, không phải bug của trang này.

## 5. Giới hạn thật

- **Đo landmark thua tỉ lệ chiều cao trên chibi nv2** (§2.1): đo 99,2 / tối đa 225,2 mm so với cũ 66,6 / tối đa 102 mm. Trang hiện rõ, không giấu. Cải thiện thuộc về module đo, không sửa trong hạng mục này.
- **Khoảng trống compound variant-id ↔ calibration alias (vấn đề cấp coordinator):** `measureLandmarks` trả về form id dạng `'chibi-thin-short-arms-big-head-no-neck'` (nv2) / tương tự cho soidown, không có trong `FORM_ALIASES` của module hiệu chuẩn nên `getCalibration()` trả null và `correctPlacement()` từ chối fallback chiều cao với id lạ không-null. Trang workaround trung thực: `pickCalibrationForm` thử alias trước, rồi dùng dải chiều cao theo đúng quy tắc của module (chibi 0,85–1,15 m, standard 1,62–1,92 m) và ghi rõ đường nào đã dùng trong UI (nv2: "Dạng đo ra 'chibi-thin-…' không có trong bảng alias — dùng chiều cao H=1.00 m để chọn form 'Chibi 1,0 m'"). Hệ quả: **bước hiệu chuẩn HIỂN THỊ đúng bảng, nhưng bước đặt xương (place) KHÔNG áp hiệu chỉnh** trên nv2 và soidown (0 correction) — chỉ boss1 và Mixamo được áp 10 corrections vì alias của chúng khớp. Cần builder 1 / coordinator quyết: thêm alias cho compound id, hoặc cho `correctPlacement` nhận height-fallback.
- **FBX chỉ qua script Blender 5.1:** trình duyệt không xuất FBX trực tiếp. Trang ghi rõ + link `scripts/autorig_generate_rig_blender51.py` kèm chip kiểm tra script có trên máy chủ (đã hiện "Script đã có trên máy chủ" trong lần kiểm). Script này là của builder 2, chưa được chạy thử trong hạng mục này.
- **Cổng poses dùng pose 2 chân nên soidown 4 chân không thể pass** (4/14): đây là giới hạn của module verify, không phải của rig — Test Rig 85, mapping 25/25, neck đều pass. Cần verify có bộ pose quadruped riêng thì soidown mới xuất được.
- **Xuất GLB rig-only, không kèm clip:** 0 animation trong file xuất, đúng thiết kế (clip Walk nằm ở trang Auto Rig Pro Gen AI).
- **thandieu-Mixamo.fbx là mesh-only:** file 6.531.724 B, FBX 7300, parse bằng three r160 FBXLoader (cả trong trình duyệt lẫn Node) chỉ ra 1 Mesh `Modelthan_dieu`, 0 xương, 0 animation — nên không có GT để so sai số từng khớp. (Lưu ý: ghi chú nguồn trong bảng hiệu chuẩn standard nói file này có "65 bones" — mâu thuẫn với kết quả parse ở đây; có thể ghi chú đó chỉ một file Mixamo khác. Cần builder 1 xác nhận lại nguồn của form standard.)
- **Chưa kiểm trên điện thoại thật:** mọi số trên là headless Chromium trên VM + server local. Trang dùng cùng layout với trang genai (đã mở được trên GitHub Pages), nhưng chưa có báo cáo test điện thoại cho trang này.
- **Chụp ảnh soidown bằng Playwright treo 2 lần** ở "waiting for fonts to load" (timeout 25–30 s) dù lần chạy đã xong và dữ liệu đã lưu; chỉ xảy ra với trạng thái sau chạy của file soidown (3 file còn lại chụp fullPage bình thường). Ảnh cuối lấy bằng CDP `Page.captureScreenshot` (bypass font-wait). Nguyên nhân gốc chưa xác định — nghi ngờ liên quan đến trạng thái trang sau verify của file này, cần xem lại nếu tái hiện.
- **`node test/test-i18n.js` = 45 PASS / 3 FAIL** — 3 FAIL là literal tiếng Việt hardcode sẵn trong `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` (file của builder khác, cấm đụng); không liên quan đến key mới của trang này (dict 1615 key sau khi thêm).

## 6. File giao (chưa đẩy GitHub — theo lệnh)

| File | Dung lượng | Ghi chú |
|---|---|---|
| `tools/autorig-rig-generator.html` | 11.784 B | Trang mới; layout mirror trang genai; CSS cục bộ sửa empty-state (§4.2) |
| `js/autorig-rig-generator.js` | 56.565 B | App JS + logic thuần (Node-safe); tái dùng `autorig-pipeline`, `autogen-progress`, `autorig-genai-worker`, `measure/place/verify`, `mapping`, `import/export`, `blend-import` |
| `test/test-autorig-rig-generator.js` | 21.119 B | **106 PASS / 0 FAIL** (chạy 2026-12-01 ~00:00 +07); ghi `test/test-autorig-rig-generator.json` |
| `index.html` | +1 dòng | Sau card animation-spline, link `tools/autorig-rig-generator.html`, key `homeCardAutoRigGenerator` / `homeCardAutoRigGeneratorDesc` |
| `js/i18n.js` | +key `rg*` | Chỉ THÊM trong khối AUTORIG-GEN, VI + EN cùng bộ; không đổi key cũ |
| `docs/AUTORIG-RIG-GENERATOR.md` | (file này) | |

Không đụng file cấm: `tools/mocap-skinbind.html`, `js/mocap-skinbind-*.js`, `test/test-mocap-skinbind*.js`, `docs/MOCAP-SKINBIND.md`, `tools/fbx-mocap-*.html`, `tools/fbx-motion-library.html`, `js/fbx-mocap-*.js`, `test/test-fbx-mocap*.js`, `docs/FBX-MOCAP.md`, `docs/FBX-BLENDER51.md`, `tools/animation.html`, `js/app.js`, `js/mapping.js`, `js/viewer.js`, `js/mocap-import.js`, `js/autorig-calibration.js` / `js/autorig-measure.js` / `js/autorig-place.js` / `js/autorig-verify.js`, `scripts/*.py`, `tools/autorig-genai.html`, `js/autorig-genai.js`. Chỉ đọc để tái dùng.

## 7. Chạy test

```bash
node test/test-autorig-rig-generator.js   # 106 PASS / 0 FAIL
node --check js/autorig-rig-generator.js  # OK
node --check js/i18n.js                  # OK
~/workspace/animation-redesign-test/run-full-suite.sh   # xem báo cáo của coordinator
```

Bằng chứng trình duyệt: `~/workspace/autorig-rig-generator-test/page/` (`browser-results.json`, `run-{nv2,cancel,boss1,mixamo,soidown}.json`, `shots/`, `downloads/`); probe: `~/workspace/autorig-rig-generator-test/{probe.mjs,probe-run.mjs,probe-soidown-shot.mjs,debug-load.mjs,node-probe.mjs,layout-shot.mjs}`.
