# TOOLS-ROUND4-M5 — Dịch EN thật cho toàn bộ clone (2026-11-29)

Vòng 4 — M5: site thật song ngữ VI/EN đầy đủ; clone trước M5 chỉ có
`js/i18n.js` ~35 key (chủ yếu Animation) và nút ngôn ngữ ở 6/7 trang chỉ
hiện toast "bản EN đang làm dở". Vòng này dịch thật toàn bộ UI sang EN.

## Độ phủ EN

- **Dictionary `js/i18n.js`: 689 key, đủ cả VI lẫn EN, 0 thiếu, 0 rỗng**
  (kiểm chứng bằng `node -e` import + `test/test-i18n.js`).
- **8 trang đã dịch xong** (7 tool + trang chủ): `index.html`,
  `tools/animation.html`, `tools/3d-viewer.html`, `tools/analyzer.html`,
  `tools/mesh-cleaner.html`, `tools/retopology.html`, `tools/lod.html`,
  `tools/texture.html`.
- **496 key HTML duy nhất** (theo từng file) gắn qua `data-i18n` /
  `data-i18n-ph` / `data-i18n-title`; số attribute trên file (đếm theo dòng):
  animation 73, 3d-viewer 112, analyzer 41, mesh-cleaner 75, retopology 55,
  lod 49, texture 60, index 48.
- Ngôn ngữ mặc định vẫn VI; lựa chọn lưu ở `localStorage` key
  `demo3d-lang`, áp dụng lại khi mở trang.

## Cách triển khai

- **`js/i18n.js` (viết lại, mở rộng):** dictionary phẳng, key có tiền tố
  theo trang (`common.*`, `anim.*`, `vx.*`, `anlz.*`, `clean.*`,
  `retopo.*`, `lod.*`, `tex.*`, `home.*`). Export `I18N`, `t(lang, key,
  vars)` (nội suy `{name}`, fallback VI khi thiếu EN hoặc sai lang),
  `applyI18n(lang, root=document)` (dịch `[data-i18n]` → textContent,
  `[data-i18n-ph]` → placeholder, `[data-i18n-title]` → title; đặt
  `<html lang>`; no-op khi không có DOM để test Node import được),
  `getLang()` / `setLang()` (chỉ cho trang không có state riêng).
  `applyI18n` nhận `lang` làm tham số, không giữ state toàn cục mâu thuẫn
  với `state.lang` của `app.js`.
- **Trang có state riêng (`js/app.js`):** tiếp tục dùng `state.lang`,
  truyền vào `applyI18n(state.lang)` + `t()`. Các trang còn lại dùng
  module-level `let lang = getLang()` + `setLang()` khi bấm nút.
- **Nhãn tĩnh:** gắn `data-i18n` / `data-i18n-ph` / `data-i18n-title`
  trong 8 file HTML; text gốc tiếng Việt giữ nguyên verbatim để các test
  cũ đọc file text không gãy (chỉ có 4 check `<li>` ở
  `test-animation-recheck.js` phải nới regex vì tag `<li>` giờ có thuộc
  tính — xem mục "Test cũ đã cập nhật").
- **Chuỗi động:** mọi chuỗi JS render (renderInspector, renderReadiness,
  clip cards, toast, status…) đi qua `t()` trong code app tương ứng.
  Nút ngôn ngữ ở mọi trang gọi `applyI18n` + render lại phần động
  (renderAll / renderResults / renderPlan / refreshDynamicTexts…).
- **Nút đăng nhập:** mọi `onclick="alert('Bản clone demo — không cần đăng
  nhập.')"` inline đã xóa; các nút `id="btn-signin"` được nối trong init
  của từng app thành `alert(t(lang, 'signinDemo'))`.
- **`js/home.js` (mới):** trang chủ dùng `getLang()`/`setLang()` +
  `applyI18n`, nút `#btn-lang` đổi nhãn `VI / EN` ↔ `EN / VI`.
- **Xóa toast giả:** grep `đang làm dở` và
  `Bản clone demo — giao diện tiếng Việt` trong `js/` + `tools/` +
  `index.html` ra **0 kết quả**.

## Dịch số liệu đo (không sửa module thuần)

Các module thuần (`js/analyzer.js`, `js/mesh-geometry.js`,
`js/skinned.js`, `js/rig.js`) trả dữ liệu tiếng Việt và test cũ pin
chúng, nên **không sửa module** — dịch lúc render trong app:

- `js/i18n.js` có bảng dịch: `ANALYZER_VERDICT_EN`,
  `ANALYZER_PROFILE_NOTE_EN`, `ANALYZER_CHECK_LABEL_EN`,
  `ANALYZER_DETAIL_FRAGMENTS` (khớp fragment dài trước) +
  `translateAnalyzerVerdict/ProfileNote/CheckLabel/Detail`,
  `translateAnalyzerIssue(issue, lang)` (dịch theo mã issue, số liệu tách
  từ text VI bằng regex), `CLEAN_PLAN_EN` +
  `translateCleanPlanRow(row, lang)` (dịch theo `id` của
  `buildCleanPlan`).
- Cảnh báo file rigged: giá trị VI trong dictionary **bằng đúng** hằng số
  `js/skinned.js` (`LOD_RIGGED_WARNING`, `TEXTURE_RIGGED_WARNING`,
  `RETOPOLOGY_RIGGED_WARNING`); EN là bản dịch của clone.
  `test-i18n.js` assert đẳng thức này.
- `cleaner-app.js`: `skippedReason` đổi từ text sang mã
  (`'skinned'` / `'multi'`), dịch lúc render để đổi ngôn ngữ không bị
  kẹt text cũ.
- `app.js`: `neck.fix` (text VI trong `js/rig.js`) được map sang key
  `neckFixHint` khi ở chế độ EN; `neck.error` vốn đã là tiếng Anh.
- LOD/Texture/Retopology không còn import hằng warning từ
  `js/skinned.js` nữa mà dùng `t(lang, ...)`; `stripSkinToStatic` giữ
  nguyên (test-round3 vẫn assert).

## Trang Viewer bị thay giữa chừng (08:11 cùng ngày)

Trong lúc làm M5, user chọn **thay trang xem cũ bằng bản exact**:
`tools/3d-viewer.html` nay là nội dung bản exact (trước đó là
`tools/3d-viewer-exact.html`), `tools/3d-viewer-exact.html` và
`js/viewer-app.js` đã xóa. Phần i18n của Viewer đã làm lại hoàn toàn
trên file mới thay vì khôi phục bản cũ:

- 88 key viewer cũ (`viewerCrumb`, `animEmpty`, …) đã xóa khỏi dictionary
  (không file nào còn dùng); thay bằng **~120 key `vx*`** cho bản exact.
- `tools/3d-viewer.html`: 112 attribute `data-i18n` + nút ngôn ngữ mới
  `#vx-btn-lang` trong header (bản exact gốc không có nút ngôn ngữ).
- `js/viewer-exact.js`: import `{ t, applyI18n, getLang, setLang }`,
  `renderLanguage()` render lại model line / stats / size / notes / anim
  strip khi đổi ngôn ngữ; không chứa chữ `localStorage` (test-viewer-exact
  cấm), không static import `three`, giữ nguyên literal
  `'Please log in again'` và hàm thuần `annotationLabel()`.
- `test/test-viewer-exact.js` vẫn **241 PASS / 0 FAIL** sau khi thêm
  `data-i18n` (nhãn đặc trưng giữ nguyên verbatim).

## Chuỗi còn tiếng Việt có chủ đích

| Chuỗi / vị trí | Lý do |
|---|---|
| `annotationLabel()` trong `js/viewer-exact.js` trả `'Chú thích N'` | Test-viewer-exact pin `annotationLabel(1) === 'Chú thích 1'`. UI không gọi hàm này nữa — nhãn chú thích đi qua `t(lang, 'vxNoteLabel')`. Whitelist trong `test-i18n.js`. |
| `sel.verdict === 'Sẵn sàng'` trong `js/analyzer-app.js` (2 chỗ) | So sánh dữ liệu với giá trị VI do `js/analyzer.js` trả (test-analyzer pin), không phải chuỗi hiển thị. Hiển thị đi qua `translateAnalyzerVerdict()`. Whitelist trong `test-i18n.js`. |
| Nhãn kỹ thuật tiếng Anh ở cả 2 ngôn ngữ: `Display: material`, `Triangles`, `Meshes`, `Bounding box`, `LOD1/2/3`, `GLB`/`FBX`, tên xương, tên file, số liệu, header bảng `Tris`/`MIME`/`Mesh` | Thuật ngữ kỹ thuật / tên riêng, giữ nguyên như site thật cũng giữ. |
| `retopoReadyStatus` = `'Ready to optimize.'` ở CẢ VI lẫn EN | Site thật hiển thị đúng status tiếng Anh này ngay cả trên trang `/vi/` — giữ nguyên có chủ đích. |
| Tên preset camera `Front/Back/Left/Right/Top/Bottom/Iso`, tên env preset dịch rồi (`vxEnv*`) nhưng tên preset gốc trong code (`ENV_PRESETS` keys) giữ nguyên | Key code, không phải chuỗi hiển thị. |
| Comment trong code (`// ...`) | Không phải chuỗi người dùng thấy; test (d) strip comment trước khi quét. |

## Đánh đổi nhỏ (mất định dạng, không mất nội dung)

- Các `<li>` trong what-box và dòng kết quả Retopology có `<b>` trong HTML
  gốc: `applyI18n` đặt `textContent` nên mất in đậm khi đổi ngôn ngữ
  (nội dung chữ giống hệt). Tương tự `<b>` quanh số tris / độ lệch trong
  `renderResults` của Retopology (key dictionary không chứa `<b>`).
- Dịch detail analyzer theo fragment: fragment nào chưa có trong bảng sẽ
  rơi về text VI trong chế độ EN (hành vi fallback có chủ đích, đã kiểm
  chứng trên mẫu thật trong `test-i18n.js`).
- `fmt` số liệu: một số trang dùng `toLocaleString('vi-VN')` cố định
  trước đây; nay LOD/Retopology dùng locale theo ngôn ngữ
  (`vi-VN`/`en-US`), các trang khác giữ `en-US` như trước.

## Test cũ đã cập nhật (hành vi mới là đúng)

`test/test-animation-recheck.js` (86 PASS):

- Inspector heading: app.js không còn literal `'TỔNG QUAN / OVERVIEW'`
  mà dùng `t(lang(), 'inspectorOverview')` (VI `'TỔNG QUAN'`, EN
  `'OVERVIEW'`) — check mới assert cả key `t()` lẫn giá trị 2 ngôn ngữ
  trong `i18n.js`.
- 4 check dialog-flow `<li>Import character</li>`…: regex nới thành
  `<li[^>]*>…</li>` vì tag `<li>` giờ mang `data-i18n` (text giữ nguyên).
- H6 "blocks Generate" / "onAcceptRig" / "accepted state" / FAIL toast:
  assert `t(lang(), 'testRigAcceptFirst' | 'rigAcceptedToast' |
  'rigAcceptedNote' | 'retargetFailToast')` trong app.js + text VI/EN
  tương ứng trong `i18n.js`, thay cho literal VI cứng cũ.

`test/test-round3.js` (105 PASS):

- LOD/Texture export button: assert `t(lang, 'exportGlbStatic')` /
  `t(lang, 'texExportStatic')` trong app + giá trị VI/EN trong `i18n.js`
  (thay cho literal `'Xuất GLB tĩnh'` / `'Xuất GLB tĩnh đã tối ưu'`).
- Retopology warning: assert `t(lang, 'retopoRiggedWarning')` +
  `I18N.vi.retopoRiggedWarning === RETOPOLOGY_RIGGED_WARNING`.
- Cleaner gate: assert `t(lang, 'cleanAnalyzeOnly')` /
  `t(lang, 'cleanNoCleanup')` + EN chứa `Analyze only (UNSUPPORTED)` /
  `No cleanup needed`.

## Test mới: `test/test-i18n.js` (48 PASS / 0 FAIL)

- (a) mọi key `data-i18n`/`data-i18n-ph`/`data-i18n-title` trong 8 file
  HTML đều có đủ VI + EN.
- (b) mọi key dictionary đủ 2 ngôn ngữ, không rỗng (689 key).
- (c) không còn `đang làm dở` / `Bản clone demo — giao diện tiếng Việt`
  trong `js/` + `tools/` + `index.html`.
- (d) quét literal tiếng Việt trong 8 file app (tokenizer tự viết: strip
  comment, tách string literal, bỏ `${...}`) — chỉ 3 literal whitelist
  (xem bảng trên), còn lại 0.
- Phụ: `applyI18n` trên DOM giả (textContent/placeholder/title +
  `<html lang>`), `t()` nội suy + fallback VI, đẳng thức warning
  rigged vs `js/skinned.js`, mẫu dịch `translateAnalyzerDetail` /
  `translateAnalyzerIssue` / `translateCleanPlanRow` (EN không còn ký tự
  Việt).

## Kiểm chứng

`node --check` toàn bộ `js/*.js` sạch. Các harness (mỗi cái chạy 2 lần,
  kết quả 2 lần giống nhau):

| Harness | Lần 1 | Lần 2 |
|---|---|---|
| test-i18n.js | 48 PASS / 0 FAIL | 48 PASS / 0 FAIL |
| test-phases.js | 70 PASS / 0 FAIL | 70 PASS / 0 FAIL |
| test-animation-recheck.js | 86 PASS / 0 FAIL | 86 PASS / 0 FAIL |
| test-analyzer.js | 73 PASS / 0 FAIL | 73 PASS / 0 FAIL |
| test-viewer-exact.js | 241 PASS / 0 FAIL | 241 PASS / 0 FAIL |
| test-round3.js | 105 PASS / 0 FAIL | 105 PASS / 0 FAIL |
| test-round2.js | 43 PASS / 0 FAIL | — |
| test-cleaner.js | 117 PASS / 0 FAIL | — |
| test-lod.js | 66 PASS / 0 FAIL | — |
| test-retopology.js | 59 PASS / 0 FAIL | — |
| test-texture.js | 79 PASS / 0 FAIL | — |
| test-skinned.js | 51 PASS / 0 FAIL | — |
| test-nv2.js | 19 PASS / 0 FAIL | — |
| test-testrig.js | 38 PASS / 0 FAIL | — |
| test-analyzer4.js | 53 PASS / 0 FAIL | — |

Lưu ý: `test-nv2.js` cho 19 PASS (bản ghi vòng 3 ghi 16) — test này đọc
file GLB thật, không sửa trong M5; số 19 là kết quả hiện tại, 0 FAIL.
Text-only, 0 binary, KHÔNG commit, KHÔNG push (chờ vòng 4 + vòng 5 xong
rồi đẩy chung một lượt theo quyết định user 2026-11-29 ~08:13).

## File thay đổi (working tree, chưa commit)

- `js/i18n.js` — dictionary 35 → 689 key + `applyI18n`/`getLang`/`setLang`
  + bảng dịch số liệu đo (analyzer/clean-plan).
- `js/home.js` — mới (nút ngôn ngữ trang chủ).
- `js/app.js`, `js/viewer-exact.js`, `js/analyzer-app.js`,
  `js/cleaner-app.js`, `js/lod-app.js`, `js/retopology-app.js`,
  `js/texture-app.js` — dùng `t()`/`applyI18n`, xóa toast giả.
- `index.html`, `tools/animation.html`, `tools/3d-viewer.html`,
  `tools/analyzer.html`, `tools/mesh-cleaner.html`,
  `tools/retopology.html`, `tools/lod.html`, `tools/texture.html` —
  gắn `data-i18n` (+ nút `#vx-btn-lang` mới ở Viewer exact).
- `test/test-i18n.js` — mới; `test/test-animation-recheck.js`,
  `test/test-round3.js` — cập nhật 8 + 4 check (ghi rõ ở trên).
- `docs/TOOLS-ROUND4-M5.md` — mới (file này); `docs/WEAKNESSES.md` —
  M5 đánh dấu đã sửa, tham chiếu `js/viewer-app.js` ở M4/L4 sửa sang
  `js/viewer-exact.js`.

## Giới hạn còn lại

- Chưa test trên trình duyệt thật / điện thoại: nút EN đổi UI là logic
  DOM (đã kiểm chứng bằng DOM giả trong test), chưa mở trang thật để bấm.
- Analyzer detail/category: fragment chưa map sẽ hiện VI trong chế độ EN
  (fallback); bảng fragment hiện phủ các mẫu đã đo trên file nv2.
- `js/viewer-exact.js` giữ `preserveDrawingBuffer` tắt + render-trước-
  toBlob cho screenshot (mục L4 trong WEAKNESSES.md vẫn mở, cần test
  Chrome Android thật).
- Env preset của Viewer exact vẫn chỉ đổi màu nền + exposure (mục M4 vẫn
  mở; UI popover nay đã ghi rõ "đổi màu nền + độ phơi sáng").
