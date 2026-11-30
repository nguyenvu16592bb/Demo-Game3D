# Auto Gen — Thanh loading tiến độ + % (2026-11-30)

Quy tắc đứng của user: mọi nút chạy lâu phải có thanh loading với **% tiến độ,
tên bước hiện tại, ETA khi đo được** (không đo được thì hiện thời gian đã chạy,
KHÔNG bịa số), **nút Hủy phải hủy thật**.

## Mô hình bước lớn

% chính luôn theo **bước lớn** của luồng:

```
% = (số bước lớn đã xong + tiến độ đo được trong bước lớn hiện tại) / tổng số bước lớn
```

Mỗi bước lớn có % riêng + tên bước; % tổng là tổng cộng dồn. Tiến độ con trong
một bước lớn chỉ hiện thêm khi đo được (ví dụ: nén texture 2/3, mức LOD 3/8),
không bao giờ thay thế % chính. Nút chỉ chạy một phần bước của trang thì docs
ghi rõ phần đó — không bịa thêm bước.

## Module dùng chung: `js/autogen-progress.js`

Lớp mỏng trên `js/progress-bar.js` có sẵn (không viết lại thanh mới, không tạo
2 thanh chồng nhau):

- `wireAutoGenBar(container, opts)` — tạo thanh pipeline (bar + % + tên bước +
  thời gian đã chạy + ETA khi đo được + nút Hủy). Text tiếng Việt mặc định.
- `runSteps(steps, { bar, signal, onStep })` — chạy tuần tự `[{ label, run }]`,
  vẽ tiến độ thật theo bước, kiểm tra cờ hủy TRƯỚC và SAU mỗi bước, dừng sạch
  khi hủy (bước đã xong giữ nguyên), bước lỗi thì `bar.fail()` và dừng (bước
  sau không chạy). `run` nhận `{ progress(frac, subLabel) }` cho tiến độ con.
- `stepPercent(doneSteps, stepFrac, totalSteps)` / `stepLabel(label, i, n)`
  — toán % thuần, test được không cần DOM.
- `computeETA` / `formatDuration` — re-export từ `progress-bar.js`; ETA chỉ
  hiện khi có số đo (`done > 0` và `elapsed > 0`), ngược lại hiện thời gian
  đã chạy.

Test: `test/test-autogen-progress.js` — **36 PASS / 0 FAIL** (toán %, ETA,
hủy dừng thật giữa các bước, hủy trước khi chạy, bước lỗi dừng pipeline).

CSS: dùng class `.autogen-progress` / `.apb-*` có sẵn trong `css/main.css`
(bar gọn, hiển thị tốt ở 390px, không che nút, không tràn ngang).

## Kiểm kê toàn bộ 38 trang

### Trang chính (10 trang)

| Trang | Nút Auto Gen | Bước lớn nút chạy | Đã có trước | Đã thêm trong đợt này |
|---|---|---|---|---|
| `tools/basicrig.html` | `btn-br-autogen` (Auto Gen, 6 bước: chuẩn bị → Standard 64 → Control Rig → Bind Bone Heat → …) | 6 | Đủ: bar + % + tên bước + thời gian + ETA + Hủy thật | Không cần sửa; đã kiểm chứng hủy thật ở bước 3/6 |
| `tools/basicAI.html` | `bai-ai-rig-btn` (AI Rig, 8 bước) | 8 | Đủ, hủy được | — |
| | `bai-video-autogen-btn` (Video→Animation, 9 bước) | 9 | Đủ, hủy được, có ETA | — |
| | `bai-manual-rig-btn` (Rig tay, 3 bước: kiểm cổ → tạo rig → Bind) | 3 | **KHÔNG có thanh** — Bone Heat chạy không báo gì | **MỚI:** bar 3 bước + % + tên bước + thời gian + Hủy (kiểm tra cờ sau bước kiểm cổ và sau Bind; hủy ở Bind thì rig đã tạo nhưng chưa Bind, báo rõ để bấm "Bind lại") |
| | `bai-rebind-btn` (Bind lại, 1 bước) | 1 | **KHÔNG có thanh** | **MỚI:** bar 1 bước + tiến độ con theo từng mesh + Hủy |
| | Export GLB (1 bước, nhanh) | 1 | Không có thanh — nhanh, không cần | — |
| `tools/basicaccurig.html` | Auto-Rig (4 bước), Calibrate (14 tư thế), Bind (2 bước), Corrective (4), Extreme (5), Test Rig (14), Export, Batch Rig, "Kiểm tra toàn diện" (4) | theo nút | Đủ: bar cho các luồng; các luồng đo nhanh (đồng bộ, 1 lần gọi `measureTestRig` / `ensureNeck` + `generateRig`) để `cancellable:false` là ĐÚNG — không có điểm dừng an toàn giữa chừng | Không cần sửa |
| `tools/advanced-animation.html` | `btn-aa-rig` (importAndRig), MM compare, T2M, Retarget, Warp, Inertial, Ragdoll, Loco, Compress (11 luồng qua `AdvProgress`) | theo luồng | Bar + % + tên bước + thời gian + Hủy; **ETA KHÔNG BAO GIỜ hiện** (`set(frac, etaSec)` chỉ hiện ETA khi caller truyền `etaSec`, không caller nào truyền) | **MỚI:** `js/advanim-progress.js` tự tính ETA từ tốc độ đo được khi `p > 0.02` và đã chạy > 0: `còn ~Xs` / `còn ~X phút`; chưa đo được thì để trống (thời gian vẫn hiện) |
| `tools/meshy-pipeline.html` | `mp-autopipe-btn` (Auto Pipeline, 7 bước) | 7 | Đủ, hủy được giữa các bước | — (đo thật: 21,9 s, bar hiện, maxPct 100, Hủy bật) |
| | Auto-Rig (8 bước) | 8 | Đủ, hủy được | — |
| | Remesh (2 bước) | 2 | Bar + % + tên bước + thời gian, **không Hủy** | Không sửa được: decimation là 1 lần chạy đồng bộ, không có điểm dừng an toàn — ghi rõ là giới hạn đã biết (Auto Pipeline chứa Remesh ở bước 2 thì hủy được giữa các bước). Đo thật: 3,2 s |
| `tools/rig-algorithms.html` | So sánh Skin, So sánh IK, UniRig, HumanRig, Pinocchio, Export | theo nút | Bar + % + tên bước + thời gian + nút Hủy luôn bật; **ETA ghi cứng "chưa đo được ETA"** (không bao giờ tính); **IK compare không có `Prog.update` nào và không kiểm tra hủy** | **MỚI:** `js/rig-algorithms.js` tự tính ETA như advanim; IK compare thêm update ở 15% (CCD/FABRIK) → kiểm hủy → 55% (Jacobian DLS) → kiểm hủy → 85% (vẽ 3 đường giải) → 100% |
| `tools/lod.html` | `btn-lod-budget` (LOD theo ngân sách, 8 mức) | 8 | Đủ: ProgressBar hủy được, có signal thật | — |
| | `btn-generate` / `btn-generate-all` → `generateAll()` (8 mức LOD) | 8 | **KHÔNG có tiến độ** (chạy đồng bộ, vài giây, im lặng) | **MỚI:** bar qua `wireAutoGenBar` (`#lod-generate-slot`), % theo từng mức LOD, Hủy giữa các mức; hủy thì bỏ các clone dở dang, giữ nguyên kết quả LOD cũ (kể cả nút Xuất), không vẽ bảng thiếu mức. **Lỗi nối đã tìm ra khi kiểm bằng trình duyệt (xem dưới): `wireAutoGenBar` trả `{bar, controller, signal}` — code đầu gọi `.start()` trên wrapper nên ném `TypeError: generateBar.start is not a function`, bar chỉ được tạo mà không bao giờ chạy (timer vẫn chạy, pct kẹt "…%"). Đã sửa: gọi method trên `.bar`, giữ `.signal` cho kiểm hủy; thêm test hồi quy (mục 12, `test-autogen-progress.js`). Đo thật sau sửa: chạy đủ 8 mức trong 12 s, bar hiện "LOD3 — 4.974 tris", 100%, "Xong trong 12 s" |
| `tools/texture.html` | `btn-tex-budget` (Texture theo ngân sách, 2 bước) | 2 | Bar, `cancellable:false` (bước tìm kiếm là toán đồng bộ, nhanh — không cần hủy) | — |
| | `btn-apply` → `onApply()` (tạo UV → nén từng texture → gán + bake) | 3 | **KHÔNG có tiến độ** | **MỚI:** bar qua `wireAutoGenBar` (`#tex-apply-slot`), 3 bước lớn + tiến độ con theo từng texture, Hủy giữa các texture và trước bước 2 (bản optimized là clone — hủy thì bỏ, bản gốc không đổi; hủy không hiện toast "thất bại"). Chạy từ nút Ngân sách thì báo vào **bước 2 của bar ngân sách** (không tạo bar thứ hai). **Cùng lỗi nối như LOD** (`texApplyBar.start is not a function`) — đã sửa giống vậy (`.bar` cho method, `.signal` cho hủy) |
| `tools/animation.html` | `btn-ags-master` (Auto Gen master, 7 bước: rig → testrig → autogen → mapping → retarget → apply → export), `btn-autogen`, `btn-auto-rig`, `btn-bind-mesh`, `btn-test-rig`, `btn-accurig` | 7 (master) | Đã có ProgressBar (`js/app.js:2529`, `cancellable:true`; master kiểm `signal.aborted` từng bước) | **KHÓA — builder Hoạt ảnh đang sửa.** Chỉ viết bản tích hợp: `~/workspace/autogen-progress-test/INTEGRATION-animation-blender-addons.md` |
| `tools/blender-addons.html` | Smart Rig, Modular, Bind lại, QuickRig, Rigify, Puppet Rig, Auto Skin, RealMotion apply/retarget, Cascadeur retarget, Addon Manager, … (17 luồng đã nối `ArpProgress`) | theo nút | `ArpProgress` riêng của trang; `step(label, frac)` không có ETA (chỉ 1 chỗ gọi `setEta` — Addon Manager) | **KHÓA — builder tay đơ/Puppet đang sửa.** Chỉ viết bản tích hợp (xem file trên): tính ETA trong `ArpProgress.step()` từ frac + thời gian đã chạy khi pct > 5%; 13 nút chưa nối (skin, hand, footroll, ikfk, spline, sec, apose, custom, quad, expr, smart-place, smart-guess, remap, export2) — đo thời lượng trước, chỉ nối nút nào chạy > ~1 s, dùng đúng `ArpProgress` của trang |

### Trang đơn năng — đã kiểm kê, CHƯA nối (đợt sau)

Mỗi trang có **một** nút chạy chính = nút auto-gen của trang đó. Chưa trang
nào có thanh loading. Cần đo thời lượng thật bằng trình duyệt trước khi nối
(không đoán thời gian), rồi nối bằng `wireAutoGenBar` theo đúng mẫu LOD/Texture.

| Trang | Nút chạy chính | File xử lý |
|---|---|---|
| `tools/retopology.html` | `btn-optimize` (Tối ưu lưới) | `js/retopology-app.js` |
| `tools/glb-optimizer.html` / `tools/model-optimizer.html` | `btn-apply` (Áp dụng tối ưu) | `js/*-optimizer*.js` |
| `tools/converter.html` / `glb-converter.html` / `obj-converter.html` / `stl-converter.html` | `btn-convert` | `js/*-converter*.js` |
| `tools/glb-compressor.html` | `btn-apply` (Nén GLB) | `js/glb-compressor*.js` |
| `tools/texture-atlas.html` | `btn-pack` | `js/texture-atlas*.js` |
| `tools/texture-compressor.html` | `btn-compress` | `js/texture-compressor*.js` |
| `tools/texture-converter.html` | `btn-convert` (Chuyển đổi tất cả) | `js/texture-converter*.js` |
| `tools/analyzer.html` | Phân tích chạy khi nhập file | `js/analyzer-app.js` |
| `tools/mesh-cleaner.html` | `btn-clean` (Áp dụng làm sạch), `btn-review` | `js/cleaner-app.js` |
| `tools/testrig-3dlabtools.html` | `btn-run-testrig` (14 tư thế) | `js/testrig-3dlabtools-page.js` |
| `tools/model-validator.html` | `btn-run` (Chạy kiểm tra) | `js/model-validator*.js` |
| `tools/file-validator.html` | Kiểm tra khi chọn file | `js/file-validator*.js` |

### Trang chỉ xem — không có nút chạy, không cần thanh

`texture-inspector.html`, `glb-inspector.html`, `model-metadata.html`,
`model-statistics.html`, `material-inspector.html`, `3d-viewer.html`,
`gltf-viewer.html`, `obj-viewer.html`, `stl-viewer.html`.

### Trang placeholder — KHÔNG có nút Auto Gen

`landscape.html`, `physics.html`, `pipeline.html` (0 nút, chỉ hiện
"Chưa xác minh"). Ghi rõ: không có nút để nối, không bịa thêm bước.

## Cách dùng module (cho builder sau)

```js
import { wireAutoGenBar, runSteps } from './autogen-progress.js';

// 1. Một bar cho cả luồng, đặt slot <div id="x-slot"> ngay dưới nút chạy.
const bar = wireAutoGenBar($('x-slot'), { texts: pbTexts() });

// 2a. Luồng có bước lớn rõ ràng — dùng runSteps (tự vẽ %, tự kiểm hủy):
await runSteps([
  { label: 'Rig', run: async ({ progress }) => { /* progress(0.5, 'đang bind…') */ } },
  { label: 'Test Rig', run: async () => { /* … */ } },
], { bar });

// 2b. Luồng tự vẽ tay (đã có vòng lặp riêng) — dùng bar.setProgress(done, total, label)
//     và kiểm tra bar.signal.aborted giữa các bước; hủy thì dừng và KHÔNG gọi
//     complete()/fail() (bar đã tự hiện "Đã hủy" qua nút Hủy của nó).
```

Quy tắc: **một luồng = một bar**. Luồng con chạy trong luồng lớn thì báo tiến
độ vào bar của luồng lớn (xem `onApply` trong `js/texture-app.js`: nút Ngân
sách báo vào bước 2 của bar ngân sách, không tạo bar mới). Nhãn hiển thị đi
qua `t(lang, key)` trong `js/i18n.js` — không hard-code tiếng Việt trong
`js/*-app.js` (test `test-i18n.js` kiểm tra việc này).

**Lưu ý về `wireAutoGenBar` — 2 lỗi đã gặp và sửa:**

1. **Gọi method trên wrapper thay vì `.bar`:** hàm trả về `{bar, controller,
   signal}` (giống `createPipelineBar`), KHÔNG phải chính cái bar. Trang gọi
   phải dùng `w.bar.start(...)` / `w.bar.setProgress(...)` /
   `w.bar.complete()` / `w.bar.fail(...)` và `w.signal` để kiểm hủy. Gọi
   `.start()` trực tiếp trên giá trị trả về sẽ ném `TypeError` ngay lần bấm đầu
   tiên và bar chỉ được tạo mà không bao giờ hiện (đã xảy ra ở LOD + Texture,
   phát hiện nhờ kiểm bằng trình duyệt thật; test mục 12 trong
   `test/test-autogen-progress.js` pin đúng hình dạng này).
2. **Signal cũ sau khi hủy (stale signal):** `AbortSignal` từ lần chạy trước
   vẫn ở trạng thái aborted mãi mãi, nên lần chạy thứ hai trên cùng một bar
   bị hủy ngay lập tức (Texture: chạy đủ sau khi hủy thì kẹt ở 33%, timer vẫn
   chạy, không bao giờ xong — đo thật; LOD: lần chạy đủ sau khi hủy thì bị
   hủy ngay nhưng kết quả của lần trước còn đó nên driver đọc nhầm là xong).
   Sửa ở `js/progress-bar.js`: chính `ProgressBar` sở hữu `AbortController`
   (`cancel()` abort nó, `reset()`/`start()` tạo controller + signal MỚI),
   `createPipelineBar` trả `controller`/`signal` dạng getter trỏ vào bar nên
   luôn là signal của lần chạy hiện tại. Trang gọi phải đọc `w.signal` SAU
   `start()`, theo từng lần chạy (không cache signal qua các lần chạy).
   Test mục 13 trong `test/test-autogen-progress.js` pin hành vi này
   (hủy → start lại → signal mới chưa aborted → chạy đủ xong).
   LOD thêm kiểm tra signal sau vòng lặp: hủy rơi vào đúng lúc decimation
   mức cuối vẫn tính là hủy (bỏ kết quả) thay vì "xong".

## Giới hạn đã biết

- Meshey Remesh: bar hiện nhưng không hủy được (1 lần chạy đồng bộ). Auto
  Pipeline chứa nó thì hủy được giữa các bước.
- Texture budget: không hủy được (bước tìm kiếm là toán đồng bộ, nhanh).
- Các luồng đo nhanh (< ~200 ms, toán đồng bộ 1 lần gọi): cố tình không có
  thanh và không có Hủy (basicaccurig Auto-Rig/TestRig/Calibrate/…,
  basicAI retarget/locomotion/layer/split, meshy doBlend/doProceduralTexture).
- BasicAI `Prog` hiện thời gian đã chạy + "chưa đo được ETA" (không tính ETA
  từ tốc độ) — đúng quy tắc (hiện thời gian thay vì bịa ETA).
- Basicrig: trường ETA để trống trong lần chạy bị hủy ở 33% (thời gian đã
  chạy vẫn hiện "18.2 s") — cần quan sát thêm ở lần chạy đủ để biết ETA có
  hiện khi đủ số đo hay không.

## Kiểm chứng (trình duyệt thật, file `nhanvat2_1.glb` 50.000 tris)

Bằng chứng: `~/workspace/autogen-progress-test/report.json` + ảnh `verify*.png`
+ `verify3-*.png` + `verify5-*.png`.

- basicrig Auto Gen + Hủy ở 30%: **PASS** — bar hiện, bước 1/6 → 3/6, 33%,
  log "Đã hủy Auto Gen ở bước 3/6 (đang Bind) — dừng sạch, giữ nguyên trạng
  thái của các bước đã xong." Layout 390/768/1280/1919: không tràn, không
  nút chồng.
- basicAI Rig tay (chạy đủ): **PASS** — 100%, "Rig tay (standard64) xong —
  64 xương." trong 15 s; Test Rig 81/100 PASS · 14/14. Bind lại: **PASS** —
  100%, "Bind lại xong — 1,024 đỉnh." trong 13 s. Layout 390/768/1280/1919:
  không tràn; **chồng nút báo ở 4 cỡ là GIẢ DƯƠNG** — các nút clip nằm trong
  `#bai-clip-list` (`overflow:auto`, cao 260px) nên phần cuộn ra ngoài bị
  cắt, không đè lên nút nào (ảnh `verify5-basicai-390.png` chụp trang sạch,
  không chồng).
- basicAI Rig tay + Hủy: **CHƯA CHỨNG MINH BẰNG TRÌNH DUYỆT** — đã thử 2 lần:
  lần 1 bấm Hủy rơi vào lúc chạy đã xong 100%; lần 2 trigger bấm khi nhãn
  hiện "bước 3/3" không bao giờ kích hoạt vì % của bước Bind nhảy thẳng lên
  100% trước khi mẫu đọc được (chạy đủ chỉ 15–35 s, mẫu đọc dưới tải VM
  chậm hơn nhiều). Kiểm tra hủy CÓ trong code (sau bước kiểm cổ, sau Bind;
  `bindRig` kiểm tra từng mesh + yield giữa các mesh) và cơ chế hủy đã
  chứng minh bằng unit test (`runSteps` hủy dừng thật) + bằng các trang
  khác (basicrig/LOD/Texture hủy thật). Cần kiểm lại bằng file lớn hơn
  (FBX 141k verts → Bind lâu hơn) hoặc khi VM rảnh.
- LOD Generate + Hủy: **PASS** — hủy ở 67% (5/8 mức), "Đã hủy" + "Đã hủy
  sau 23 s", bảng kết quả TRỐNG sau khi hủy (bỏ clone dở dang đúng như
  thiết kế; kết quả cũ giữ nguyên). Chạy đủ: **PASS** — 8/8 mức trong 16 s,
  "LOD3 — 4.974 tris", 100%, "Xong trong 16 s".
- Texture Apply + Hủy: **PASS** — hủy ở 33% (đang nén texture 1/3),
  "Đã hủy" + "Đã hủy sau 13 s", nút so sánh chưa bật (không áp dở).
  Chạy đủ: **PASS** — 100%, "Áp dụng tối ưu", "Xong trong 33 s", ETA
  hiện thật "Còn ~58 s (ước tính)" giữa chừng.
- advanced-animation ETA: **CHƯA KIỂM BẰNG TRÌNH DUYỆT** — 3 lần thử đều
  lỗi ở bước tải trang (`#aa-file` không xuất hiện trong 30–120 s dưới tải
  VM; tester toàn site đã kiểm trang này OK, 1 trong 3 trang sạch). Bù lại:
  test mới `test/test-advanim-progress.js` **15 PASS / 0 FAIL** (ETA tính
  từ tốc độ đo được, ẩn khi chưa đo được, `etaSec` truyền vào thắng, finish
  xóa ETA); công thức ETA giống hệt rig-algorithms (đã chứng minh bằng
  trình duyệt: "còn < 1 s").
- rig-algorithms IK compare: **PASS** — bar hiện, nhãn bước "Chạy Jacobian
  DLS…", ETA "còn < 1 s", kết quả so sánh xuất hiện; rig: "Xong" 100%,
  "đã chạy 8.1s · còn < 1 s".
- 390px: LOD + Texture tràn ngang `scrollW=634` — **lỗi hệ thống có sẵn,
  KHÔNG do đợt này**: tester toàn site ghi nhận tràn 634px trên 24/35 trang;
  riêng Texture xác định được bảng kết quả rộng 508px; LOD không tìm thấy
  phần tử nào rộng > 390px (tràn do phần tử lệch phải, chưa xác định).
  Không sửa trong đợt này (phạm vi là thanh loading).
- Console error: 7 lỗi ghi nhận, TẤT CẢ đều từ code cũ trước khi sửa
  (5 lỗi `generateBar.start / .fail is not a function` + `texApplyBar.start
  is not a function` ở driver 2, 2 lỗi log `{code: cancelled}` do
  `console.error` đặt sai chỗ — cả hai đã sửa; driver 4+5: **0 console
  error mới**).

### 2 lỗi thật tìm ra nhờ kiểm bằng trình duyệt (đã sửa + kiểm lại)

1. **Gọi method trên wrapper** (`wireAutoGenBar` trả `{bar, controller,
   signal}`): lần bấm đầu ném `TypeError: generateBar.start is not a
   function`, bar chỉ được tạo mà không chạy (timer vẫn chạy, pct kẹt
   "…%"). Sửa: gọi method trên `.bar` (LOD + Texture); test hồi quy mục 12.
2. **Signal cũ sau khi hủy:** signal aborted mãi mãi → lần chạy thứ hai
   trên cùng bar bị hủy ngay lập tức (Texture kẹt 33% ~5 phút). Sửa ở
   `js/progress-bar.js`: `ProgressBar` tự sở hữu controller, `reset()` tạo
   signal mới; `createPipelineBar` trả `controller`/`signal` dạng getter.
   Test hồi quy mục 13 + kiểm lại bằng trình duyệt (Texture hủy → chạy đủ
   xong trong 33 s).

## Test

- `test/test-autogen-progress.js`: **48 PASS / 0 FAIL** (36 gốc + 6 hồi quy
  wrapper + 6 hồi quy signal mới).
- `test/test-advanim-progress.js` (mới): **15 PASS / 0 FAIL**.
- `test/test-autogen-suite.js` (trang Hoạt ảnh, dùng chung progress-bar):
  93 PASS / 0 FAIL — sửa `progress-bar.js` không làm vỡ.
- `test/test-lod.js`: 66/0; `test/test-texture.js`: 79/0.
- Toàn cây (chạy `~/workspace/animation-redesign-test/run-full-suite.sh`,
  xem số cuối trong báo cáo gửi parent): trước đợt sửa
  **4.616 PASS / 3 FAIL, 55 suites** — 3 FAIL đều ở `test/test-i18n.js`;
  2 FAIL do nhãn tiếng Việt hard-code trong đợt này (`js/lod-app.js`,
  `js/texture-app.js`) **đã sửa** (dùng key `t(lang, …)` có sẵn +
  nhãn trung lập `Texture i/n`); 1 FAIL còn lại ở `js/app.js` là của
  builder Hoạt ảnh — **builder đó đã sửa xong 2026-11-30 ~18:07**
  (3 key i18n mới, `test-i18n.js` 48/0; full suite của họ 4.636/0;
  đã đẩy 2026-11-30 ~18:15 as `73343c6a` cùng bộ tay/Puppet).
  Số toàn cây cuối cùng xem trong báo cáo gửi parent (chạy lại sau khi
  mọi builder xong phần của mình).
