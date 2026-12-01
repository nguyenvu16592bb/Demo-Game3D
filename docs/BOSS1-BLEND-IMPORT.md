# BOSS1-BLEND-IMPORT — Nhập file .blend vào tools/animation.html (lỗi 5)

Vòng sửa boss1-Walk, builder 5. Không đẩy GitHub.

## Vấn đề

Trang `tools/animation.html` không có chỗ nào nhập `.blend`; cả 4 nút nhập
đều chặn file `.blend` bằng toast `Only .glb / .fbx are accepted`
(`js/import.js:17`, qua `loadCharacterFile`). File
`nhanvat2_rig_armfix_16_4byh.blend` (8.563.479 B, Blender 5.1, 21 xương,
0 clip) không vào được trang.

## Quyết định

Thêm nhập `.blend` bằng cách tái dùng `js/blend-import.js`, với giới hạn
nói rõ trong UI: parser chỉ đọc header + block + tên, KHÔNG đọc được
hình học / skin / animation thật. Panel hiện thông tin đo được + hướng
dẫn xuất GLB/FBX từ Blender + nút tải 2 script xuất đã có sẵn trong repo.

## Phát hiện khi kiểm parser với file .blend THẬT (quan trọng)

Parser cũ chỉ kiểm bằng fixture tổng hợp và CHỈ biết format cũ
(Blender ≤ 4.5, header 12 byte). File thật là **Blender 5.1, format
version 1** (`BLENDER17-01v0501`) nên parser cũ báo sai
`BAD_POINTER_SIZE` — chưa từng đọc được file thật nào. Đã sửa parser
(chi tiết ở `js/blend-import.js`, xem comment đầu file):

| Hạng mục | Format 0 (≤ 4.5) | Format 1 (5.0+, file thật) |
|---|---|---|
| Header | 12 byte: `BLENDER` + `-`/`_` + `v`/`V` + version 3 chữ số | 17 byte: `BLENDER` + `17` + `-` + `01` + `v` + version 4 chữ số (`0501` = 5.1) |
| Con trỏ / endian | 4 hoặc 8 byte, LE hoặc BE | Luôn 8 byte, luôn little-endian |
| Block header | 20/24 byte: code, size u32, address, sdnaIndex u32, count u32 | 32 byte LargeBHead8: code, sdnaIndex i32, old-address u64, length i64, count i32, 4 byte đệm |
| Mã block | Đệm khoảng trắng (`OB  `) | Đệm NUL (`OB\0\0`) — `.trim()` của JS không cắt NUL |
| Tên ID | Sau 4 con trỏ, `name[66]` | Sau **5** con trỏ (thêm `*asset_data`), `name[258]` |
| SDNA | Mỗi chuỗi NAME/TYPE đệm 4 byte | Chuỗi xếp liền nhau, không đệm từng chuỗi; chỉ căn lề 4 byte ở cuối mỗi section; sau u16 struct-count có 2 byte đệm trước các struct |
| Nén | gzip (`1F 8B`) | **zstd (`28 B5 2F FD`) là mặc định khi bật Compress** — trình duyệt không giải nén được zstd |

## Parser đọc được gì từ file thật

`nhanvat2_rig_armfix_16_4byh.blend` (8.563.479 B, không nén):

- Header: Blender **5.1** (`0501`), format 1, header 17 byte, con trỏ 8 byte, little-endian.
- **38.848 block**: DATA 38.812, WS 11, SN 11, IM 3, OB 2, REND 1, GLOB 1,
  WM 1, SC 1, ME 1, AR 1, MA 1, DNA1 1, ENDB 1. Block walk kết thúc đúng
  ở cuối file (offset 8.563.479), 0 cảnh báo.
- Tên: Object `OBArmature`, `OBtripo_node_52747180-d43e-416f-9652-52727ac2c87f`;
  Mesh `MEtripo_mesh_52747180-d43e-416f-9652-52727ac2c87f`;
  Armature `ARArmature`; **Action 0 (0 clip)**; SDNA tìm thấy, **981 struct**,
  5.225 tên, 1.131 kiểu.
- Đọc được: header, block-list, id-names. Không đọc được (luôn liệt kê):
  mesh-vertices, skin-weights, animation-curves, modifiers,
  materials-textures, shape-keys. **Số xương cũng không đọc được** (xương
  nằm trong DATA block của armature, không phải ID block) — panel nói rõ
  điều này thay vì đoán số.

Sửa thêm trong parser: `isZstdBlend()` + mã lỗi `ZSTD_COMPRESSED` trong
`analyzeBlend()` (file nén zstd không bị báo nhầm là "không phải .blend").

## Thay đổi UI

### `tools/animation.html` (dòng ~9–55, ~66, ~72)

- Nút mới `#btn-import-blend` (“Nhập .blend (xem thông tin)”, `data-i18n="blend.importBtn"`)
  trong header + input ẩn riêng `#blend-file-input` (`accept=".blend"`).
- 4 input hiện tại đều thêm `.blend` vào `accept`: `#file-input`
  (`.glb,.gltf,.fbx,.blend`), `#mocap-file-input` (`.fbx,.glb,.bvh,.blend`),
  `#retarget-glb-input` (`.glb,.gltf,.blend`), và input target tạo động
  trong `js/app.js` (`.glb,.gltf,.fbx,.blend`).
- Section mới `#blend-info-panel` (ẩn mặc định) ngay sau `</header>`,
  CSS chỉ scope `#blend-info-panel` (không đổi layout khác; header đã
  `flex-wrap: wrap` nên nút mới xuống dòng, không tràn ở 390px; panel
  dùng `overflow-wrap: anywhere` + nút hành động `flex-wrap: wrap`).

### `js/app.js` (chỉ vùng import)

- Import `analyzeBlend, BLEND_LIMITS` từ `./blend-import.js` (dòng ~43).
- Mới: `isBlendFile()`, `onBlendFile()`, `renderBlendPanel()` (dòng 2101–2218,
  ngay trước `onImportFile` ở dòng 2220).
- `.blend` được chặn trước `loadCharacterFile` ở cả 4 điểm: `onImportFile`,
  `onImportTargetFile`, vòng lặp `onMocapImport`, handler
  `#retarget-glb-input`. Chuỗi toast cũ không còn xuất hiện trong `app.js`
  (vẫn còn trong `js/import.js` làm lưới an toàn cho đuôi file lạ khác).
- `init()`: nối `#btn-import-blend` → `#blend-file-input`.

### Panel hiện gì (`renderBlendPanel`, dựng bằng `textContent`, không `innerHTML`)

1. Tên file, dung lượng (B + MB), Blender version, định dạng file
   (v1/v0), nén (không/gzip).
2. Tổng block + đếm OB/ME/AR/AC/DATA/DNA1/ENDB (+ block khác).
3. Tên object / mesh / armature / action; số struct SDNA.
4. Danh sách đọc được / không đọc được; cảnh báo (nếu có).
5. Câu giới hạn: “Trình duyệt không đọc được hình học/skin/animation của
   .blend — để dùng file này, xuất GLB/FBX từ Blender rồi nhập lại.”
   + ghi rõ số xương không đọc được.
6. 4 bước xuất từ Blender + 2 link tải script trong repo:
   `../scripts/export_blend_to_glb.py`, `../scripts/export_blend_to_fbx.py`
   (đã kiểm: cả 2 file tồn tại, `python3 -m py_compile` OK, hướng dẫn
   chạy trong Blender UI hoặc `blender --background`).
7. Nút Đóng. Report đầy đủ nằm ở `window.__demo3dBlendReport` (hook cho
   browser test). Nhập `.blend` không đổi bất kỳ state nhân vật/rig/clip nào.

### `js/i18n.js` (chỉ THÊM key, không đổi key cũ)

Khối `BOSS1-BLEND-FIX` ở cuối dict `vi` (dòng ~1685) và cuối dict `en`
(dòng ~3376): 28 key `blend.*` (vi + en), gồm cả `blend.zstd` và
`blend.toastOk`.

## Test

- Mới `test/test-blend-import-animation.js` → **`74 PASS / 0 FAIL`**
  (ghi `test/test-blend-import-animation.json`): parse file `.blend` thật
  với đúng số đo trên; hồi quy format-0 tổng hợp; zstd → `ZSTD_COMPRESSED`;
  kiểm tĩnh 4 điểm routing `.blend` đứng trước `loadCharacterFile`;
  4 input `accept` có `.blend`; panel + link script + đủ key i18n vi/en.
- Cũ `test/test-blend-import.js`: **57 PASS / 0 FAIL** (trước: 57/0 — không đổi).
- `test/test-animation-errors.js`: **31 PASS / 0 FAIL** (trước: 31/0 — không đổi).
- Cú pháp: `node --check` OK cho `js/blend-import.js`, `js/app.js`, `js/i18n.js`.

## Giới hạn còn lại (nói thẳng)

- Trình duyệt vẫn KHÔNG mở được hình học/rig/animation của `.blend` —
  file chỉ xem được thông tin; muốn dùng phải xuất GLB/FBX từ Blender.
- File `.blend` nén zstd (mặc định của Blender 5.0+ khi bật Compress)
  không đọc được gì cả — panel báo rõ và hướng dẫn lưu lại khi tắt nén
  hoặc xuất GLB/FBX.
- Số xương không đọc được từ `.blend` (cần giải mã SDNA đầy đủ theo
  đúng phiên bản Blender — ngoài phạm vi).
- **Chưa kiểm trình duyệt thật**: subagent không dùng được live browser.
  Cần parent chạy browser task: mở trang animation.html, bấm
  “Nhập .blend (xem thông tin)”, chọn file thật, tự xem panel + bấm thử
  2 link tải script. Bằng chứng Node + JSON ở
  `~/workspace/fix-boss1-walk-test/blend/`.

## File chạm tới (không đẩy GitHub)

- `js/blend-import.js` — parser format 1 + zstd (~150 dòng đổi/thêm).
- `tools/animation.html` — nút + panel + accept (dòng ~9–55, ~66, ~72).
- `js/app.js` — import + `isBlendFile`/`onBlendFile`/`renderBlendPanel` +
  4 điểm routing + wiring `init()` (dòng 43, 1039, 2101–2218, 2222, 2272, 5416, 5491).
- `js/i18n.js` — chỉ thêm 28 key `blend.*` × 2 ngôn ngữ.
- Mới: `test/test-blend-import-animation.js`, `test/test-blend-import-animation.json`,
  `docs/BOSS1-BLEND-IMPORT.md`.
- Không chạm: `js/mapping.js`, `js/mocap-import.js`, `js/playback.js`,
  `js/viewer.js`, `js/auto-rig.js`, `js/packs.js`, `js/retarget.js`,
  `js/testrig-measure.js`, mọi file mocap-skinbind / fbx-mocap,
  `docs/BOSS1-WALK-FIX.md`.
