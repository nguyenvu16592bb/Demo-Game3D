# Demo-Game3D — Vòng 4 / H4: bảng điểm hạng mục Analyzer

Ngày: 2026-11-29. Trạng thái: xây xong local, **CHƯA ĐẨY** (chờ user duyệt).
Repo: làm trên working tree, KHÔNG commit, KHÔNG đẩy GitHub.
Kiểm chứng: `node --check` sạch toàn bộ file JS; `test/test-analyzer4.js`
**53 PASS / 0 FAIL ×2**, `test/test-analyzer.js` **73 PASS / 0 FAIL ×2**,
`test/test-round2.js` **43 PASS / 0 FAIL ×2**, `test/test-round3.js`
**104 PASS / 1 FAIL ×2** — 1 FAIL duy nhất là assert testrig file3 cũ
(trông đợi 85, `test-nv2.json` hiện ghi 83) do một worker khác refactor
`test-nv2.js` trong lúc vòng 4 đang chạy (xem §5); không liên quan H4.

Số liệu thật đối chiếu: Analyzer Web trên `nhanvat2_Rigged.glb` ngày
2026-11-29 ~06:55: Geometry 90, Materials 100, Textures 100, Performance
100, Normals 100, **UV 75**, Transforms 100, Hierarchy 100, Animation 100;
**38 kiểm tra đạt, 0 lỗi, 2 cảnh báo**; bộ nhớ giải mã 2.15 MB; ~1 draw
call; bộ nhớ texture ước tính 16 MB; bbox 0.7495 × 1.000 × 0.4582 m.
File test: `~/workspace/nhanvat23/` (chỉ đọc, không copy vào repo).

## 1. Việc làm

- `js/analyzer.js`:
  - `measureTopology` thêm đo **UV overflow**: số đỉnh có u/v ngoài [0,1]
    (`uvOverflowVerts`, `uvVertsChecked`, `uvOverflowFrac`). Trên cả 3 file
    nv2 đều = 0 (đo thật).
  - `normalizeMetrics` thêm trường `normals {missing, invalid, checked}`
    từ `input.normals` (thiếu = đỉnh trong mesh không có attribute normal;
    không hợp lệ = NaN hoặc độ dài ≈ 0). Không có dữ liệu truyền vào nghĩa
    là "chưa đo", KHÔNG mặc định là tốt.
  - Mới: `scoreCategories(m, profileId)` — 9 hạng mục
    `{id, label, score 0–100, detail, measuredFrom}`; `estimateDecodedBytes(m)`;
    `countChecks(readinessEntry, categories, issues)`.
  - `analyzeModel` trả thêm `categories` + `counts` (của profile đã chọn)
    và `categoriesByProfile` + `countsByProfile` (cả 3 profile, để đổi
    profile trên UI không cần tính lại). `scoreReadiness` / `collectIssues`
    KHÔNG đổi — điểm readiness cũ giữ nguyên (Web 95 / Game 95 / DCC 93
    trên file rigged).
- `js/analyzer-app.js`: mới `checkNormals(obj)` (đếm từ
  `geometry.attributes.normal`, cùng pattern với `checkWeightAttrs`);
  `onFile` truyền `normals` vào `analyzeModel`; `renderReadiness` render
  panel **"ĐIỂM THEO HẠNG MỤC"** (mỗi hạng mục 1 dòng: tên + điểm/100 +
  chi tiết đo được) + dòng tổng kiểm tra + ghi chú công thức là tự định
  nghĩa; `renderSummary` thêm 2 dòng UV overflow + Normals.
- `test/test-analyzer4.js` (mới, 53 assert) + `test/test-analyzer4.json`:
  parse 3 file nv2 bằng code GLB (pattern trong `test-analyzer.js`, thêm
  đọc NORMAL accessor); assert band UV/Geometry, mọi hạng mục 0–100,
  counts khớp số check/issues thật, và độ nhạy (đổi 1 đầu vào → điểm đổi
  đúng hướng — chống hardcode).
- `test/test-analyzer.js`: `measureGLB` đọc thêm NORMAL + truyền `normals`
  vào input; thêm 2 assert (UV overflow 0, normals 0 thiếu / 0 không hợp
  lệ trên file rigged). Không assert cũ nào bị sửa hay bỏ.

## 2. Công thức từng hạng mục (tự định nghĩa của clone)

3DLabTools không công bố công thức hạng mục — chỉ công bố ĐIỂM. Mọi công
thức dưới đây là của clone, đo được từ file; `measuredFrom` trong từng
hạng mục ghi rõ điểm lấy từ đâu. Profile chỉ ảnh hưởng các hạng mục dùng
ngân sách (Materials / Textures / Performance).

| Hạng mục | Công thức (xuất phát 100 trừ khi ghi khác) |
|---|---|
| Geometry | Topology đo thật: components ≤200: 0 · 201–2000: −6 · >2000: −15; tiny faces: −min(6, round(tinyFrac×100×1.5)), tinyFrac = tinyFaces/tris; open edges: −min(4, round(openRatio×10)), openRatio = openEdges/(3×tris) — trừ theo TỈ LỆ cạnh hở, không theo số thô (23.072 cạnh hở đo trên chỉ số thô phần lớn là đỉnh trùng ở đường nối); non-manifold: 0 → 0, 1–100 → −10, >100 → −20; degenerate + zero-area: −min(10, round(n×0.5)). Không có index buffer: điểm thô từ tris/verts so ngân sách profile + ghi rõ "CHƯA đo topology". |
| Materials | ≤ ngân sách profile → 100; vượt → round(100×ngân sách/số material); 0 material → 0. |
| Textures | min(dimScore, bytesScore, countScore): dimScore từ maxDim so ngân sách texMaxDim (không đọc được kích thước → 50); bytesScore từ tổng bytes so ngân sách texTotalBytes (không biết bytes → 100, không phạt cái chưa đo); countScore: ≤8 texture → 100, vượt → round(100×8/số texture). 0 texture → 0. |
| Performance | min(drawScore, memScore): drawScore từ meshes (≈ draw call, 1 mesh = 1 draw call) so ngân sách meshes; memScore từ bộ nhớ giải mã ƯỚC TÍNH (xem dưới) so ngân sách fileBytes. |
| Normals | badFrac = (missing + invalid)/(checked + missing); điểm = 100 − min(100, round(badFrac×200)). Không có dữ liệu normal → 50 trung tính + ghi rõ "chưa đo". |
| UV | collapsed UV faces > 0 → −min(70, round(18 + 0.6×collapsedUvFaces)); coverage: −round((1−uvCoverage)×30); overflow: −min(20, round(overflowFrac×200)). Không có topology/UV → 50 trung tính + ghi rõ "chưa đo". |
| Transforms | bbox không hợp lệ → 0; \|feetMinY\| ≤ 0.01 m → 0; 0.01–0.1 m → −25; > 0.1 m → −50. |
| Hierarchy | 40 điểm có ≥1 mesh + 30 điểm có ≥1 xương + 30 điểm có ≥15 xương. Mesh-only → 40, rig đầy đủ → 100. |
| Animation | ≥1 clip → 100; 0 clip nhưng rig đầy đủ (≥15 xương + skinned mesh) → 100 (rig sẵn sàng nhận clip — khớp thật: file rigged 0 clip vẫn Animation 100); 1–14 xương → 50; không rig, không clip → 0. |

**Bộ nhớ giải mã ước tính** (`estimateDecodedBytes`, công thức ước tính của
clone, KHÔNG phải số đo chính xác của trình giải mã): mỗi đỉnh 12 B
position (3×float32) + 12 B normal (3×float32) + 8 B UV (2×float32) +
24 B skin nếu skinned (4 joints × 2 B uint16 + 4 weights × 4 B float32);
cộng chỉ số tris×3 × (2 B nếu verts ≤ 65.535, 4 B nếu hơn). Kiểm chứng:
file rigged ước tính **2.30 MB** vs thật 2.15 MB (+7%); file gốc 1.43 MB.

**Số đếm kiểm tra** (`countChecks`, của profile đã chọn): readiness checks
của profile đó (pass → đạt, warn → cảnh báo, fail → lỗi) + sub-check từng
hạng mục (điểm ≥90 → đạt; 70–89 → cảnh báo; <70 → lỗi) + issues
(Critical/High → lỗi; Medium/Low → cảnh báo). **Đây KHÔNG phải số đếm của
tool thật** — thật báo 38 đạt / 0 lỗi / 2 cảnh báo trên file rigged; clone
đếm theo định nghĩa khác nên số khác (rigged Web: 16 đạt · 0 lỗi ·
5 cảnh báo). UI + docs ghi rõ điều này, không trình bày số clone như số thật.

## 3. Bảng số nv2 sau sửa vs số thật (profile Web)

| Hạng mục | File gốc (clone) | Rigged — clone | Rigged — thật | NeckFix (clone) |
|---|---|---|---|---|
| Geometry | 90 | **90** | 90 ✓ | 90 |
| Materials | 100 | 100 | 100 ✓ | 100 |
| Textures | 100 | 100 | 100 ✓ | 100 |
| Performance | 100 | 100 | 100 ✓ | 100 |
| Normals | 100 | 100 | 100 ✓ | 100 |
| UV | 74 | **74** | 75 (−1) | **30** |
| Transforms | 100 | 100 | 100 ✓ | 100 |
| Hierarchy | 40 | 100 | 100 ✓ | 40 |
| Animation | 0 | 100 | 100 ✓ | 0 |
| **Counts (đạt · lỗi · cảnh báo)** | 13 · 4 · 6 | **16 · 0 · 5** | 38 · 0 · 2 (định nghĩa khác) | 13 · 5 · 4 |

Chi tiết đo được sau hạng mục rigged: Geometry "1.231 components ·
552 tiny faces · 23.072 open edges · 0 non-manifold · 0 degenerate";
UV "13 collapsed UV faces / 50.000 mặt có UV · coverage 100,0% · overflow
0 đỉnh (0,00%)"; Normals "0 thiếu · 0 không hợp lệ / 37.637 đỉnh";
Performance "1 mesh (≈ 1 draw call) · bộ nhớ giải mã ước tính 2,30 MB".

## 4. Quá trình hiệu chuẩn

1. Đo trước: normals 0 thiếu / 0 không hợp lệ và UV overflow 0 trên cả 3
   file (script thăm dò `/tmp/calib-probe.mjs`, không đưa vào repo) →
   Normals và overflow không đóng góp gì trên nv2; UV và Geometry phải
   hiệu chuẩn bằng collapsed/components/tiny/open.
2. UV thử đầu: chỉ trừ theo TỈ LỆ collapsed (13/50.000 = 0,026% → ~99) —
   không vào band. Tool thật cho 75 với chỉ 13 mặt suy biến nên thang
   phải theo SỐ ĐẾM: `18 + 0.6×count` (chặn 70) → 13 mặt ra **74**
   (band 70–80, lệch −1 so với thật). Kiểm chứng tính nhạy: NeckFix
   2.029 mặt suy biến → UV **30**, không bị chặn cùng mức với rigged.
3. Geometry thử đầu: components tier 201–2000 trừ 8 → 88 (trong band
   85–95 nhưng lệch −2); chỉnh tier về −6 → **90 khớp thật**. Thành phần:
   components −6, tiny −2 (1,104% × 1.5), open −2 (15,4% cạnh hở × 10),
   non-manifold 0, degenerate 0.
4. 7 hạng mục còn lại ra 100 tự nhiên từ số đo (1 material, 3 texture
   1024px / 932.531 B, 1 mesh, normals sạch, chân chạm đất, 21 xương +
   skinned mesh) — khớp thật, không chỉnh tay.

## 5. Giới hạn còn lại

- **DCC Geometry lệch:** thật cho DCC Geometry **100** trên cùng file
  rigged này, clone cho 90 ở mọi profile (Geometry không phụ thuộc
  profile). Chưa ép — cần quan sát thêm DCC tính Geometry khác Web thế
  nào, hoặc chấp nhận lệch này như L7.
- **UV lệch −1** (74 vs thật 75): trong band 70–80; công thức thật không
  công bố nên không ép khớp từng điểm.
- **Counts khác thật** (16 vs 38): định nghĩa đếm khác nhau, đã ghi rõ
  trong code + UI + docs; không phải lỗi.
- **Bộ nhớ giải mã là ước tính** (+7% so với thật 2.15 MB), không phải số
  đo của trình giải mã; bộ nhớ texture ước tính 16 MB của thật chưa có
  hạng mục riêng (Textures chỉ chấm theo dim/bytes/budget).
- **Thiếu index buffer / normal** (đầu vào chỉ có số đếm): Geometry chấm
  thô từ tris/verts, UV/Normals về 50 trung tính + ghi rõ chưa đo. Trên
  trình duyệt luôn có đủ dữ liệu nên trường hợp này chỉ gặp ở test
  counts-only.
- **test-round3.js 1 FAIL (ngoài phạm vi H4, không sửa):** assert
  `testrig file3 … 85/100` đọc `test/test-nv2.json`, nhưng file này được
  một worker khác refactor + chạy lại lúc 00:57:57Z trong khi vòng 4 đang
  chạy (nay import `./glb-read.js` + `../js/testrig-measure.js`, trước đó
  đọc GLB inline) và ghi score **83** — `test-nv2.js` không import
  `analyzer.js` nên H4 không thể gây ra. Cần người quyết: cập nhật assert
  85→83 hay giữ 85 và xem 83 là lệch do refactor (MEMORY.md vẫn ghi 85).

## 6. Kiểm chứng

| Harness | Lần 1 | Lần 2 |
|---|---|---|
| `node --check` (toàn bộ `js/*.js` + `test/*.js`) | sạch | sạch |
| `test/test-analyzer4.js` (mới) | **53 PASS / 0 FAIL** | **53 PASS / 0 FAIL** |
| `test/test-analyzer.js` | **73 PASS / 0 FAIL** | **73 PASS / 0 FAIL** |
| `test/test-round2.js` | **43 PASS / 0 FAIL** | **43 PASS / 0 FAIL** |
| `test/test-round3.js` | **104 PASS / 1 FAIL** (testrig 85→83, xem §5) | **104 PASS / 1 FAIL** |

Text-only, 0 binary, KHÔNG commit, KHÔNG đẩy GitHub.
