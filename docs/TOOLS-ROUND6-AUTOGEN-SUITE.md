# Auto Gen Suite — 8 mục tự động hóa + thanh tiến độ

Tài liệu cho bộ Auto Gen (Round 6, 2026-11-29). Tất cả đều là tính năng
mới của clone — trang thật 3DLabTools không có các nút này. Mỗi mục là 1
module pure mới trong `js/autogen-*.js` + nối dây tối thiểu trong
`tools/animation.html` / `js/app.js` / `js/i18n.js` (vùng đánh dấu
`// === AUTO-GEN SUITE ===`). Không sửa file của builder BasicRig,
builder video-mocap Auto Gen, `js/auto-rig*.js`, `js/accurig*.js`,
`js/auto-weights.js` (chỉ đọc/tái dùng).

## 1. Auto Gen — File → Animation (`js/autogen-master.js`)

Một bấm làm hết: Auto Rig (tái dùng `runAutoRigPipeline` qua hàm đã
export, không copy code) → Test Rig → Auto Gen sửa rig nếu < 70 (tối đa
3 vòng, chunked) → tự sửa Mapping (mục 3) → Retarget clip tốt nhất
(thử `basic_idle`, `basic_wave`, `basic_walk`, `basic_attack`, dừng sớm
khi gặp clip Ready) → tự Apply nếu 0 lỗi (mục 4) → xuất GLB.

- `createMasterPipeline(api, {signal})` — `runAll()` / `runStep(step)` /
  `retryFrom(step)`. Bước lỗi dừng pipeline kèm lý do; nút "Làm lại bước
  lỗi" (`#btn-ags-retry`) chạy lại đúng bước đó rồi tiếp tục các bước sau.
  Các bước đã xong giữ nguyên. Hủy giữa các bước dừng sạch (AbortSignal).
- Tiến độ: thanh bar 0–100% theo 7 bước + % con trong từng bước
  (Test Rig theo tư thế 23 đơn vị, Auto Gen theo vòng, mapping theo ứng
  viên, retarget theo clip). Bảng báo cáo từng bước + số đo nằm trong
  `#ags-report`.
- Apply chỉ chạy trên clip TỐT NHẤT (không phải mọi clip đã thử — một
  clip FAIL trong lúc thử không chặn clip Ready).

## 2. Tự chọn profile tốt nhất (`js/autogen-profile.js`)

Chạy Test Rig trên cả 3 profile (Basic 35 / Standard 64 / Advanced 133)
trên cùng file, giữ profile điểm cao nhất (tư thế đạt trước, rồi điểm,
rồi ít xương nhất khi hòa). Báo bảng so sánh 3 profile; rig cuối =
profile thắng, áp dụng qua đúng đường `onGenerateRig()` (bind lại +
mapping lại cho xương của profile thắng) rồi đo lại Test Rig.

## 3. Tự sửa mapping (`js/autogen-mapping.js`)

Với vai trò High (mơ hồ/thiếu — kiểu Spine 1 nguồn 2 ứng viên, Chest
thiếu, lỗi thật trên file rigged 21 xương): thử lần lượt tối đa 3 ứng
viên theo độ tương tự tên + vị trí khớp, mỗi ứng viên chạy smoke
retarget 1 clip ngắn (procedural Idle) đo biến dạng; giữ ứng viên biến
dạng thấp nhất. Báo bảng ứng viên → p95 từng cái. Áp dụng bằng
`applyManualFix` (immutable — gán lại `state.mapping`).

## 4. Tự Apply retarget (`js/autogen-master.js` — `autoApplyDecision`)

Chỉ tự tick xác nhận + Apply khi validation có **0 lỗi** (Ready, hoặc
REVIEW mà issue list rỗng — vd clip attack REVIEW không lỗi). FAIL /
BLOCKED / REVIEW có lỗi → liệt kê lỗi và dừng, KHÔNG tự tick (trung thực,
theo quyết định trước đây của user).

## 5. Tự sửa trọng số theo biến dạng (`js/autogen-weights.js`)

Sau Test Rig, lấy vùng đỉnh biến dạng nặng nhất (top 3 theo p95/max),
làm mượt (Laplacian 2 vòng) + gán lại trọng số cho đỉnh lỗi về xương
đúng chuỗi giải phẫu, đo lại biến dạng trước → sau từng vùng; tối đa
3 vòng; không cải thiện thì dừng và báo. Rig tạo sẵn (generated) chưa có
mảng skin — handler tự tính skin nearest-bone từ segments (cùng phép gán
Test Rig dùng) rồi mới sửa; skin đã sửa được giữ lại qua
`state.rigAISkin` (slot skin tùy chỉnh mà `collectTestRigInput()` đọc),
file rigged import thì ghi thẳng vào attribute THREE.

## 6. Auto LOD + Texture theo ngân sách (`js/autogen-budget.js`)

- **LOD** (`tools/lod.html` + `js/lod-app.js`): nhập ngân sách tris
  (vd 25.000), thử 8 mức giữ (90% → 10%) trên mesh lớn nhất có index,
  đo silhouette (6 hình chiếu trực giao, IoU, lấy min) từng mức, chọn
  mức THẤP NHẤT còn giữ ≥ 95% hình dáng và ≤ ngân sách; mức chọn được áp
  vào slider LOD1 rồi chạy `generateAll()`. Báo bảng mức đã thử → mức
  chọn. Chạy async (yield giữa các mức) + Cancel.
- **Texture** (`tools/texture.html` + `js/texture-app.js`): nhập ngân
  sách MB, thử các combo maxDim × format × quality (tính toán thuần,
  không render), chọn mức GIẢM ÍT NHẤT còn vừa ngân sách ở chất lượng
  ≥ 95% (proxy mật độ texel): trong các mức vừa ngân sách, giữ dim lớn
  nhất và format ít mất mát nhất (png > jpg > webp, q0.85 > q0.6) —
  KHÔNG nén lossy vô ích khi bản gốc đã vừa ngân sách (proxy chỉ đo
  mật độ texel, không đo mất mát do format, nên chọn theo byte nhỏ nhất
  sẽ ép đổi format lossy dù không cần). Áp mức chọn vào các control
  rồi chạy Apply thường. Khi không mức nào đạt ngân sách thì báo rõ và
  KHÔNG áp mức nào (`chosen.fits === false`).

## 7. Auto đi/chạy theo tham số (`js/autogen-locomotion.js`)

Nhập tốc độ + sải chân (+ chiều cao tự đo): sinh clip Walk/Run
procedural có foot-planting — chân stance chạm đất đúng thời điểm
(góc đùi giải tích θ = asin(footZ/L), hông nhún bù để chân stance giữ
y = 0; Run có flight lift), đo độ trượt chân ≤ 0,02 m (chuẩn Test Rig)
từ chính giá trị track đã sinh (không phải từ công thức). Clip lưu vào
"Mocap của tôi" dùng được ngay (track theo tên role như clip procedural
thường, vòng lặp khép kín seam = 0).

## 8. Auto mặt + ngón tay (`js/autogen-face.js`)

- **Mặt:** từ hình học đầu — đo bump mắt bằng phương pháp plateau +
  prominence (bump thật vượt qua ngưỡng, đầu trơn báo "không thấy bump
  mắt" và dùng vị trí ước tính, ghi rõ confidence `measured` /
  `estimated`); thêm tối thiểu 5 xương (hàm, 2 mắt, 2 lông mày, cha =
  Head).
- **Ngón tay:** đếm thành phần liên thông của lát cắt đầu ngón tay
  (lưới x-z). Tay 5 ngón tách được → 2 xương/ngón (cha = khớp tay thật
  của rig: Standard 64 `Hand_L`/`Hand_R`, Basic 35 `LeftHand`/
  `RightHand`, Advanced 133 `Wrist_L`/`Wrist_R`). Tay khối liền → báo rõ
  "không tách được ngón" và KHÔNG tạo xương ngón giả.
- Advanced 133 đã có sẵn Jaw/Eye/Brow → không thêm trùng. Xương mới gắn
  vào `state.generatedRig` (hiện qua overlay Bộ xương); chưa có rig tạo
  sẵn thì chỉ đo + báo, không gắn.

## Thanh tiến độ (mới + retrofit)

Component dùng chung mới `js/progress-bar.js` (pure UI helper):
`ProgressBar(container, {label, cancellable, onCancel, showETA})` —
`setProgress(done, total, label)` (% theo số đo thật),
`start(total, label)` / `reset()` (dùng lại bar cho lần chạy sau),
`complete()` / `fail()` / `cancel()` / `destroy()`, ETA chỉ hiện khi có
tốc độ đo được (`computeETA` trả null khi done = 0 hoặc elapsed = 0 —
không bịa ETA). `createPipelineBar(container)` trả `{bar, controller,
signal}` (nút Hủy abort signal). CSS scoped `.autogen-progress` trong
`css/main.css`.

- **8 mục mới:** mỗi nút có bar riêng trong panel Auto Gen
  (`#ags-progress-slot`): bar 0–100% + tên bước + % số + thời gian đã
  chạy + ETA khi đo được + nút Hủy cho pipeline dài (dừng sạch giữa các
  bước). Bước nhanh thì % theo số bước; bước đo được thật (Test Rig theo
  tư thế, LOD thử từng mức, sửa trọng số theo vòng) thì % theo tiến độ
  thật. Bar thấy được cả mobile 390px lẫn desktop, không đè nút khác.
- **Retrofit (display only — logic pipeline không đổi):**
  - **Auto Rig:** bar 11 bước (check → neck → prebind → generate →
    bind → verify → testrig → autogen → mapping → smoke → done); % trong
    bước theo "done/total verts" thật trong detail của bước skin.
  - **Bind:** bar 1 bước, % = tỉ lệ verts đã bind thật.
  - **Test Rig:** `onTestRig` chuyển sang `measureTestRigAsync` (cùng
    phases/thứ tự/số học với bản sync — đã kiểm chứng async == sync
    chính xác) để bar chạy theo từng tư thế (23 đơn vị) + Cancel.
  - **Auto Gen rig:** vòng lặp chunked (maxRounds=1 mỗi lần gọi +
    `opts.origSkin` = skin gốc) — kết quả giống hệt một lần gọi
    `autoGenRig(maxRounds=3)`, bar chạy theo từng vòng.
  - **AccuRIG wizard:** MutationObserver trên `#accurig-panel` đọc
    `.accurig-dot.current` → bar bước N/5. Không sửa
    `accurig-wizard.js`.
  - KHÔNG động vào phần trích video-mocap (builder khác đang làm).

## Kiểm chứng

`test/test-autogen-suite.js` — 83 PASS / 0 FAIL (Node):
chọn profile (3 profile điểm khác nhau → đúng cái cao nhất), sửa mapping
(Spine mơ hồ 2 ứng viên → đúng ứng viên biến dạng thấp hơn), sửa trọng
số (vùng lỗi p95 giảm sau sửa), LOD theo ngân sách (25.000 → chọn mức
≤ 25.000 và silhouette ≥ 95%), locomotion (foot slide ≤ 0,02 m),
mặt/ngón (tay khối liền → báo không tách được, không tạo xương ngón
giả), progress-bar (tính % đúng, ETA đúng khi có tốc độ, hủy dừng sạch,
start/reset dùng lại được), master pipeline (chạy đủ, dừng ở bước lỗi,
retry, hủy).

Kiểm chứng trình duyệt thật (headless Chromium + CDP, mirror three r160
local, xem `/tmp/ags-driver.mjs` + `/tmp/ags-report.json`,
`/tmp/ags2-driver.mjs` + `/tmp/ags2-report.json`,
`/tmp/ags4-driver.mjs` + `/tmp/ags4-report.json`,
`/tmp/ags5-driver.mjs` + `/tmp/ags5-report.json`):

- **A master trên NeckFix (33 s):** đủ 7 bước — Auto Rig 64 xương,
  Test Rig 91/100 14/14, autogen bỏ qua (điểm đã ≥ 70), mapping đã đủ,
  retarget `basic_idle` Ready, **tự Apply vì 0 lỗi**, xuất GLB
  3.289.424 B (file đã tải về). Bar 0 → 100% (ETA đầu có lúc vọt
  ~1 ph 57 s rồi hội tụ — tốc độ đo lúc đầu chưa ổn định).
- **B chọn profile tốt nhất (39 s):** Basic 35: 84/100 13/14;
  Standard 64: 83/100 13/14; **Advanced 133: 90/100 13/14 — THẮNG,
  đã áp dụng**.
- **C sửa mapping trên Rigged:** 19/23 → **20/23** — Spine → Spine1
  (p95 1,05×, thấp hơn Spine 1,06×); Chest không sửa được (không có
  ứng viên trên rig Mixamo 21 xương). Generate Retarget 5 clip Attack
  Melee đều FAIL "Chest missing" → Apply từ chối đúng luật
  ("FAIL results cannot be applied or exported"), 0 exception.
  (Master trên NeckFix — rig có xương Chest — đã tự Apply thành công,
  nên Apply chỉ bị chặn khi vai trò bắt buộc còn thiếu.)
- **D thanh Auto Rig (28 s):** bar đơn điệu 27% → 33% → 64% → 73% →
  100%, "Xong trong 26 s", ETA hiện từng bước; trạng thái cuối "Auto
  Rig xong: 64 xương THREE thật đã bind, Test Rig 91/100, mapping
  23/23 (100%)". Không chồng nút ở 1919px lẫn 390px.
- **E LOD theo ngân sách 25.000 (20 s):** báo cáo "Ngân sách 25.000
  tris → giữ 10% (4.974 tris, giữ hình dáng 95,8%) — đã áp vào LOD1",
  bảng 8 mức (90% 44.997 tris/99,7% ✗ … 50% 24.969/98,6% ✓ …
  10% 4.974/95,8% ✓); slider LOD1 = 10; bar 100% "Mức 8/8",
  "Xong trong 19 s"; toast "Đã tạo LOD1 / LOD2 / LOD3". 0 exception.
- **F Texture theo ngân sách 8 MB (0 s — tính toán thuần):** báo cáo
  "Ngân sách 8.00 MB → 1024px png q0.85 (6.60 MB, chất lượng 100%) —
  đã áp dụng" + bảng 12 mức đã thử. Bản gốc 6,60 MB đã vừa ngân sách
  8 MB nên giữ nguyên png lossless (luật "giảm ít nhất", xem mục 6);
  control vẫn 1024/png/0.85. 0 exception.
- **Bug thật do driver tìm ra, đã sửa:** lần chạy đầu E/F đều FAIL
  với TypeError — code budget trong `js/lod-app.js` /
  `js/texture-app.js` gọi `t(lang(), …)` trong khi `lang` ở 2 file này
  là biến chuỗi, không phải hàm như `js/app.js` (lỗi từ lúc viết
  budget, test Node không bắt được vì không chạy handler trình
  duyệt). Sửa: `t(lang(), …)` → `t(lang, …)` (11 chỗ), chạy lại E/F
  trên bản đã sửa đều PASS (xem trên).
- **Sửa i18n (lỗi chặn đẩy):** 41 chuỗi tiếng Việt hard-code trong
  `js/app.js` / `js/lod-app.js` / `js/texture-app.js` (nhãn bar, bảng
  báo cáo) đã chuyển thành key `ags*`/`pb*` trong `js/i18n.js`
  (VI+EN, dictionary 1.156 key); chuỗi hiển thị trong module pure
  (`js/autogen-*.js`, `js/progress-bar.js`) chuyển sang tiếng Anh
  hoặc qua `t()` ở tầng app. `test/test-i18n.js`: 48 PASS / 0 FAIL.
  `test/test-round4.js` + `test/test-testrig.js`: cập nhật assertion
  "onTestRig gọi measureTestRig" cho retrofit async
  (`measureTestRigAsync` — cùng module, async == sync đã kiểm chứng).

## Giới hạn trung thực

- **Text-to-Motion kiểu Rokoko Create KHÔNG làm được trong trình duyệt**
  (cần model/cloud trả phí) — bộ này không nhận làm được.
- Mặt/ngón phụ thuộc hình học thật của file: đầu trơn không có bump mắt
  thì mắt chỉ là ước tính; tay khối liền thì không có ngón.
- LOD/Texture đo silhouette/chất lượng bằng proxy (hình chiếu trực giao
  / mật độ texel), không phải render so sánh pixel-perfect.
- Bộ chọn LOD lấy mức THẤP NHẤT còn đạt chuẩn theo yêu cầu — với ngân
  sách 25.000 trên NeckFix nó chọn giữ 10% (5.180 tris, silhouette
  95,8%) trong khi giữ 35% (18.166 tris, 98,4%) cũng đạt; người dùng có
  thể chỉnh slider lên mức cao hơn sau khi xem bảng.
- Sửa trọng số đo biến dạng bằng Test Rig proxy (stretch theo tư thế
  cực đoan), không phải đo biến dạng render thật.
- Chưa thử trên điện thoại thật — mọi số đo trình duyệt đều từ
  SwiftShader (software GPU) trên VM.
