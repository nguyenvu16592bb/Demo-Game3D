# Demo-Game3D — Vòng 4: 4 mục lớn còn hoãn (H2, H4, H5, M5)

Ngày: 2026-11-29. Trạng thái: xây xong local, **CHƯA ĐẨY** — theo quyết
định user 2026-11-29 ~08:13, chờ vòng 5 xong rồi đẩy chung một lượt với
vòng 4 + trang Viewer exact. Repo: làm trên working tree, KHÔNG commit,
KHÔNG đẩy GitHub. Text-only, 0 binary.

Chi tiết từng mục nằm ở các file riêng (đọc cùng file này):
`docs/TOOLS-ROUND4-H2H5.md` (H2+H5), `docs/TOOLS-ROUND4-H4.md` (H4),
`docs/TOOLS-ROUND4-M5.md` (M5). File này là bản tổng hợp + kiểm chứng.

Số liệu thật đối chiếu: Analyzer file rigged Web 95 / Game 94 / DCC 96,
hạng mục Web Geometry 90 / UV 75 / còn lại 100, 38 kiểm tra đạt, 0 lỗi,
2 cảnh báo; Test Rig NeckFix thật FAIL 68/100, kiểm tra tư thế 2/14
passed; site thật song ngữ VI/EN đầy đủ.

## 1. H2 — Test Rig đo thật trên trình duyệt (đã sửa)

`js/app.js onTestRig` trước đây dùng hằng số (`jointsInsideFrac`
0.95/0.4, `symmetryDiff` 0.02, `weightMaxDev` 0, `unweightedFrac` 0).
Nay dùng module đo chung mới **`js/testrig-measure.js`** (pure, không
THREE/DOM): skin weights từ attributes thật (hoặc nearest-bone khi skin
null), joints-inside bằng **ray casting** point-in-mesh (3 tia, đa số
2/3, jitter chống đếm trùng cạnh), symmetry trên cả tên Mixamo lẫn tên
rig tự sinh, stretch LBS thật (edge + neighbor-instability).
`test/test-nv2.js` refactor dùng chung module (helper GLB mới
`test/glb-read.js`); hai đường điểm **khớp chính xác** (không chỉ ±5).
Field nào không đo được trả `null` + liệt kê `unmeasured`, UI ghi
"Chưa đo được" thay vì số giả. `scoreTestRig` vẫn 8 test / 100 điểm.

**Điểm file3 đổi 85 → 83/100** (vẫn PASS): hằng số 0.95 được thay bằng
số đo ray-cast thật 55/64 = 0.859. 9 khớp ngoài mesh là khớp rig sinh ra
đặt theo tỉ lệ chiều cao, không fit mesh. Assert cũ trong
`test/test-round3.js` đã cập nhật 85→83 kèm lý do.

## 2. H4 — Bảng điểm hạng mục Analyzer (đã sửa)

Mới `scoreCategories(m, profileId)` trong `js/analyzer.js`: 9 hạng mục
(Geometry, Materials, Textures, Performance, Normals, UV, Transforms,
Hierarchy, Animation), tất cả đo được, công thức tự định nghĩa (đầy đủ
trong `TOOLS-ROUND4-H4.md`). Thêm đo **UV overflow** (đỉnh có u/v ngoài
[0,1]) và **normals** (thiếu / không hợp lệ) vào `measureTopology` /
`normalizeMetrics`; `analyzer-app.js` render panel "ĐIỂM THEO HẠNG MỤC"
+ dòng tổng kiểm tra. Bộ nhớ giải mã là ước tính (công thức trong doc
H4). Số đếm kiểm tra là định nghĩa của clone (rigged Web 16 đạt · 0 lỗi
· 5 cảnh báo), KHÔNG phải 38 của tool thật — đã ghi rõ trong code + UI
+ docs.

| Hạng mục (Web) | File gốc | Rigged — clone | Rigged — thật | NeckFix |
|---|---|---|---|---|
| Geometry | 90 | **90** | 90 ✓ | 90 |
| Materials / Textures / Performance / Normals / Transforms | 100 | 100 | 100 ✓ | 100 |
| UV | 74 | **74** | 75 (band 70–80, lệch −1) | 30 |
| Hierarchy | 40 | 100 | 100 ✓ | 40 |
| Animation | 0 | 100 | 100 ✓ | 0 |

Lệch còn lại: DCC Geometry thật 100, clone 90 ở mọi profile (Geometry
không phụ thuộc profile) — chưa ép, cần quan sát thêm.

## 3. H5 — 14 pose check cho Test Rig (đã sửa)

`POSES` (14 pose) trong `js/testrig-measure.js`, resolve theo ROLE qua
mapping (fallback theo tên Mixamo ↔ Standard 64): head yaw 90° / pitch
30°, tay nâng 120° / vung trước 90° (trái + phải), chân nâng 90° (trái
+ phải), squat, xoay cột sống 45°, gập cột sống 30°, gập khuỷu 120°
(trái + phải), gập gối trái 90°. Pass khi p95 ≤ 2.0 VÀ max ≤ 20
(ngưỡng tự định nghĩa). Pose check báo riêng **X/14**, KHÔNG cộng vào
điểm 100 (không phá hiệu chuẩn).

| File | Clone pose | Thật pose |
|---|---|---|
| nv2_Rigged.glb | **13/14** (chỉ squat fail, p95 2.30) | — |
| nv2_NeckFix.glb + Standard 64 | **13/14** (chỉ squat fail, p95 2.53) | **2/14** |
| nv2_1.glb (không rig) | 0/14, unmeasured liệt kê đủ, không throw | — |

Lệch pose vẫn còn, đã đo, KHÔNG ép điểm: cùng nguyên nhân như điểm
Test Rig — skin nearest-bone của clone mượt hơn skin tự động của tool
thật (max 9.80× vs 110×), nên clone pass 13/14 trong khi thật chỉ
2/14. Ép về 2/14 tức là phạt một rig mượt hơn.

## 4. M5 — Dịch EN thật (đã sửa)

Dictionary `js/i18n.js`: **35 → 689 key VI/EN** (0 thiếu, 0 rỗng).
**8 trang** (7 tool + trang chủ), **496 key HTML duy nhất** qua
`data-i18n` / `data-i18n-ph` / `data-i18n-title`. `applyI18n(lang)` +
`getLang`/`setLang` mới; nút ngôn ngữ mọi trang đổi thật toàn bộ UI +
render lại; xóa hết toast "bản EN đang làm dở" (grep 0 kết quả).
Chuỗi động đi qua `t()`; số liệu đo (Analyzer/Cleaner) dịch lúc render
bằng bảng dịch trong `i18n.js` (không sửa module thuần). Ngôn ngữ mặc
định vẫn VI, lưu `localStorage demo3d-lang`.

Trang Viewer bị thay bằng bản exact giữa chừng (08:11): phần i18n
Viewer làm lại hoàn toàn trên file mới (~120 key `vx*`, nút mới
`#vx-btn-lang`); 88 key viewer cũ đã xóa khỏi dictionary. Chuỗi còn
tiếng Việt có chủ đích (ghi trong doc M5 + whitelist trong
`test-i18n.js`): `annotationLabel()` trả `'Chú thích N'` (test-viewer-
exact pin), so sánh `verdict === 'Sẵn sàng'` (dữ liệu, không phải chuỗi
hiển thị), thuật ngữ kỹ thuật giữ tiếng Anh cả 2 ngôn ngữ,
`'Ready to optimize.'` cả 2 ngôn ngữ (site thật cũng vậy trên `/vi/`).

## 5. Bảng số đo nv2 sau sửa (tổng hợp)

| Kiểm tra | Thật | Clone (vòng 4) |
|---|---|---|
| Test Rig file2 (rigged) | — (rig accepted, không đo live) | **75/100 PASS**, joints 21/21, symmetry 0.0000, stretch p95 1.80 / max 28.30, pose **13/14** |
| Test Rig file3 (NeckFix + Std 64) | **FAIL 68/100**, pose **2/14** | **83/100 PASS**, joints 55/64, symmetry 0.0000, stretch p95 1.27 / max 9.80, pose **13/14** — LỆCH đã ghi rõ, không ép điểm |
| Test Rig file1 (không rig) | NOT TESTED | 40/100 FAIL / NOT TESTED, 0/14, unmeasured liệt kê đủ |
| Analyzer rigged — hạng mục | Geometry 90, UV 75, còn lại 100; 38 check đạt, 0 lỗi, 2 cảnh báo | Geometry 90, UV 74, còn lại 100; counts clone 16 đạt · 0 lỗi · 5 cảnh báo (định nghĩa đếm khác) |
| Analyzer rigged — readiness | Web 95 / Game 94 / DCC 96 | Web 95 / Game 95 / DCC 93 (không đổi so với vòng 3) |
| EN coverage | Song ngữ đầy đủ | 689 key, 8 trang, 496 key HTML, 0 toast giả |

## 6. File đổi (vòng 4)

Mới: `js/testrig-measure.js`, `test/glb-read.js`, `test/test-testrig.js`,
`test/test-analyzer4.js`, `test/test-i18n.js`, `test/test-round4.js`,
`js/home.js`, `docs/TOOLS-ROUND4.md`, `docs/TOOLS-ROUND4-H2H5.md`,
`docs/TOOLS-ROUND4-H4.md`, `docs/TOOLS-ROUND4-M5.md`.
Sửa: `js/app.js`, `js/state.js`, `js/analyzer.js`, `js/analyzer-app.js`,
`js/i18n.js`, `js/viewer-exact.js`, `js/cleaner-app.js`, `js/lod-app.js`,
`js/retopology-app.js`, `js/texture-app.js`, `js/viewer.js` (1 comment),
`test/test-nv2.js`, `test/test-nv2.json`, `test/test-analyzer.js`,
`test/test-animation-recheck.js`, `test/test-round3.js` (assert 85→83),
8 file HTML (data-i18n), `index.html`, `docs/PHASES.md`,
`docs/WEAKNESSES.md` (H2/H4/H5/M5 đánh dấu đã sửa + tham chiếu
viewer-app.js sửa sang viewer-exact.js).

Không đụng: các file vòng 5 (`test/test-round5a–d.js`, `js/*-app.js`
của 20 tool mới, `docs/TOOLS-ROUND5.md`) — vòng 5 chạy song song, đẩy
chung một lượt theo quyết định 08:13.

## 7. Kiểm chứng (parent chạy lại toàn bộ, ×2)

`node --check` sạch toàn bộ JS. Xem bảng ở mục 8.

## 8. Tổng PASS/FAIL (×2, giống hệt nhau)

| Harness | PASS |
|---|---|
| test-phases.js | 70 |
| test-nv2.js | 19 |
| test-round2.js | 43 |
| test-round3.js | 105 |
| test-analyzer.js | 73 |
| test-analyzer4.js (mới) | 53 |
| test-cleaner.js | 117 |
| test-retopology.js | 59 |
| test-lod.js | 66 |
| test-texture.js | 79 |
| test-animation-recheck.js | 86 |
| test-skinned.js | 51 |
| test-testrig.js (mới) | 38 |
| test-i18n.js (mới) | 48 |
| test-round4.js (mới, aggregator) | 27 |
| test-viewer-exact.js | 241 |
| test-round5a.js (vòng 5, không thuộc vòng 4) | 251 |
| test-round5b.js (vòng 5) | 400 |
| test-round5c.js (vòng 5) | 273 |
| test-round5d.js (vòng 5) | 217 |

## 9. Giới hạn còn lại

- Chưa test trên trình duyệt/điện thoại thật: nút EN đổi UI mới kiểm
  chứng bằng DOM giả; `onTestRig` mới chạy ray-cast + 14 pose khi bấm
  nút (Node mất vài giây/file — test-nv2.js ~12.5 s cho 2 file); cần
  user bấm thử qua GitHub Pages sau khi đẩy chung.
- Ray-cast joints-inside nhạy với khớp nằm sát mặt mesh không kín
  (vd `Calcaneus_L` outside nhưng `Calcaneus_R` inside) — 55/64 là đo
  thật có nhiễu biên.
- Khớp rig sinh ra đặt theo tỉ lệ chiều cao, không fit mesh — 9 khớp
  ngoài mesh ở file3 là hệ quả; fit khớp theo mesh là việc vòng sau.
- Ngưỡng pose (p95 ≤ 2.0, max ≤ 20) và công thức hạng mục là tự định
  nghĩa, chưa đối chiếu ngưỡng/công thức thật (tool thật không công bố).
- DCC Geometry lệch (clone 90 vs thật 100); UV lệch −1 (74 vs 75).
- Analyzer detail fragment chưa map sẽ hiện VI trong chế độ EN
  (fallback có chủ đích); `applyI18n` làm mất in đậm `<b>` ở vài chỗ
  (nội dung chữ giống hệt).
- Lệch Test Rig / pose với thật vẫn còn (83 vs 68, 13/14 vs 2/14) —
  đã đo, không ép điểm (xem §1, §3).
