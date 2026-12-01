# Thư viện Blender — Docs

> **User không dùng Blender trên máy — mọi thứ làm xong phải dùng được ngay
> trong trình duyệt (GLB xuất ra), không yêu cầu mở Blender.**
> (User nói 2026-12-01 ~10:30: "không dùng blender trên máy".)
>
> Vì vậy trang Blender của repo có **hai đường chính, cả hai đều không cần
> cài Blender trên máy user** — và thư viện script ở cuối tài liệu này chỉ là
> **phụ lục tham khảo** cho đội kiểm chứng nội bộ trên VM.

## 1. Hai đường chính (không cần Blender trên máy)

### Đường 1 — Blender chạy trong trình duyệt (blender-wasm, PC)

**blender-wasm là gì?** Blender được biên dịch sang WebAssembly và chạy ngay
trong trình duyệt — cụ thể là bản dựng cộng đồng **HeyPuter (Blender 5.3
web)**. Đây **không phải bản chính thức** của Blender Foundation, không phải
blender.org: một bản Blender đầy đủ tính năng chạy bằng WebAssembly + WebGPU,
không cần cài đặt, không cần tải Blender về máy.

**Máy nào chạy được:**

| Yêu cầu | Chi tiết |
|---|---|
| Thiết bị | PC (Windows / macOS / Linux) |
| Trình duyệt | Chrome / Edge (bản mới, hỗ trợ WebGPU) |
| Đồ họa | WebGPU bật được (GPU thật, không phải máy ảo không GPU) |
| Tải lần đầu | ~62 MB (bản wasm + tài nguyên) |
| RAM | ~1 GB trống cho tab Blender |
| Điện thoại | **KHÔNG chạy được** — điện thoại không đủ WebGPU/RAM cho bản wasm này |

**Cách dùng (trên PC, trong trình duyệt):**

1. Mở trang `tools/blender-library.html`.
2. Chờ Blender wasm tải xong (~62 MB lần đầu, các lần sau trình duyệt cache).
3. Làm việc như Blender thật trong tab trình duyệt: mở file, rig, sửa,
   xuất.
4. **Lưu file: phải tải về.** File làm trong wasm chỉ nằm trong bộ nhớ/tab
   trình duyệt — đóng tab là mất. Luôn bấm tải file (.blend / .glb) về máy
   trước khi đóng tab.

**Giới hạn đường wasm:**

- Không phải bản chính thức — có thể thiếu/tính năng khác bản Blender cài đặt.
- Máy yếu / không có WebGPU thì không chạy được (trang sẽ báo rõ, xem đường 2).
- Không có EEVEE đầy đủ trên máy yếu; render nặng nên để chế độ viewport
  đơn giản.
- Trình duyệt **không xuất FBX trực tiếp** từ wasm — muốn FBX thì xuất GLB
  rồi dùng công cụ FBX của repo, hoặc nhờ đội kiểm chứng trên VM (phụ lục A).

### Đường 2 — Đường dự phòng trên điện thoại (không cần Blender)

Điện thoại không chạy được blender-wasm, nên mọi việc làm **ngay trong trình
duyệt điện thoại** bằng các công cụ web của repo:

1. **Rig/animation trong trình duyệt:** dùng các trang rig của repo
   (Auto Rig, Auto Gen Rig AI Pro, mocap video…) — đo landmark, đặt xương,
   gắn da, retarget clip — tất cả chạy bằng JavaScript/WebGL trên điện thoại.
2. **Xuất GLB dùng ngay:** bấm xuất GLB — file GLB mở được ngay trong trình
   duyệt, trong game, trong three.js, không cần mở Blender.
3. **Cần FBX?** Trình duyệt không xuất FBX trực tiếp. Cách làm: xuất GLB
   trên điện thoại → gửi GLB đó cho đội (hoặc mở lại trên PC có trình duyệt)
   → đội chạy script chuyển GLB → FBX trên VM kiểm chứng (phụ lục A,
   `export_optimized_fbx_blender51.py`) rồi gửi lại file FBX.
4. **File .blend?** Trình duyệt không đọc được hình học/skin/animation của
   .blend (xem `blend.*` trong i18n). Muốn dùng file .blend thì phải xuất
   GLB/FBX từ Blender trước — việc này đội làm trên VM, user không cần làm.

**Giới hạn chung (cả hai đường):**

- Trình duyệt không xuất FBX trực tiếp (chỉ GLB).
- File làm trong wasm phải tải về trước khi đóng tab, nếu không sẽ mất.
- Không có EEVEE/render nặng trên máy yếu — dùng viewport đơn giản.
- Mọi kết quả cuối cùng user nhận đều là **GLB dùng được ngay trong trình
  duyệt** — không yêu cầu user mở Blender.

## 2. Bảng danh mục script (PHỤ LỤC THAM KHẢO)

> **Chỉ tham khảo — user không dùng Blender trên máy nên không cần chạy các
> script này; đội dùng Blender trên VM để kiểm chứng nội bộ.**
>
> Mỗi script dưới đây đều ghi rõ "tham khảo, không cần chạy". Cột "Lệnh kiểm
> chứng nội bộ (VM)" là lệnh đội chạy trên VM — **không phải hướng dẫn user
> chạy trên PC của mình**. User không cần mở Blender, không cần gõ lệnh nào.

| # | Script | Nhóm | Làm gì (1 dòng) | Lệnh kiểm chứng nội bộ (VM) |
|---|---|---|---|---|
| 1 | `rebuild_rig_blender51.py` (218 dòng, 8.164 B) | Rig | Dựng armature từ joints JSON do web đo được, đặt roll khuỷu theo trục bản lề | `blender --background [IN.blend] --python scripts/rebuild_rig_blender51.py -- --joints joints.json [--out OUT.blend] [--armature NAME]` |
| 2 | `autorig_generate_rig_blender51.py` (2.326 dòng, 104.329 B) | Rig | Sinh rig từ hình học mesh đo thật (đo → đặt → kiểm → sửa, ≤ 3 vòng), xuất GLB + FBX + joints JSON | `blender --background --python scripts/autorig_generate_rig_blender51.py -- --mesh IN.glb --form auto --profile basic35 --outdir OUTDIR [--ground-truth GT.json] [--max-rounds 3] [--skin nearest\|boneheat] [--armature NAME] [--save-blend]` |
| 3 | `autorig_genai_blender51.py` (1.609 dòng, 78.998 B) | Rig | Auto-rig theo phương pháp Auto Rig Pro Gen AI, tái dùng 3 script rebuild/fix/check | `blender --background --python scripts/autorig_genai_blender51.py -- --mesh CHAR.glb [--profile basic35\|standard64] [--out PREFIX] [--rounds N] [--armature NAME] [--no-bind]` |
| 4 | `autorig_batch_blender51.py` (257 dòng, 10.809 B) | Rig | Sinh rig hàng loạt cho cả thư mục mesh, ghi batch-summary.json/log | `python3 scripts/autorig_batch_blender51.py --indir meshes/ --outdir batch-out/ [--pattern *.glb] [--form auto] [--profile basic35] [--max-rounds 3]` |
| 5 | `fix_arm_rig_blender51.py` (321 dòng, 12.398 B) | Sửa tay | Sửa tay rig: dời xương về khớp đo được, đặt roll khuỷu (hinge dot ≥ 0,9995), làm mượt skin tay | `blender --background IN.blend --python scripts/fix_arm_rig_blender51.py -- [--joints joints.json] [--out OUT.blend]` |
| 6 | `check_arm_rig_blender51.py` (270 dòng, 10.976 B) | Kiểm tra | Chẩn đoán chỉ-đọc rig tay: roll, trục bản lề, lệch khuỷu, test gập 90° | `blender --background FILE.blend --python scripts/check_arm_rig_blender51.py -- [--joints joints.json]` |
| 7 | `autorig_calibrate_blender51.py` (295 dòng, 12.787 B) | Kiểm tra | Hiệu chuẩn bảng tỉ lệ chiều cao với rig thật, xuất JSON sai số từng khớp (mm) | `blender --background --python scripts/autorig_calibrate_blender51.py -- --rig RIGGED.glb [--form auto\|standard\|quadruped] [--armature NAME] --out calibration.json` |
| 8 | `bvh_to_fbx_blender51.py` (874 dòng, 40.359 B) | Mocap | Retarget clip BVH (video mocap / CMU) lên nhân vật đã rig, xuất FBX đã bake | `blender --background --python scripts/bvh_to_fbx_blender51.py -- --bvh CLIP.bvh --char CHAR.glb --out OUT.fbx [--clip NAME] [--scale auto\|FLOAT] [--no-root-motion] [--frames N] [--fps FPS]` |
| 9 | `export_blend_to_fbx.py` (69 dòng, 2.167 B) | Export | Xuất scene .blend → FBX (chuẩn three.js, texture copy kèm) | `blender --background file.blend --python scripts/export_blend_to_fbx.py -- out.fbx` |
| 10 | `export_blend_to_glb.py` (63 dòng, 1.913 B) | Export | Xuất scene .blend → GLB (transform đã apply, dùng ngay trong trình duyệt) | `blender --background file.blend --python scripts/export_blend_to_glb.py -- out.glb` |
| 11 | `export_optimized_fbx_blender51.py` (359 dòng, 14.120 B) | Export | GLB (gốc/đã tối ưu) → FBX giữ đủ xương + clip + skin, verify bằng re-import | `blender --background --python scripts/export_optimized_fbx_blender51.py -- --input IN.glb [--output OUT.fbx] [--no-verify]` |
| 12 | `export_optimized_glb_blender51.py` (883 dòng, 36.236 B) | Tối ưu | Tối ưu GLB/FBX: xóa track hằng + giảm keyframe trong sai số đo được, verify lại | `blender --background --python scripts/export_optimized_glb_blender51.py -- --input IN.glb [--output OUT.glb] [--fbx-out OUT.fbx] [--max-angle-error-deg 0.5] [--max-loc-error-m 0.001]` |
| 13 | `model_optimizer_blender51.py` (630 dòng, 26.652 B) | Tối ưu | Tối ưu model → FBX: decimate, dọn weights 0, xóa xương thừa, verify re-import | `blender --background --python scripts/model_optimizer_blender51.py -- --input IN.glb\|IN.fbx [--output OUT.fbx] [--keep 0.5] [--no-decimate] [--no-cleanup-bones] [--no-cleanup-weights] [--no-verify] [--report REPORT.json]` |

Nhóm lọc trên trang: Rig (4) · Sửa tay (1) · Kiểm tra (2) · Mocap (1) ·
Export (3) · Tối ưu (2) — tổng 13 script.

## 3. Hướng dẫn từng script (tham khảo — đội kiểm chứng trên VM)

Mỗi script đều: **tham khảo, không cần chạy** (user không dùng Blender trên
máy). Phần dưới chỉ ghi đầu vào/đầu ra + giới hạn để đội tra cứu khi kiểm
chứng nội bộ; lệnh đầy đủ xem bảng §2 và trường `command` trong
`js/blender-library-catalog.js`.

### 3.1 Rig

- **rebuild_rig_blender51.py** — Vào: joints JSON (+ .blend tùy chọn). Ra:
  bản sao .blend mới + JSON (số xương, roll, hinge dot). Giới hạn: không tự
  skin (web đã tính bind weights cho GLB).
- **autorig_generate_rig_blender51.py** — Vào: mesh chưa rig (.glb/.fbx/.obj/
  .blend). Ra: GLB + FBX + joints JSON + JSON summary. Giới hạn: rig cũ trên
  file đã rig sẽ bị xóa và sinh lại; clip của rig cũ không mang theo.
  Dùng chung hàm hinge-roll với `rebuild_rig_blender51.py` (để 2 file cùng
  thư mục `scripts/`).
- **autorig_genai_blender51.py** — Vào: mesh chưa rig. Ra: PREFIX.blend +
  PREFIX.fbx + PREFIX-joints.json + PREFIX-verify.json. Giới hạn: `--no-bind`
  thì bỏ skin weights, kiểm tra pose chỉ đo armature trần. Cần 3 script
  rebuild/fix/check cùng thư mục.
- **autorig_batch_blender51.py** — Vào: thư mục mesh. Ra: batch-summary.json
  + .log + thư mục riêng từng file. Giới hạn: `--in-process` chỉ chạy trong
  Blender, không dùng với `python3` thường. Chạy bằng `python3` thường là
  chính (nó tự gọi Blender cho từng file).

### 3.2 Sửa tay

- **fix_arm_rig_blender51.py** — Vào: .blend có rig (+ joints JSON tùy
  chọn). Ra: bản sao `*-armfix.blend` + JSON từng bước. Giới hạn: không có
  `--joints` thì chỉ chạy roll + weights + kiểm tra gập, không dời xương.

### 3.3 Kiểm tra

- **check_arm_rig_blender51.py** — Chỉ đọc, không ghi file. Ngưỡng PASS:
  hinge dot ≥ 0,9995; lệch khuỷu ≤ 2 mm; trôi ngang khi gập 90° ≤ 5 mm.
  Không sửa gì — sửa bằng `fix_arm_rig_blender51.py` rồi kiểm lại bằng
  script này.
- **autorig_calibrate_blender51.py** — Vào: file đã rig. Ra:
  `calibration.json` (schema `autorig-calibration/1`, measured vs predicted
  từng khớp, mean/max error mm, tọa độ THREE Y-up). Chỉ đọc — file đầu vào
  không bao giờ bị ghi.

### 3.4 Mocap

- **bvh_to_fbx_blender51.py** — Vào: BVH + nhân vật đã rig. Ra: FBX đã bake
  clip + bản sao .blend. Giới hạn: hỗ trợ layout 31 khớp CMU và MonkForm;
  khớp lạ bị bỏ qua và báo cáo; BVH CMU dùng đơn vị ~0,057 m — để
  `--scale auto` tự khớp chiều cao.

### 3.5 Export

- **export_blend_to_fbx.py** — Vào: .blend đang mở. Ra: FBX (mặc định
  `<tên-blend>-from-blend.fbx`). Chỉ xuất armature + mesh.
- **export_blend_to_glb.py** — Vào: .blend đang mở. Ra: GLB dùng ngay trong
  trình duyệt (định dạng user nhận về).
- **export_optimized_fbx_blender51.py** — Vào: .glb. Ra: .fbx + JSON
  (EXPORTFBX_JSON_BEGIN/END). Giới hạn: file vào không bao giờ bị ghi đè
  (đường ra trùng đường vào bị từ chối); bỏ `--no-verify` thì báo cáo ghi
  `verified: false`.

### 3.6 Tối ưu

- **export_optimized_glb_blender51.py** — Vào: .glb/.fbx. Ra: GLB tối ưu
  (+ FBX tùy chọn) + JSON. Giới hạn: track hằng số nhưng khác pose mặc định
  (ví dụ xương giữ cố định 30°) được GIỮ; bước nào vượt ngưỡng sẽ rollback
  về snapshot và báo cáo rõ — rollback không tính là lỗi. Lưu ý Blender 5.1
  dùng action phân lớp (slotted, từ 4.4): FCurve nằm trong layer → strip →
  channelbag.
- **model_optimizer_blender51.py** — Vào: .glb/.fbx. Ra: FBX tối ưu + JSON
  (MODEL_OPTIMIZER_JSON_BEGIN/END). Exit: 0 = verify OK, 1 = sai lệch
  verify (hoặc bước lỗi nhưng vẫn ghi được FBX), 2 = đầu vào sai / sai
  phiên bản Blender. Giới hạn: decimate là collapse decimator (theo độ dài
  cạnh), chi tiết mỏng có thể mềm đi; texture KHÔNG downscale ở đây; xóa
  xương làm đổi armature — giữ file gốc nếu tool khác cần danh sách xương cũ.

## 4. Giới hạn còn lại

- blender-wasm là bản cộng đồng HeyPuter, không phải bản chính thức — tính
  năng có thể khác bản cài đặt; điện thoại không chạy được.
- Trình duyệt không xuất FBX trực tiếp; không đọc được .blend.
- File trong wasm phải tải về trước khi đóng tab.
- 2 script mới của builder 2 chưa có trong `scripts/` lúc kiểm kê
  (2026-12-01 ~10:30) — khi giao, thêm entry vào
  `js/blender-library-catalog.js`, thêm dòng vào bảng §2 + §3, chạy lại
  `node test/test-blender-library-catalog.js` (test sẽ FAIL nếu có file .py
  mới trên đĩa mà chưa có trong danh mục — đó là cố ý).
- Không hướng dẫn user chạy Blender 5.1 trên PC của mình nữa (quyết định
  2026-12-01 ~10:30). Mọi hướng dẫn "mở Scripting workspace, Open script,
  Run" cũ đều đã bỏ — chỉ còn lệnh kiểm chứng nội bộ trên VM trong bảng §2.

## 5. Sửa sau tích hợp (probe trình duyệt 2026-12-01, đã kiểm lại)

Probe đầu (không route CDN) và probe-v2 (route three@0.160.0 về vendor
local) phát hiện 2 lỗi thật ở đường dự phòng — cả 2 đều đã sửa trong
`js/blender-library-fallback.js` + test hồi quy, kiểm lại bằng trình duyệt
thật (bằng chứng `~/workspace/blender-library-test/integration/`):

1. **Kẹt 80% khi nhập file:** `renderActions()` gán
   `actionsBox.children.length = 0` — `children` của phần tử DOM thật là
   HTMLCollection (length chỉ có getter) nên ném TypeError, load dừng ở
   80% với lỗi "Cannot set property length of #<HTMLCollection> which
   has only a getter". Sửa: xóa dòng đó (`textContent = ''` ngay trên đã
   xóa hết con). Test hồi quy giả lập HTMLCollection thật (length
   getter-only) trong `test-blender-library-fallback.js` — test cũ dùng
   mảng thường nên không bắt được lỗi này.
2. **GLB xuất ra KHÔNG có rig:** module chỉ tính spec xương + weight
   thuần dữ liệu mà không bao giờ dựng xương thật — file xuất 2.233.368 B
   nhưng 0 skin / 0 khớp dù trạng thái báo "Đã rig xong: 35 xương". Sửa:
   sau khi tính spec, `loadFile` import động `js/auto-rig.js` rồi chạy
   `collectCharacterMeshes` → `computeSkinForCharacter` (Bone Heat,
   smoothPasses 2) → `bindRealBones` (xương THREE + SkinnedMesh +
   bind) — cùng luồng trang Animation dùng. Chỉ chạy khi object là THREE
   thật; stub Node thì bỏ qua (giữ spec thuần dữ liệu). Trạng thái giờ
   ghi rõ "đã bind N mesh / M xương".
   - Kiểm lại: nv2 mesh-only → xuất GLB 3.143.200 B, **1 skin / 35 khớp**
     (Hips…Jaw), mesh có JOINTS_0 + WEIGHTS_0; 37.613 đỉnh: tổng weight
     lệch tối đa 0,0000, 0 đỉnh 0 weight, 0 chỉ số khớp ngoài khoảng;
     skeleton root = Hips, 0 xương mồ côi. File đã rig
     (nhanvat2_Rigged.glb) → xuất 2.995.172 B, giữ nguyên 21 khớp + skin.

## Phụ lục A — Kiểm kê scripts/ (2026-12-01 ~10:30)

**ĐÃ XONG: 13/13 file** — đầy đủ, `py_compile` OK 13/13, có docstring +
cách chạy rõ. Không có file rỗng/stub.

| File | Dòng | Byte | py_compile |
|---|---|---|---|
| autorig_batch_blender51.py | 257 | 10.809 | OK |
| autorig_calibrate_blender51.py | 295 | 12.787 | OK |
| autorig_genai_blender51.py | 1.609 | 78.998 | OK |
| autorig_generate_rig_blender51.py | 2.326 | 104.329 | OK |
| bvh_to_fbx_blender51.py | 874 | 40.359 | OK |
| check_arm_rig_blender51.py | 270 | 10.976 | OK |
| export_blend_to_fbx.py | 69 | 2.167 | OK |
| export_blend_to_glb.py | 63 | 1.913 | OK |
| export_optimized_fbx_blender51.py | 359 | 14.120 | OK |
| export_optimized_glb_blender51.py | 883 | 36.236 | OK |
| fix_arm_rig_blender51.py | 321 | 12.398 | OK |
| model_optimizer_blender51.py | 630 | 26.652 | OK |
| rebuild_rig_blender51.py | 218 | 8.164 | OK |
| **Tổng** | **8.174** | **359.908** | **13 OK / 0 FAIL** |

**LOẠI: 0 script.** Không có stub/dở dang/rỗng trong `scripts/` lúc kiểm kê.
(Các `pass` trong code là nhánh `except` xử lý lỗi, không phải thân hàm rỗng.)

**Chưa có (đang làm, cập nhật sau):** 2 script mới của builder 2 (đường dự
phòng + script mới) — chưa xuất hiện trong `scripts/` lúc kiểm kê.

## Phụ lục B — File liên quan

- Dữ liệu + render danh mục: `js/blender-library-catalog.js`
  (`renderBlenderLibraryCatalog(el)`, `filterBlenderLibraryScripts(group, query)`)
- Test: `test/test-blender-library-catalog.js` → **166 PASS / 0 FAIL**
  (2026-12-01) + `test/test-blender-library-catalog.json`
- Snippet gắn vào `<section id="bl-script-library">` trên
  `tools/blender-library.html` (builder 1 sở hữu trang đó):
  `~/workspace/blender-library-test/catalog/panel-snippet.html`
- i18n: khối `BLENDER-LIBRARY` trong `js/i18n.js` (VI + EN)
- Bằng chứng kiểm kê: `~/workspace/blender-library-test/catalog/`

## Tích hợp (builder 4 — 2026-12-01)

Trang `tools/blender-library.html` đã ghép đủ 3 phần thành 1 trang hoàn chỉnh:
(1) panel wasm của builder 1, (2) đường dự phòng của builder 2
(`mountBlenderLibraryFallback(document.getElementById('bl-fallback-panel'))`),
(3) thư viện script của builder 3
(`renderBlenderLibraryCatalog(document.getElementById('bl-lib-catalog'), { lang })`).
Giữ nguyên khung section + h2 + ghi chú của builder 1; chỉ thay 2 placeholder
(`#bl-fallback-mount`, `#bl-script-library-list`) bằng nội dung thật của 2 snippet.
Thêm importmap `three@0.160.0` (y hệt `tools/animation.html`) — không có nó thì
đường dự phòng không nhập/xuất được file vì `js/import.js` dùng bare specifier
`three`. Đổi VI/EN vẽ lại danh mục theo lang mới; mount dự phòng ghi đè chữ 2 nút
bằng tiếng Việt cứng nên trang gọi lại `applyI18n(lang)` ngay sau mount.
`index.html` có 1 card "Thư viện Blender" trỏ tới trang này.
Bằng chứng kiểm trình duyệt + tổng test: `~/workspace/blender-library-test/integration/`.
