# FULLSITE-RETEST — Ghi chú kiểm thử lại toàn site

File này ghi lại kết quả kiểm thử lại / sửa lỗi theo từng hạng mục. Mỗi builder
ghi thêm mục của mình, KHÔNG xóa mục của builder khác.

---

## BasicRig — Sửa tràn viewport + chiều cao hiển thị sai đơn vị (2026-12-01)

**Báo cáo gốc (user, 2026-12-01 10:12, ảnh PC thật, trang live, file "mixamo
thieulam.fbx"):** "lỗi hình ảnh bị to quá tràn màn hình" — nhân vật trong
viewport quá to, chỉ thấy áo choàng vàng cận cảnh + đầu/tay, không thấy toàn thân.
Chip trên trang lúc đó: `mixamo thieulam.fbx — 47.118 đỉnh · 15.706 tris ·
cao 100.00 m · đã rig (41 xương)`.

### Nguyên nhân gốc (đã đo, không đoán)

1. **Viewport tràn (lỗi chính):** `js/basicrig.js` KHÔNG dùng `js/viewer-fit.js`.
   Hàm `frameCamera()` cũ đặt camera ở tâm bbox + offset cố định `(0,9; 0,6; 1,7)`
   — cách ~2,0 đơn vị bất kể model to bao nhiêu — không có `OrbitControls`
   min/maxDistance, camera far = 100. Với model 100 đơn vị, camera nằm trong
   thân; ngay cả model 1,8 m cũng bị cắt đầu/chân. Lưới `GridHelper` cố định
   4 đơn vị, chìm dưới model 100 đơn vị.
2. **Chiều cao sai đơn vị:** `js/import.js` `analyzeCharacter()` lấy chiều cao
   thẳng từ bounding box (`size.y`) rồi ghi "m". Three.js r160 `FBXLoader` chỉ
   lưu `sceneGraph.userData.unitScaleFactor`, không tự rescale geometry.
   Logic ×0,01 mà coordinator nhắc tới nằm ở `js/fbx-auto-gen-ai-app.js`
   `planScaleFix()` (dòng ~278–288) và `js/fbx-viewer-app.js` `bboxMetersHint()`,
   KHÔNG phải trong `js/import.js`.
3. **Phát hiện về đơn vị FBX (đã đo thật bằng parser FBX nhị phân, không đoán):**
   cả 2 file Mixamo FBX trên VM đều có `UnitScaleFactor = 100.0`,
   `OriginalUnitScaleFactor = 1.0`, nhưng dải Y đỉnh thô là 0,0–1,8 (đã là mét).
   Áp dụng mù `mét = thô × Original/100` sẽ cho 0,018 m — SAI. Quy tắc đã áp
   dụng (khớp cả file live 100 đơn vị → 1,00 m và file VM 1,8 → 1,80 m):
   thô trong [50, 300] → cm, chia 100; thô trong [0,5, 3] → đã là mét;
   ngoài ra hiện đơn vị thô, không đoán. GLB = mét theo chuẩn glTF.
   **Lưu ý:** file VM `~/workspace/user/files/thieulam-Mixamo.fbx`
   (4.109.536 B) KHÔNG phải file live của user: live là 47.118 đỉnh /
   15.706 tris / 100,00 m; file VM là 140.751 đỉnh / 46.917 tris / 1,80 m /
   41 xương. Trường hợp tràn 100 đơn vị được chứng minh bằng khoảng cách
   camera cố định 2,0 đơn vị + ảnh trước-sửa bị cắt ở 1,8 m; không có file
   cm-scale trên VM để tái hiện pixel-for-pixel trường hợp 100 đơn vị.

### File đã sửa (chỉ trong phạm vi basicrig — KHÔNG đẩy GitHub)

- `js/basicrig-units.js` (MỚI): `parseFbxUnitScale(buf)` — đọc thật node FBX
  nhị phân (header 64-bit v7700 + 32-bit v7300, kiểm tra biên, không bao giờ
  throw; fallback parse ASCII qua bản ghi `P: "UnitScaleFactor"...`),
  `metersFromRawHeight(raw, kind, unit)`, `describeUnitBasis(...)`.
- `js/basicrig.js` (15 patch): nối `fitDistanceForSphere, zoomLimitsFor` từ
  `./viewer-fit.js` + module units; `frameCamera()` thay bằng fit theo
  bounding sphere (`applyFit()`), `ensureFramed()` (resize, chỉ zoom-out),
  `clampTarget()` (target trong 2×radius); `controls` có min/maxDistance
  (0,6r / 4×fit); camera near/far theo tỉ lệ model; lưới đặt ở `S.feetY`,
  scale `max(1, radius/2)`; hướng nhìn mặc định `(0,55; 0,27; 0,79)` (như
  `viewer.js`); thêm nút "⤢ Vừa khít" gọi `frameCamera()`; `S.height` giữ
  NGUYÊN đơn vị thô cho mọi phép toán hình học/rig — chỉ nhãn hiển thị đổi
  sang mét (`S.heightMeters`, `S.unitBasis`); hook debug `window.__basicrig`
  thêm `viewState()` + `measureFraming()`.
- `tools/basicrig.html`: +1 dòng — nút `<button id="btn-br-fit">⤢ Vừa khít</button>`.
- `node --check` sạch cả 2 file sửa. Test Node
  `~/workspace/.shot-basicrig/test-basicrig-units.mjs`: **13 PASS / 0 FAIL**
  (FBX nhị phân v7700 + v7300 tổng hợp, fallback ASCII, rác/cắt ngắn → null,
  case 1,8 thô + orig 1 → 1,8 chứ không phải 0,018).

### Kiểm chứng (Chromium headless thật + server static local, driver
`~/workspace/.shot-basicrig/repro.mjs`)

- **Trước sửa:** `before/thieulam-1280.png` + `before/thieulam-390.png` — chỉ
  thấy đầu + thân trên, chân/áo choàng bị cắt khỏi viewport.
- **Sau sửa — 4 file × 4 cỡ = 16/16 PASS:** toàn thân vừa khung ở mọi cỡ,
  zoom vào chặn đúng minDistance, zoom ra chặn đúng maxDistance, chip chiều
  cao đúng mét, 0 lỗi console/page. (`framing.inside=true` cả 16 lượt;
  `maxAbsY` 0,803–0,815 — vừa khung với biên; zoom-out tối đa vẫn thấy rõ
  nhân vật, không thành chấm.)

| File | Kích thước thật | Chip chiều cao sau sửa | Fit distance | Zoom vào → ra |
|---|---|---|---|---|
| `thieulam-Mixamo.fbx` (VM, 4.109.536 B) | 1,80 m (FBX, USF 100, gốc 1) | `cao 1.80 m · đã rig (41 xương)` | 3,615 | 0,722 → 14,458 |
| `boss1_rigged_14clips_SMOOTHED.glb` (1,0 m) | 1,00 m (GLB) | `cao 1.00 m · đã rig (22 xương)` | 2,245 | 0,448 → 8,981 |
| `nhanvat2_1.glb` (1,0 m) | 1,00 m (GLB, chưa rig) | `cao 1.00 m · chưa rig` | 2,000 | 0,399 → 8,000 |
| `nhanvat2_1_mixamo_202228-28230600.fbx` | 1,80 m (FBX, USF 100, gốc 1) | `cao 1.80 m · đã rig (41 xương)` | 3,600 | 0,719 → 14,400 |

4 cỡ kiểm: 390×844, 768×1024, 1280×800, 1919×1080. Ảnh sau sửa đã TỰ XEM
(toàn thân + biên rõ ở cả 4 file; ảnh zoom-out tối đa vẫn thấy nhân vật).

Bằng chứng: `~/workspace/fullsite-retest-20261201/basicrig-viewport/`
(`before/`, `after/` — 16 ảnh chính + 16 ảnh zoom-out, `before-log.json`,
`before390-log.json`, `after-log-thieulam.json`, `after-log-boss1.json`,
`after-log-nv2.json`, `after-log-nv2mixamo.json`).

### Chuyển cho coordinator / nhóm sở hữu (KHÔNG tự sửa — file ngoài phạm vi)

1. **`js/import.js` — `analyzeCharacter()`:** chiều cao vẫn lấy thẳng `size.y`
   rồi ghi "m" cho mọi trang dùng chung import. Nếu coordinator muốn đổi đơn
   vị tập trung ở đây thì nhóm Animation (đang sở hữu file này) cần áp dụng
   cùng quy tắc bbox-range như `js/basicrig-units.js` — KHÔNG áp mù
   `× Original/100` (sẽ sai 0,018 m với file Mixamo).
2. **`js/rig.js` — `detectBodyForm()` (dòng ~1195):** quan sát thấy (cả code
   pristine lẫn code đã sửa đều giống nhau — lỗi có sẵn, KHÔNG do vòng sửa
   này): với `nhanvat2_1.glb`, dòng "Phát hiện dạng cơ thể" hiện
   `cao -Infinity m (human, low)`. Lời gọi inline trong `tools/basicrig.html:503`
   (`detectBodyForm(triples)`) đúng chữ ký, nên -Infinity sinh ra bên trong
   `js/rig.js` (bbox sau canonicalize / `measureBodyProportions`). Select
   "Dạng cơ thể" vẫn mặc định đúng "Người chuẩn (1,6–1,9 m)" nên Generate Rig
   không bị ảnh hưởng; chỉ dòng thông báo sai số.
3. **`js/basicrig-human.js` (Humanoid panel):** nhãn "m" trong panel vẫn giả
   định đơn vị thô — chưa chạm tới trong vòng này (ngoài phạm vi viewport).

---

## Fix-layout — Tràn chỉ sau nhập ở 390: texture-compressor + glb-inspector; 3d-viewer chuyển builder viewport (2026-12-01)

**Báo cáo gốc:** quét layout `~/workspace/fullsite-retest-20261201/sweep-layout/REPORT-sweep-layout.md`
(73 trang × 4 cỡ 390/768/1280/1919, trước + sau nhập `nhanvat2_1.glb` mesh-only):
texture-compressor tràn +65px ở 390 chỉ sau nhập, glb-inspector tràn +23px ở 390
chỉ sau nhập, 3d-viewer tràn 1077 (+687 ở 390, +309 ở 768) + cặp chồng cũ
`vx-btn-what <> vx-btn-scene-settings` 57×15 ở 390.

### 1. texture-compressor — ĐÃ SỬA (tràn +65 → 0)

**Nguyên nhân gốc (đo bằng drill-down hide-subtree, không đoán):** thủ phạm là
**bảng kết quả trong `#tex-list`** — min-content ~455px (cột "1024×1024 · WEBP q=0.85"
+ tên file dài) kéo giãn document. **KHÔNG phải toast** như đọc ảnh quét ban đầu:
toast `#toast` (`css/main.css:67`, `position:fixed; max-width:90vw`) lúc đang hiện
đo được rect 98..293 trong viewport 390, scrollW vẫn 390 — toast không bao giờ
góp vào scrollWidth của document. Đường drill: `div.layout.viewer-layout >
main.workspace > div#tex-list > table > tbody`.

**Cách sửa (chỉ `tools/texture-compressor.html`, `<style>` riêng của trang):**
`#tex-list { overflow-x: auto; }` — bảng giữ nguyên chiều rộng tự nhiên trên
desktop, ở mobile cuộn ngang trong khung của nó thay vì kéo giãn trang.
Không chạm `css/main.css`, không sửa JS.

**Số đo sau sửa (Chromium headless thật + server static local, driver
`~/workspace/fullsite-retest-20261201/fix-layout/verify-after.mjs`):**

| Trạng thái | 390 | 768 | 1280 | 1919 | Cặp chồng |
|---|---|---|---|---|---|
| Trước nhập | 390 / 0 tràn | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |
| Sau nhập mesh-only `nhanvat2_1.glb` | **390 / 0 (trước 455 / +65)** | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |
| Sau nhập rigged `nhanvat2_Rigged.glb` | **390 / 0 (trước 455 / +65)** | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |

Toast lúc đang hiện (1,5 s sau nhập): rect 98..293, scrollW 390 — nằm gọn trong
viewport cả 2 file. Ảnh sau sửa đã tự xem (`texture-compressor-AFTERFIX-table-390.png`):
bảng cuộn trong khung, cột "Giảm" sang phải thì vuốt bảng — đúng thiết kế.

### 2. glb-inspector — ĐÃ SỬA (tràn +23 mesh / +48 rigged → 0)

**Nguyên nhân gốc (drill-down):** `#node-tree li { white-space: nowrap; }`
(`tools/glb-inspector.html:21`, `<style>` riêng của trang) + tên node dài không
ngắt — dòng `[0] tripo_node_52747180-d43e-416f-9652-52727ac2c87f mesh 0`, lá
`span.tag` "mesh 0" chạm right=413, không bị ancestor nào clip. Dải tab bị cắt
chỉ là triệu chứng (workspace bị kéo giãn nên tab strip tràn theo). File rigged
tràn nặng hơn (+48, scrollW 438) vì cây node dài hơn. Đường drill:
`div.layout.viewer-layout > main.workspace > div#tab-tree.insp-panel.active >
div#node-tree > ul > li > span.tag`.

**Cách sửa (chỉ `tools/glb-inspector.html`, `<style>` riêng của trang):**
`#node-tree li { white-space: normal; overflow-wrap: anywhere; }` — tên node
dài ngắt dòng trong panel; cộng `table.kv td { overflow-wrap: anywhere; }`
để cứng hoá tab "Bảng cấu trúc" (cùng họ lỗi, chưa đo tràn nhưng giá trị dài
không ngắt có thể tràn khi mở tab này ở 390). Không chạm `css/main.css`,
không sửa JS.

**Số đo sau sửa (cùng driver verify-after.mjs):**

| Trạng thái | 390 | 768 | 1280 | 1919 | Cặp chồng |
|---|---|---|---|---|---|
| Trước nhập | 390 / 0 tràn | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |
| Sau nhập mesh-only | **390 / 0 (trước 413 / +23)** | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |
| Sau nhập rigged | **390 / 0 (trước 438 / +48)** | 768 / 0 | 1280 / 0 | 1919 / 0 | 0 |
| Tab Bảng cấu trúc / JSON thô ở 390 (cả 2 file) | 390 / 0 | — | — | — | 0 |

Ảnh sau sửa đã tự xem (`glb-inspector-AFTERFIX-nodetree-390.png`): tên node
ngắt 2 dòng ("…52727ac2c87f" / "mesh 0"), 3 tab "Cây phân cấp / Bảng cấu trúc /
JSON thô" hiện đủ, không cắt.

### 3. 3d-viewer — KHÔNG SỬA, CHUYỂN BUILDER VIEWPORT

Tái hiện đúng số quét: trước nhập scrollW **1077 (+687) ở 390, 1077 (+309) ở 768**;
sau nhập mesh **1065 (+675) / 1065 (+297)**; sau nhập rigged **1100 (+710) / 1100 (+332)**;
1280/1919 sạch. Cặp chồng tái hiện đủ 3 cặp trước nhập, 1 cặp sau nhập.

**Chẩn đoán (đo rect thật ở 390, trước nhập):** mọi nguyên nhân đều nằm trong
`css/viewer-exact.css` (file của builder viewport) — `tools/3d-viewer.html`
không có style inline nào gây lỗi, `js/viewer-exact.js` chỉ đặt canvas
absolute + resize (dòng 187–188, 220–232), không đặt chiều rộng layout nào.

1. **Tràn 1077 — header flex không co (`css/viewer-exact.css:62-70`):**
   `.vx-header { height:64px; display:flex; gap:12px; padding:0 16px; }` — không
   `flex-wrap`, không `overflow-x`; các con đều `white-space:nowrap`
   (`.vx-logo:71`, `.vx-crumb:73`, `.vx-status:76`, `.vx-btn:85`,
   `.vx-btn-primary:96`). Tổng chiều rộng nội tại ≈ 1077px (nút cuối
   `#vx-btn-lang` rect left=1007 right=1077). Media query `@media (max-width:
   1100px)` (dòng 283) chỉ re-flow `.vx-main`, không hề chạm header; và
   `body { overflow:auto }` ở dòng 288 làm phần tràn của header thành
   scrollWidth của document. Sau nhập số đổi 1077→1065→1100 theo độ dài
   text trạng thái/tên file — cùng một cơ chế.
2. **Cặp `vx-btn-what <> vx-btn-scene-settings` 57×15 — `.vx-btn-ghost`
   thiếu `white-space:nowrap` (`css/viewer-exact.css:100`):** `.vx-btn` và
   `.vx-btn-primary` đều có `nowrap`, riêng `.vx-btn-ghost` không có nên khi
   header bị bóp, nút "Công cụ này làm gì" co về chiều rộng từ dài nhất
   ("Công" ≈ 57px) và cao thành 119px, tràn cả trên (top=-28) lẫn dưới
   (bottom=91) header 64px. Đo thật: `#vx-btn-what` rect (285,-28)-(342,91);
   `#vx-btn-scene-settings` (absolute top:12 right:12 trong viewport, dòng 223)
   rect (271,76)-(378,111) → giao 57×15, khớp đúng số quét.
3. **2 cặp mới chỉ trước nhập (`vx-btn-resources`/`vx-btn-import2` <>
   `#vx-tb-first` 93×28 / 46×28) — toolbar đè empty-state (dòng 212, 231):**
   `.vx-empty { position:absolute; inset:0; }` phủ toàn viewport, `.vx-toolbar
   { position:absolute; bottom:0; flex-wrap:wrap; }` ở 390 wrap thành 3 hàng,
   cao 164px (rect top=238), trong khi 2 nút empty-state nằm ở top=240–275
   (rect `#vx-btn-import2` (58,240)-(185,275), `#vx-btn-resources`
   (191,240)-(332,275)) đè lên `#vx-tb-first` (139,247)-(284,282). Sau nhập
   empty-state bị ẩn (`display:none`) nên 2 cặp biến mất — khớp số quét.

**Cần builder viewport sửa trong `css/viewer-exact.css`:** cho header co/wrap
hoặc cuộn ngang ở ≤1100px (kèm `white-space:nowrap` cho `.vx-btn-ghost` hoặc
ẩn bớt nút phụ ở mobile), và chừa chỗ cho toolbar khi nó wrap nhiều hàng
(vd. padding-bottom cho `.vx-empty` theo chiều cao toolbar, hoặc để toolbar
tham gia flow thay vì absolute). Không sửa ở vòng này theo đúng phạm vi.

### Kiểm chứng tổng

- `node --check` sạch (không sửa file JS nào; chỉ sửa 2 `<style>` trong HTML).
- Test layout liên quan: `node test/test-fullsite-layout.js` — **100 PASS / 0 FAIL**
  (95 baseline + 5 check mới §9: rule `#tex-list` overflow-x:auto, rule
  `#node-tree li` ngắt dòng, `table.kv td` overflow-wrap, fix không nằm ở
  `css/main.css`, số đo sau sửa 24 lượt = 0 tràn).
- KHÔNG đẩy GitHub. File không chạm: `tools/basicAI.html`, `css/basicai*.css`,
  `tools/basicaccurig.html`, `js/basicaccurig*.js`, `css/main.css`,
  `css/viewer-exact.css`, `js/viewer-exact.js`, toàn bộ file của 7 nhóm khác.
- Bằng chứng: `~/workspace/fullsite-retest-20261201/fix-layout/`
  (`repro-before.json`, `drill-nhanvat2_1.json`, `rects-3dviewer.json`,
  `verify-after.json`, `repro-layout.mjs`, `probe-drill.mjs`,
  `probe-3dviewer-rects.mjs`, `verify-after.mjs`, `shots-fixed-region.mjs`,
  ảnh `*-AFTERFIX-*-390.png`).

---

## Nút chết nghi ngờ pass 1 — điều tra + bấm lại bằng trình duyệt thật (2026-12-01)

**Phạm vi:** 16 nút nghi ngờ pass 1 (`sweep-buttons/REPORT-sweep-buttons.md`,
7/73 trang, checkpoint analyzer 08:07 / basicrig 08:45 / 3d-viewer 06:08 UTC).
Trong phạm vi vòng này: analyzer (1), basicrig (3), 3d-viewer (4). basicaccurig
(8) CẤM SỬA — chỉ ghi lại, xem cuối mục.

**Kết luận chung: 0 nút chết thật — cả 8 đều FALSE POSITIVE, không sửa code
nào.** Nguyên nhân sweep kết luận sai (đã đo lại, không đoán): sweep chỉ so
DOM text/status sau bấm — nút chỉ đổi camera 3D, nút đã ở đúng vị trí fit,
nút khóa đúng luật, nút tải file, dialog/toast đều không đổi DOM text đo được;
một số lần bấm rơi vào chunk sweep-timeout (thread bị chặn / browser chết
giữa chừng) nên chưa bao giờ được đo thật sau nhập.

**Phương pháp:** Chromium headless thật + server static local (map three local
như sweep, throttle rAF 2 fps), file `nhanvat2_1.glb` (mesh-only) +
`nhanvat2_Rigged.glb` (21 xương). 4 probe, 0 page error. Click chuột thật tại
tọa độ nút (bài học: `locator.click` timeout dưới tải swiftshader không phải
lỗi trang — probe 1 kẹt 2 lần ở `locator.click` dù nút vẫn chạy được bằng
chuột thật). Đo bằng camera/framing/download/toast/dialog, không chỉ DOM text.
Probe: `~/workspace/fullsite-retest-20261201/fix-buttons/probe/deadbuttons-probe*.mjs`
+ `results*.json`; ảnh + file tải ở `fix-buttons/shots/`, `fix-buttons/downloads/`.

### Bảng từng nút

| Nút | Kết luận | Bằng chứng đo (trình duyệt thật) |
|---|---|---|
| analyzer `tb-fit` | FALSE POSITIVE — chạy đúng | Zoom-in: ảnh cận thân 305.272 B → bấm fit → ảnh sau fit **byte-identical với ảnh lúc import (183.456 B)**, toàn thân vừa khung (đã tự xem cả 2 ảnh). Trước nhập bấm không crash (fitModel guard `if (!this.model) return`). Sweep kết luận chết ở lần bấm **trước nhập** (không model thì im lặng là đúng) + chunk post-import timeout nên chưa đo sau nhập. |
| basicrig `btn-br-fit` | FALSE POSITIVE — chạy đúng, **là nút MỚI của vòng viewport, không phải nút cũ trùng** (`tools/basicrig.html:65` `<button id="btn-br-fit">⤢ Vừa khít</button>`, nối `frameCamera()` ở `js/basicrig.js:2498`; không có nút fit cũ nào khác) | Drag-orbit làm framing vỡ (`inside=false`, maxAbsX 8,635) → bấm fit → `inside=true`, maxAbsX 0,323 / maxAbsY 0,815 / distance 2,0 — **đúng y số lúc import** (`measureFraming()`). Sweep kết luận chết vì sau nhập camera đã ở đúng vị trí fit nên bấm lại không đổi gì. Lưu ý: wheel chuột của Playwright không tới được canvas basicrig (distance giữ 2,0), nhưng wheel tổng hợp dispatch thẳng vào canvas thì zoom được (distance 0,429) — OrbitControls không hỏng, chỉ là cách đưa event của probe. |
| basicrig `btn-br-stop` | FALSE POSITIVE — chạy đúng | Sau Play (playing=true, playTime 0,2, nút '⏸ Tạm dừng') → bấm Stop → playing=false, playTime=0, nút về '▶ Phát', nhãn `0.00 / 2.00 s`. Bấm lúc idle không đổi gì là đúng (không có gì để dừng). Sweep bấm lúc idle / giữa lúc AutoGen chạy nên thấy 'clicked-ok' lẫn 'dead'. |
| basicrig `btn-br-human-export-unity` | FALSE POSITIVE — chạy đúng, **đòi đúng luồng** | Sau nhập GLB rigged, chưa Bind: nút bật nhưng bấm → báo rõ `Chưa có xương để điều khiển — Bind ở Bước 3 trước.` (2 s). Bind xong (giữ 21 xương gốc, Test Rig 75/100, mapping 19/23) → bấm → **tải `basicrig-export-unity.glb` 2.995.092 B**, kết quả `Đã xuất … 1 xương đổi tên theo unity, 20 xương giữ tên gốc`. Sweep bấm sau nhập rigged nhưng **chưa Bind** (lúc đó `S.bones` rỗng) nên thấy không đổi DOM. Không phải lỗi nút — file rigged phải qua Bind Bước 3 để nạp `S.bones` rồi mới xuất được. |
| 3d-viewer `vx-btn-what` | FALSE POSITIVE — chạy đúng | Bấm → `#vx-what-dialog.open=true`, dialog 'Trình xem 3D làm gì' hiện thật (đã tự xem ảnh); nút Đóng đóng được. |
| 3d-viewer `vx-btn-help` | FALSE POSITIVE — chạy đúng | Bấm → dialog mở thật (`open=true`), cùng handler `openWhat` với `vx-btn-what`. |
| 3d-viewer `vx-btn-my-models` | FALSE POSITIVE — chạy đúng | Bấm → toast `Vui lòng đăng nhập lại`, class `vx-show` (đã tự xem ảnh). Đây là nút 'cần đăng nhập' theo thiết kế, không phải chết. |
| 3d-viewer `vx-btn-download` | FALSE POSITIVE — chạy đúng | Trước nhập: `disabled` đúng luật (`data-needs-model`). Sau nhập GLB mesh → bấm → **tải `nhanvat2_1.glb` 2.438.360 B, đúng bằng file gốc**. Sweep không đo được download qua DOM text. |

### File đã sửa

- **Không sửa code trang nào** (0 file sửa — không có nút chết thật).
- `test/test-fullsite-deadbuttons.js` (+15 check, mục fix-buttons 2026-12-01):
  wiring + guard của cả 8 nút trong phạm vi + 2 check basicaccurig
  (listener + cổng `needRig`). Chạy: `node test/test-fullsite-deadbuttons.js`
  → **54 PASS / 0 FAIL** (trước vòng này 39 check).
- `test/test-fullsite-deadbuttons.json` — output tự sinh khi chạy test.

### Chuyển cho coordinator — basicaccurig 8 nút (CẤM SỬA, chưa kết luận được)

`bac-adv-exaggerate-btn`, `bac-adv-midpoint-btn`, `bac-adv-volume-btn`,
`bac-adv-wrist-btn`, `bac-max-fingerik-btn`, `bac-max-footik-btn`,
`bac-max-wp-gradient-btn`, `bac-max-wp-stroke-btn` — **không đụng file
`tools/basicaccurig.html` / `js/basicaccurig*.js`**. Đã xác minh bằng code
(không sửa): cả 8 đều có listener (`js/basicaccurig.js:1689–2166`) và handler
đều mở đầu bằng cổng `needRig(...)` (`js/basicaccurig.js:1544`):
chưa có rig thì `setResult(id, 'Chưa có rig — chạy Auto-Rig ở Bước 3 trước.')`.
Sweep pass 1 **chỉ nhập GLB mesh, không tạo rig** (không chạy Auto-Rig Bước 3)
nên 8 nút chưa bao giờ được thử ở trạng thái bật — kết luận 'chết' lúc đó là
**chưa đủ bằng chứng, không phải đã xác nhận chết**. Coordinator / nhóm
basicaccurig cần bấm lại **sau khi Auto-Rig xong** (rig đã có) rồi mới kết
luận. Lưu ý thêm: checkpoint basicaccurig ghi browser chết 2 lần trong
post-sweep (chunk nút 16–31 timeout) — một phần 'dead' có thể là artifact
thread bị chặn, như các trang khác trong vòng này.

### Lưu ý cho coordinator / pass 2

1. Sweep pass 1 vẫn đang chạy song song — kết quả cuối sẽ bổ sung thêm nút
   chết; vòng này chỉ xử lý 8 nút đã xác nhận trên + ghi nhận basicaccurig.
2. Sweep nên đo thêm: camera distance/framing (nút fit), download event
   (nút tải), dialog `open` / toast class (nút mở dialog/toast), và trạng
   thái bật/tắt của nút — chỉ so DOM text sẽ còn sinh false positive kiểu này.
3. `locator.click` timeout dưới tải không phải bằng chứng nút chết — cần
   thử lại bằng click chuột thật tại tọa độ nút trước khi kết luận.

---

## Nhập file im lặng + listener gắn muộn — animation-spline, glb-converter, converter, obj/stl-converter, glb-inspector (2026-12-01)

**Báo cáo gốc:** quét tải+nhập 2026-12-01 (`~/workspace/fullsite-retest-20261201/sweep-load-import/REPORT-sweep-load-import.md` §2–3):
3 ca "im lặng thật" (animation-spline GLB mesh-only + FBX Mixamo, glb-converter GLB mesh-only) + 5 trang họ listener gắn muộn
(converter OBJ/STL, glb-converter GLB rigged, obj-converter, stl-converter, glb-inspector GLB rigged — chọn file ngay sau mở trang
thì im lặng, OK sau ~12 s).

### Nguyên nhân gốc (đã đo, không đoán — và 1 đính chính quan trọng)

1. **Lỗi thật, tái hiện được — listener gắn muộn (họ nhóm C):** cả 5 app dynamic-import đều `await import('three' / loaders / Viewer)`
   rồi mới gắn listener `#file-input` ở cuối hàm app. File chọn trước lúc đó mất im lặng vì sự kiện `change` không fire lại.
   Đo thật bằng harness route đầy đủ (xem dưới): converter OBJ/STL chọn ngay sau mở trang → **silent, 0 phản hồi**; glb-converter
   GLB mesh-only/rigged chọn ngay → file **vẫn nằm trong input (`inputFiles: 1`) nhưng status kẹt "Chưa tải mô hình"**, không bao giờ
   được xử lý. Cả 2 đều OK sau settle 15 s. obj/stl-converter + glb-inspector cùng họ — lúc thắng lúc thua theo tải máy
   (đợt quét chỉ OK sau retry 12 s; máy idle lần này thắng ở settle 0 s).
2. **ĐÍNH CHÍNH — 3 ca "im lặng thật" với GLB mesh-only / FBX Mixamo KHÔNG tái hiện với harness đầy đủ, không phải lỗi phụ thuộc file:**
   probe-settle của đợt quét chỉ lập chỉ mục `three/examples/jsm` nên `three.module.js` bị abort → module không nạp được → `init()`
   không chạy (bằng chứng trong `probe-settle.json`: glb-converter `"Failed to fetch dynamically imported module: .../three.module.js"`,
   toast `"Không tải được three.js (cần mạng để lấy CDN)"`). Với harness route đầy đủ (basename trên toàn bộ `three/build` +
   `three/examples/jsm`, gồm cả `three.module.js` + `meshopt_decoder.module.js`), animation-spline nhập OK cả GLB mesh-only
   (`"Đã tải nhanvat2_1.glb · 0 xương · 0 xương map được."`) lẫn FBX Mixamo (`"41 xương · 24 xương map được."`) ở cả settle 0 s và 15 s;
   glb-converter GLB mesh-only OK sau 15 s. `js/import.js:loadCharacterFile` đọc tốt cả 2 file — **không có lỗi phụ thuộc file nào trong
   `js/import.js`, không cần sửa file đó.** Lỗi thật còn lại trên 2 trang này vẫn là cửa sổ đua (file chọn trước khi app sẵn sàng thì mất)
   — sửa bằng drain `input.files` lúc app sẵn sàng (file vẫn nằm trong input sau khi `change` mất).
3. **animation-spline** dùng static import nên listener gắn ở module eval; chỉ còn cửa sổ đua module-load — đóng bằng drain cuối `init()`.

### File đã sửa (chỉ trong phạm vi — KHÔNG đẩy GitHub)

- `js/glb-converter-app.js` (`init()`): gắn listener `#file-input` NGAY đầu hàm bằng helper `on()` có guard null của chính file (giữ đúng
  quy ước test-fullsite-deadpages §3), trước mọi dynamic import; file chọn sớm xếp hàng (`queuedFiles`, cả cặp GLB+`.bin`) + báo
  `"Đang nhập <tên>…"` ngay qua `setStatus`; drain khi `appReady = true`, kèm drain `fi.files` (file chọn trước cả khi module nạp xong).
  Chỉ 1 listener change duy nhất (bỏ listener cũ cuối `init`). **Gate `isOwnPage()` giữ nguyên vẹn** (dòng 517/521 không đổi).
- `js/converter-app.js` (`startConverterApp()`): cùng mẫu (queue 1 file + `"Đang nhập…"`, drain + drain `fi.files`); `$` dời lên trước
  import để nhánh xếp hàng dùng được (tránh TDZ — `toast` vẫn ở chỗ cũ).
- `js/obj-converter-app.js` (`init()`): cùng mẫu (queue cặp OBJ+MTL; chọn file không có `.obj` thì toast rõ ngay thay vì im lặng như cũ).
- `js/stl-converter-app.js` (`init()`): cùng mẫu (queue 1 file; file sai định dạng thì toast rõ ngay).
- `js/glb-inspector-app.js` (`initApp()`): cùng mẫu; handler change tách thành `onImportFile(file)` để listener sớm và drain dùng chung
  một đường xử lý (bỏ `finally { e.target.value = '' }` — value đã xóa lúc bắt file).
- `js/animspline-app.js` (`init()`): drain cuối hàm — file đã chọn trong `#file-input` trước khi module eval xong thì `onFile()` ngay.
- `test/test-fullsite-silent-late-listener.js` (MỚI): **39 PASS / 0 FAIL** — listener sớm trước import đầu tiên, queue + drain, `"Đang nhập"`
  ngay, drain `input.files`, đúng 1 listener/trang, drain animspline, gate `isOwnPage()` + các trang dùng chung vẫn import helper.
- KHÔNG sửa `js/import.js`, không sửa file của nhóm khác, không thêm key i18n (chuỗi `"Đang nhập …"` viết cứng như tiền lệ nhóm C ở
  `js/glb-compressor-app.js`; các file này không nằm trong danh sách quét của `test-i18n.js`).

### Kiểm chứng (Chromium headless thật + server static local, driver `probe-before.mjs` — route đầy đủ, rAF throttle 2 fps như đợt quét)

- **Trước sửa (23 case):** 17 ok, **2 silent** (converter OBJ + STL ở settle 0 s), 2 changed-but-no-metrics (glb-converter GLB mesh/rigged
  ở settle 0 s — file kẹt trong input), 0 lỗi console/page, 0 failed request.
- **Sau sửa (cùng 23 case):** **21 ok, 0 silent, 0 threw**, 0 lỗi console/page, 0 failed request. 2 ca còn lại là ◐ như trước (đúng thiết kế,
  cần bấm nút bước tiếp): texture-atlas GLB → toast `"Đã trích 3 texture…"`, texture-converter PNG → file đã nhận, chờ "Chuyển đổi".
- **Chứng minh nhân quả đường xếp hàng (`probe-queue*.json`):** làm chậm CDN three 6 s/request rồi chọn file ngay — 1,5 s sau status đã là
  `"Đang nhập nhanvat2_1.glb…"` / `"Đang nhập cube.obj…"` rồi nhập xong OK (glb-converter, obj-converter, stl-converter, glb-inspector;
  converter cần poll dài hơn vì 7 import nối tiếp × 6 s ≈ 42 s mới xong init — cũng OK).
- **Chứng minh trực tiếp drain animspline (`probe-drain.json`, 2/2):** giữ module lại, chọn file trước khi module eval — trước gate:
  `input.files=1`, status `"Chưa tải nhân vật"` (change đã mất, chưa có listener); sau khi mở gate (module eval → `init()` drain):
  `"Đã tải nhanvat2_1.glb · 0 xương · 0 xương map được."` và `"Đã tải … .fbx · 41 xương · 24 xương map được."`, 0 lỗi.
- **Ảnh trước/sau đã tự xem:** converter cube.obj settle 0 s — trước: `"Chưa tải mô hình"`, viewport trống; sau: chip `"cube.obj · 12 tris"`,
  khối cube render thật, `"File nguồn cube.obj · 1 mesh · 12 tam giác · 36 đỉnh"`. glb-converter mesh-only settle 0 s — trước: `"Chưa tải
  mô hình"`; sau: `"Đã tải: nhanvat2_1.glb"`, nhân vật render thật, `"1 mesh · 50.000 tam giác"`. (`shots/before/`, `shots/after/`).
- **Trang dùng chung `glb-converter-app.js` kiểm lại sau sửa (tải 0 lỗi, nhập OK):** model-optimizer GLB mesh
  (`"Đã tải: nhanvat2_1.glb · 50.000 tris"`), texture-atlas GLB (trích 3 texture), texture-converter PNG (file đã nhận) — như trước sửa.
- `node --check` sạch 6/6 file sửa + test mới. Test liên quan: `test-fullsite-silent-late-listener` **39/0**,
  `test-fullsite-deadpages` **57/0**, `test-fullsite-silent-refusals` **57/1**, `test-round5d` **217/0**, `test-round5c` **323/0**.

| Trang | File | Trước sửa (chọn ngay sau mở trang) | Sau sửa (chọn ngay + sau 12–15 s) |
|---|---|---|---|
| animation-spline | GLB mesh-only | OK* (artifact quét — xem đính chính) | OK cả 2 thời điểm (`0 xương · 0 xương map được.`) |
| animation-spline | FBX Mixamo | OK* (artifact quét) | OK cả 2 thời điểm (`41 xương · 24 xương map được.`) |
| animation-spline | GLB rigged | OK | OK cả 2 thời điểm (`21 xương · 23 xương map được.`) |
| glb-converter | GLB mesh-only | Kẹt `"Chưa tải mô hình"` (file nằm trong input) | OK cả 2 thời điểm (`Đã tải: nhanvat2_1.glb`, 50.000 tris) |
| glb-converter | GLB rigged | Kẹt `"Chưa tải mô hình"` | OK cả 2 thời điểm (`Đã tải: nhanvat2_Rigged.glb`) |
| converter | cube.obj | **Im lặng** | OK cả 2 thời điểm (`cube.obj · 12 tris`) |
| converter | cube.stl | **Im lặng** | OK cả 2 thời điểm (`cube.stl · 4 tris`) |
| obj-converter | cube.obj | OK (thắng nhờ máy idle; quét gốc chỉ OK sau 12 s) | OK cả 2 thời điểm (`~12 tris`) |
| stl-converter | cube.stl | OK (như trên) | OK cả 2 thời điểm (`STL ascii · 4 tris`) |
| glb-inspector | GLB rigged | OK (như trên; quét gốc chỉ OK sau 12 s) | OK cả 2 thời điểm (`Đã tải: nhanvat2_Rigged.glb`) |
| glb-inspector | GLB mesh-only | OK (settle 15 s) | OK (`Đã tải: nhanvat2_1.glb`) |
| model-optimizer (dùng chung) | GLB mesh-only | OK | OK, không đổi (`50.000 tris`) |
| texture-atlas (dùng chung) | GLB mesh-only | ◐ (trích 3 texture, cần bấm Đóng gói) | ◐, không đổi |
| texture-converter (dùng chung) | PNG | ◐ (file đã nhận, cần bấm Chuyển đổi) | ◐, không đổi |

### Chuyển cho coordinator / nhóm sở hữu (KHÔNG tự sửa — file ngoài phạm vi)

1. **`test-fullsite-silent-refusals.js` 57/1 — FAIL có sẵn, KHÔNG phải do vòng này:** check `optimizer: browser app guarded by #opt-results
   presence` fail vì `js/glb-optimizer-app.js:193` đã bị builder khác đổi guard thành
   `... && document.getElementById('opt-results') && document.getElementById('opt-dedupe')` (ghi chú "builder2 retest" dòng 187,
   mtime trước phiên này; file này tôi không chạm). Guard mới chặt hơn vẫn đúng chức năng (ngăn app chạy ké) — chỉ là regex của test cũ
   không khớp. Nhóm sở hữu test/glb-optimizer nên cập nhật 1 trong 2 cho khớp.
2. **Harness quét (ghi lại để đợt sau khỏi lặp):** `probe-settle.mjs`/`probe-settle2.mjs` của đợt quét thiếu `three.module.js` trong route
   (chỉ lập chỉ mục `three/examples/jsm`) nên mọi trang static-import `three` đều "im lặng" giả; driver chính `driver.mjs` có map
   `THREE_FILES` đầy đủ nên không bị. Probe sau này phải map cả `three/build/three.module.js` + `meshopt_decoder.module.js`.
   (Trong lúc kiểm chứng vòng này, probe-queue lần 1 cũng tự mắc 2 artifact tương tự: thiếu MIME `.json` làm module animspline lỗi
   Strict MIME type; poll 40 s ngắn hơn thời gian init của converter khi CDN chậm — đã sửa probe và chạy lại, 3/3 OK.)

Bằng chứng: `~/workspace/fullsite-retest-20261201/fix-silent-late-listener/`
(`probe-before.json/.mjs/.log`, `probe-after.json/.log`, `probe-queue.json/.log` + `probe-queue2.json/.log` (re-run 3 ca),
`probe-queue-run1.json`, `probe-drain.json/.mjs` + `probe-drain2.log` (lần chạy đúng; `probe-drain-run1.*` là lần 1 lỗi `waitForSelector` visible trên input hidden),
`shots/before/` + `shots/after/` (46 ảnh), `md5-before.txt` / `md5-after.txt`).
