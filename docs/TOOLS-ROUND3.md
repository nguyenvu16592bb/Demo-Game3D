# Demo-Game3D — Vòng 3: sửa các lệch đã đo với tool thật

Ngày: 2026-11-29. Trạng thái: xây xong local, **CHƯA ĐẨY** (chờ user duyệt).
Repo: 80 file text, 0 binary (từ 73 file vòng 2). Kiểm chứng: `node --check`
sạch toàn bộ file JS; **763 PASS / 0 FAIL, chạy 2 lần giống nhau**
(xem bảng harness cuối file). Harness mới: `test/test-round3.js` (105 assert)
+ `test/test-round3.json`.

Số liệu thật đối chiếu: upload file nv2 thật lên 3dlabtools.com ngày 2026-11-29
~06:55 (Analyzer / Cleaner / LOD / Texture / Animation), đối chiếu lại clip
07:01, kiểm tra lại LOD/Texture 07:02. File test: `~/workspace/nhanvat23/`
(chỉ đọc, không copy vào repo).

## 1. Danh sách clip Motifect — sửa (packs.json)

Danh sách 40 clip vòng 1 là **SAI do lần quan sát đầu (06:22) ghi nhầm**.
Đã đối chiếu lại 07:01 bằng cách mở từng pack + kiểm tra bằng ô tìm kiếm:
Attack Melee 5 clip KHỚP, giữ nguyên. Motifect thay toàn bộ bằng danh sách đúng
(theo đúng thứ tự hiển thị):

bow_greeting 4.97, brush_teeth 9.97, carry_box_two_hands 9.97,
carry_grocery_bags 9.97, check_phone_standing 9.97, climb_stairs_down 6.97,
climb_stairs_up 6.97, comb_hair 9.97, drink_from_cup 5.97, eat_with_fork 9.97,
get_up_from_bed 9.97, get_up_from_floor 6.97, hug_greeting 6.97,
knock_on_door 5.97, lie_down_on_bed 9.97, nod_yes 3.97, open_refrigerator 9.97,
pick_up_object_floor 5.97, pick_up_object_table 4.97, present_to_audience
9.97, pull_open_drawer 4.97, push_open_door 5.97, push_shopping_cart 9.97,
put_down_object_table 4.97, put_on_jacket 9.97, shake_hands 5.97,
shake_head_no 3.97, sit_down_chair 5.97, sit_idle_slouched 9.97,
sit_idle_upright 9.97, stand_up_from_chair 4.97, stretch_morning 9.97,
sweep_floor 9.97, take_photo_with_phone 5.97, tie_shoelaces 9.97,
type_on_keyboard 9.97, wash_hands 9.97, wave_hello 5.97,
write_on_whiteboard 9.97, yawn_and_stretch 5.97 (giây).

Kiểm chứng: tổng vẫn 45 clip; tìm "idle" ra đúng 2 kết quả
(sit_idle_slouched, sit_idle_upright); tìm "walk" ra 0 — KHÔNG có clip
idle_* độc lập hay walk_* nào. Clip mẫu trong test đổi từ `idle_relaxed`
(không tồn tại) sang `wave_hello` (#38, 5.97s). `js/packs.js` thêm 5 kind
procedural mới (daily, carry, locomotion, getup, greeting) để clip mới
không rơi về track idle mặc định; track dance sửa đơn vị
(hips `amp: 20` không đơn vị → `amp: 0.05, unit: 'm'`).

## 2. LOD / Texture / Retopology với file đã rig — TÍNH NĂNG THÊM theo quyết định user 07:05

**Mâu thuẫn đã ghi nhận:** user nói LOD/Texture không chặn file rigged,
nhưng 2 lần kiểm tra trực tiếp (06:55 và 07:02, upload `nhanvat2_Rigged.glb`)
đều thấy site thật TỪ CHỐI. User quyết định cuối (07:05): clone
**KHÔNG chặn file rigged ở bất kỳ tool nào**, mà thêm tính năng xử lý file
rigged kèm cảnh báo. Đây là **tính năng vượt hơn site thật, không giả vờ
giống site ở điểm này**:

- Site thật TỪ CHỐI file rigged ở LOD: "Skinned (rigged) meshes are not
  supported yet, because simplifying them would break the skeleton binding."
  và ở Texture: "Skinned (rigged) meshes are not supported: re-baking them
  would break the skeleton binding."
- Site thật CHẤP NHẬN file rigged ở Retopology, kèm đúng cảnh báo:
  "Phát hiện mô hình có bộ xương hoặc hoạt ảnh. Bản Alpha này chỉ xử lý
  hình học. Trọng số skin, liên kết bộ xương, morph target và khả năng
  tương thích hoạt ảnh không được giữ lại." + trạng thái "Ready to optimize."
- Clone: cả 3 tool đều CHẤP NHẬN file rigged. LOD decimate hình học
  bind-pose như file tĩnh; Texture đo UV + resize/compress/bake như file
  tĩnh; Retopology như cũ. Khi import file có skin/skeleton thì hiện cảnh
  báo rõ: chỉ xử lý hình học/UV, trọng số skin + liên kết bộ xương
  **KHÔNG được giữ lại ở file xuất** — file xuất là GLB tĩnh thật
  (`js/static-export.js`: `stripSkinToStatic` tách skin/skeleton khỏi bản
  copy khi xuất; nút xuất ghi "Xuất GLB tĩnh" / "Xuất GLB tĩnh đã tối ưu",
  tên file thêm `-static`). Cảnh báo LOD/Texture là wording riêng của clone;
  chỉ cảnh báo Retopology là trích đúng chữ từ site thật. Module dùng chung
  `js/skinned.js` làm detector + cảnh báo cho cả 3 tool; không còn bất kỳ
  cơ chế từ chối file rigged nào trong code (test-skinned.js có guard assert
  điều này).

Số đo file rigged sau sửa (giống hệt file tĩnh vì cùng hình học):
LOD 24.969 / 12.454 / 4.974 tris; Texture đủ 3 texture 1024² JPEG,
932.531 B, UV overflow 0, texel 515,4 tex/m; Retopology 50.000 → 1.999 tris
(1.000 quads, mục tiêu là xấp xỉ ±1 tri), lệch TB 0,34 mm.
Chữ "Static GLB only" đã đổi ở lod.html/texture.html thành
"GLB (tĩnh hoặc đã rig — file rigged chỉ xử lý hình học/UV, không giữ
skin/binding)".

## 3. Analyzer — chẩn đoán đo thật + công thức điểm + luật verdict (H1)

### Chẩn đoán đo thật từ mesh (không hardcode số nv2)
- **Connected components**: union-find theo tam giác chung đỉnh (chỉ số thô,
  không hàn). Cảnh báo khi > 200 (khuyến nghị 0–200).
- **Collapsed UV faces**: tam giác UV có |cross| ≤ 1e-8. Cảnh báo khi > 0
  (khuyến nghị 0).
- **Tiny faces**: diện tích 3D < **7% diện tích TRUNG BÌNH** (định nghĩa hiệu
  chuẩn của clone — site không công bố ngưỡng; định nghĩa cũ 10% median cho
  579, định nghĩa mới cho đúng 552, xem mục L5).
- **Open edges**: cạnh thuộc đúng 1 tam giác, đếm trên chỉ số thô. Chỉ hiển
  thị số đo, **không trừ điểm, không thành issue** — vì số này phồng do đỉnh
  trùng ở đường nối (Cleaner hàn 23.072 → 0 theo định nghĩa boundary), và
  site thật vẫn chấm 90+ cho file này.
- Topology chỉ đo khi caller truyền index buffer; thiếu indices → `null`,
  giữ hành vi cũ (không đoán mặt từ đỉnh tuần tự).

### Công thức điểm — TỰ ĐỊNH NGHĨA, không phải công thức chính thức của site
Xuất phát 100 điểm; check fail trừ toàn bộ weight, warn trừ một nửa
(làm tròn); điểm kẹp 0–100.
- Triangles 25 · Vertices 10 · Meshes (draw calls) 10 · Materials 5 ·
  Kích thước file 10 · Kích thước texture 10 (0 nếu không có texture) ·
  Rig 20 nếu profile cần rig (Web: weight 5, warn nếu chưa rig) ·
  Chân chạm đất 5.
- Topology (DCC) 10: thiếu index buffer → warn "không kiểm chứng được"
  (hành vi cũ); có số đo thật → pass nếu 0 open edges + 0 non-manifold +
  skin sạch, warn nếu còn open edges, fail nếu skin lỗi hoặc có non-manifold.
- Mới, chỉ khi có index buffer:
  - Connected components — Web/Game weight 6, DCC weight 2: pass ≤ 200,
    warn 201–2000, fail > 2000.
  - Collapsed UV faces — Web/Game weight 4, DCC weight 2 (chỉ khi có UV):
    pass = 0, warn 1–50, fail > 50.
  - Open edges / tiny faces: không trừ điểm, chỉ hiển thị số đo.
- Ví dụ file rigged: Web = 100 − 3 (components warn 6/2) − 2 (UV warn 4/2)
  = **95**; Game = **95**; DCC = 100 − 5 (topology warn vì còn open edges)
  − 1 − 1 = **93**.

### Luật verdict H1 — theo quan sát thật
Có bất kỳ issue nào (dù Medium) → **"Cần xem lại"**; chỉ **"Sẵn sàng"**
khi 0 issue. Site thật báo "Needs Review" ở Web 95 / Game 94 / DCC 96.
Hai quyết định cần biết:
- Tier "Chưa sẵn sàng" đã bỏ hoàn toàn theo luật 2 nhánh (kể cả file rỗng
  điểm 0 nay cũng là "Cần xem lại").
- Verdict tính theo check của từng profile, không theo danh sách issue toàn
  cục — một file có issue toàn cục Low nhưng mọi check của profile Web đều
  pass thì Web vẫn báo "Sẵn sàng". Với 3 file nv2 thì không xảy ra.

### Số đo sau sửa so với số thật
| File | Components (thật 1.249) | Collapsed UV (thật 13) | Tiny (thật 552) | Open edges (thật 23.072) | Điểm clone | Điểm thật |
|---|---|---|---|---|---|---|
| nv2_1 (gốc) | 1.231 | 13 | 552 | 23.072 | 92 / 75 / 73 | (không đo thật trên file này) |
| nv2_Rigged | 1.231 | 13 | 552 | 23.072 | 95 / 95 / 93 | 95 / 94 / 96 |
| nv2_NeckFix | 1.283 | 2.029 (*) | 616 | 25.184 | 90 / 73 / 72 | (không đo thật) |

(*) Collapsed UV 2.029 ở NeckFix là đo thật — UV hình trụ cổ thêm vào bị
suy biến; không có số thật để đối chiếu. Components clone 1.231 so với thật
1.249 (−1,4%): đếm theo chung đỉnh; đếm theo chung cạnh sẽ ra đúng 1.249.
DCC clone 93 nằm đúng sàn band mục tiêu (93–98), không còn dư địa.

## 4. Mesh Cleaner — tách định nghĩa + analyze-only

- **Boundary edges** = cạnh thuộc đúng 1 tam giác theo topology **đã gộp
  đỉnh trùng vị trí** — dùng cho Mesh Cleaner thay cho "open edges" cũ.
  Analyzer đếm open edges theo chỉ số đỉnh thô nên hai số khác nhau là bình
  thường (nv2: Analyzer 23.072 vs Cleaner boundary 0). Nhãn overlay trong
  HTML đổi thành "Boundary edges (cam)".
- **Duplicate positions = INFO** (do UV/normal seams, hợp lệ) — vẫn đo
  (file gốc 12.647, file rigged 12.671) nhưng **không hàn nữa**,
  không tính vào sửa an toàn. Select "Dung sai hàn đỉnh" đã gỡ khỏi HTML
  (không còn tác dụng).
- **File có skin → analyze-only**: 0 sửa an toàn, nút Áp dụng + xuất vô
  hiệu, hiển thị "Analyze only (UNSUPPORTED) — file có skin: chỉ đo, không
  sửa. No cleanup needed." Khi 0 sửa an toàn thì nút Áp dụng vô hiệu kể cả
  file tĩnh. Giữ nguyên việc đo, chỉ sửa phân loại + gate.
- Số đo sau sửa: cả 3 file nv2 đều 0 sửa an toàn; sau clean giữ nguyên số
  đỉnh (37.613 / 37.637 / 39.753) và số tris (50.000 / 50.000 / 52.016),
  0 mất tam giác. Đúng như tool thật: file rigged analyze-only, file gốc
  "mọi lỗi 0". Ghi chú UI cũ "Mesh Cleaner hàn 23.072 → 0" đã sửa cho khớp
  hành vi mới (Cleaner không hàn).

## 5. Animation Retarget — FAIL / BLOCKED / REVIEW + nút chấp nhận (H6) + gate state.js

- **FAIL khi role BẮT BUỘC chưa giải quyết** (ambiguous hoặc missing) — kể
  cả khi mapping ≥ 80%: file rigged 21 xương + wave_hello → FAIL + đúng
  3 High issues (Spine ambiguous, Chest missing, retarget validation
  failed) + đúng thông báo "1 animation failed validation and cannot be
  applied". FAIL không được áp dụng, không được xuất. "Bắt buộc" = warning
  level High trong mapping.js (Spine2/UpperChest missing là Medium, không
  gây FAIL).
- **BLOCKED (mới, tầng thuần)**: Test Rig < 70 mà chưa bấm "Vẫn chấp nhận
  bộ xương" → `generateRetarget` trả BLOCKED (không phải FAIL — chấp nhận
  rồi generate lại sẽ ra REVIEW). BLOCKED không áp dụng, không xuất. Trước
  vòng 3 bổ sung, hàm thuần trả Ready cho trường hợp này và chỉ tầng UI
  chặn — nay chặn cả hai tầng.
- **REVIEW → Apply → Applied**: skeleton đã chấp nhận + Test Rig < 70 →
  REVIEW (0 Sẵn sàng, 1 Cần xem xét); cần xác nhận đã xem lại biến dạng rồi
  bấm Áp dụng → APPLIED / SẴN SÀNG PHÁT, mở nút Xuất. Mapping 23/23 +
  Test Rig ≥ 70 vẫn ra Ready như cũ. NeckFix Standard 64 + wave_hello đã
  kiểm chứng đúng flow này (test-round3).
- **Nút "Vẫn chấp nhận bộ xương" (H6)**: chỉ hiện khi Test Rig < 70;
  `rigAccepted` chỉ true sau khi bấm nút (có log quyết định); Generate khi
  chưa chấp nhận thì bị chặn kèm thông báo rõ. Bỏ đoạn tự động
  `rigAccepted = true` trong `js/app.js:320-326`. Reset khi chạy Test Rig
  mới và khi import nhân vật mới.
- **Gate state.js (nợ vòng 2, đã sửa)**: `retargetDone` chỉ true sau Apply
  (theo `appliedClipIds.size > 0`), không theo `retargetGenerated` nữa;
  `js/app.js` không còn patch hiển thị; `test/test-phases.js:124-127` cập
  nhật cho khớp.

## 6. Rig sinh ra — sửa lỗi hình học (H3) + Test Rig 92 → 85

- `parentOf`: Head → Neck02 với standard64/advanced133 (hoặc Neck với
  basic35); ToeTip → Toe (sửa thứ tự regex — trước đây biến thành Toe03
  không tồn tại).
- Tách vị trí: Talus/Calcaneus/MidFoot/Ball dọc bàn chân (0.06H → 0.02H);
  Neck01/Neck02 tách cao độ (0.80H / 0.84H); Chest 0.72H / UpperChest
  0.76H; ngón tay tách theo từng đốt; khớp twist tách dọc chi (25%/75%);
  CenterOfMass, IKFoot, mặt, Palm/Wrist/Elbow/Knee, Weapon, IK roots cũng
  có vị trí riêng. Audit: **0 parent treo, 0 khớp trùng tọa độ** (trừ
  Root/Pelvis), **0 segment độ dài 0** (trừ Root→Pelvis) trên cả 3 profile.
- **Test Rig file3 đổi 92 → 85/100 (vẫn PASS)**: số cũ được "tâng" bởi khớp
  chồng điểm — segment độ dài 0 kéo nhiều đỉnh cổ vào khớp Head đang xoay,
  khớp chân/ngón/twist co thành điểm nên hiếm khi thắng nearest-bone.
  Ablation đã đo: revert riêng cổ/ngực → 89; twist+ngón tay chung nhau ~3
  điểm còn lại (89→92). Skeleton (64 khớp) và mapping (23/23) không đổi.
  Số cũ còn sót đã cập nhật ở `js/testrig.js` (header) và `docs/PHASES.md`
  Phase 6. **Lệch với thật vẫn còn: clone 85/100 PASS vs thật FAIL
  68/100** (max stretch 110×, p95 ~1.45) — do skin nearest-bone của clone
  mượt hơn skin tự động của tool thật; đã ghi rõ, không ép điểm.

## 7. Khác (M6 / L1 / L2 / L5)

- **M6**: 3 card Retopology/LOD/Texture trên index.html bỏ "đang xây dựng";
  README liệt kê đủ module js + số assert mới; PHASES bỏ dòng placeholder;
  TOOLS-ROUND2 cập nhật số Analyzer file1 92/75/73, NeckFix 90/73/72
  (ghi rõ số vòng 2 cũ để đối chiếu).
- **L1**: track dance sai đơn vị đã sửa (xem mục 1); các kind chết
  (walk/run/jump/fall/dance) không còn clip nào dùng nhưng vẫn giữ trong
  `KIND_TRACKS` làm dự phòng — không xóa để tránh phá code dùng sau.
- **L2**: camera far mặc định 100 → 1000 (`js/viewer.js`), khớp input Far
  mặc định 1000 ở 3d-viewer.html và spec quan sát (Near 0.01, Far 1000).
- **L5**: định nghĩa tiny face hiện tại — diện tích 3D < 7% diện tích TRUNG
  BÌNH (xem mục 3). Định nghĩa cũ (10% median, cho 579) đã bỏ.

## 8. Bảng số nv2 sau vòng 3 so với số thật

| Kiểm tra | Thật | Clone sau vòng 3 |
|---|---|---|
| Analyzer file1 | (không đo thật) | 50.000 tris, Web 92 / Game 75 / DCC 73, 4 issues |
| Analyzer file2 rigged | 50.000 tris, Web 95 / Game 94 / DCC 96, 2 cảnh báo | 50.000 tris, Web 95 / Game 95 / DCC 93, 2 Medium |
| Analyzer file3 NeckFix | (không đo thật) | 52.016 tris, Web 90 / Game 73 / DCC 72 |
| Cleaner file1 | mọi lỗi 0 | dup 12.647 INFO, boundary 0, 0 sửa an toàn, sau clean 37.613 verts / 50.000 tris |
| Cleaner file2 rigged | analyze-only, "No cleanup needed" | analyze-only, 0 sửa an toàn, sau clean 37.637 verts / 50.000 tris |
| LOD file1 / file2 rigged | 25.000 / 12.500 / 5.000 (file gốc; file rigged bị từ chối) | 24.969 / 12.454 / 4.974 cho CẢ hai file (clone chấp nhận file rigged — tính năng thêm) |
| Texture file2 rigged | (bị từ chối) | 3 ảnh 1024² JPEG, 932.531 B, UV overflow 0, texel 515,4 tex/m |
| Retopo file2 rigged | chấp nhận + cảnh báo thật | chấp nhận + đúng cảnh báo thật + "Ready to optimize.", 50.000 → 1.999 tris |
| Retarget file2 + wave_hello | FAIL, 3 High | FAIL, 3 High |
| Retarget file3 Standard 64 | REVIEW → Áp dụng được → Export mở | REVIEW → Apply → Applied, Export mở |
| Test Rig file3 | FAIL 68/100 | 85/100 PASS — LỆCH đã ghi rõ (xem mục 6) |
| Test Rig file2 rigged | (không đo thật trên file này) | 75/100 PASS |

## 9. Harness — 763 PASS / 0 FAIL, chạy 2 lần giống nhau

| Harness | PASS (×2) |
|---|---|
| test-phases.js | 70 (vòng 2: 53; +16 assert H3, +1 clip mới) |
| test-nv2.js | 16 |
| test-round2.js | 43 |
| test-round3.js (mới) | 105 |
| test-analyzer.js | 71 (vòng 2: 48; +topology + verdict H1) |
| test-cleaner.js | 117 (vòng 2: 77; +boundary/INFO/analyze-only) |
| test-retopology.js | 59 (vòng 2: 41; +rigged warning) |
| test-lod.js | 66 (vòng 2: 53; +accept rigged) |
| test-texture.js | 79 (vòng 2: 72; +accept rigged) |
| test-animation-recheck.js | 86 (vòng 2: 55; +19 retarget vòng 3, +11 H6, +1 BLOCKED) |
| test-skinned.js (mới) | 51 |
| **Tổng** | **763** |

`node --check` sạch toàn bộ file `js/*.js` + `test/*.js`. Không test trên
trình duyệt/điện thoại thật — tất cả là Node harness + đọc code; cần user
mở qua GitHub Pages sau khi đẩy (đặc biệt: nút "Vẫn chấp nhận bộ xương",
cảnh báo file rigged ở LOD/Texture/Retopology, verdict "Cần xem lại" ở
Analyzer, nút "Xuất GLB tĩnh").

## 10. Giới hạn còn lại (sau vòng 3)

- Test Rig file3 vẫn lệch thật (85 vs 68) — đã ghi rõ, không ép điểm.
- DCC Analyzer 93 nằm đúng sàn band (93–98); điểm DCC/Game còn lệch nhẹ
  so với thật (xem L7 dưới).
- Verdict theo check từng profile, không theo issue toàn cục (xem mục 3).
- `docs/WEAKNESSES.md` là snapshot rà soát 07:06 — các mục C1/C2/H1/H3/H6/
  M6/L1/L2/L5 trong đó đã sửa xong ở vòng 3; số Test Rig file3 (92) trong đó
  đã lỗi thời (nay là 85).

## 11. Để vòng sau (không làm trong vòng 3 — lý do từng mục)

- **H2** Test Rig trình duyệt dùng hằng số thay vì đo thật: cần đo LBS thật
  trong trình duyệt (skin weights, joints-inside, symmetry) — việc lớn ở
  tầng browser; bản Node đã đo thật, bản browser là khoảng trống.
- **H4** Analyzer thiếu bảng điểm hạng mục (đặc biệt UV 75): cần thiết kế
  thang hạng mục tự định nghĩa (UV từ collapsed UV + coverage + overflow,
  Geometry, Normals, Performance...) + panel UI mới.
- **H5** Test Rig không có pose check (thật có 14): cần implement pose check
  ở cả Node và browser.
- **M1** Texture mặc định đề xuất tối ưu, thật mặc định "Nothing to
  optimize": đổi default sẽ đổi mọi số texture hiện có — cần đối chiếu kỹ
  default thật trước.
- **M2** LOD không đo lệch biên, không xuất nhiều file: `measureDeviation`
  đã có sẵn ở retopology.js, cần nối vào LOD + nút "Xuất tất cả mức".
- **M3** Export GLB mất track `unit: 'm'` + ghi đè rotation gốc (Euler chỉ
  giữ trục animated): cần xuất position track + quaternion nhân với rotation
  gốc + test round-trip.
- **M4** Viewer 8 preset môi trường chỉ là màu nền phẳng: cần PMREM /
  RoomEnvironment cho preset Studio (các preset khác giữ màu nền + ghi chú).
- **M5** i18n chỉ là mặt tiền (EN gần như không dịch, 6/7 trang bấm nút
  ngôn ngữ chỉ hiện toast): cần dịch thật toàn bộ nhãn hoặc bỏ nút giả.
- **M7** Test Rig check cổ/đầu không hợp lệ với file đã rig sẵn: chỉ chạy
  check này khi chưa có rig (file đã rig thì kiểm tra vị trí xương thật).
- **M8** Mapping: 4 role chưa map chưa xác minh + cho phép gán 1 xương cho
  2 role: cần luật validation mapping.
- **M9** Retopology panel NGUỒN thiếu nhiều trường so với thật: cần đối
  chiếu spec và bổ sung trường.
- **M10** Texture Optimizer chỉ thay map màu, các map khác giữ nguyên +
  map texture theo thứ tự vật liệu: cần căn chỉnh hành vi theo thật.
- **M11** Cleaner: mesh không có index thì không làm sạch được + gợi ý
  "QuadriFlow tốt nhất" là chuỗi cứng: cần đường xử lý non-indexed + sửa
  copy.
- **M12** Analyzer file gốc (chưa rig): điểm không có baseline thật để đối
  chiếu (lần đo thật chỉ đo file rigged) — cần một lần đo thật nữa mới
  xác minh được.
- **L3** `js/import.js`: ngưỡng rig 15 xương + lấy mẫu tối đa 4000 đỉnh +
  Animation không giới hạn dung lượng: cần quyết định ngưỡng + thêm check
  100 MB.
- **L4** Viewer chụp ảnh màn hình có thể ra ảnh trắng: cần điều tra
  render target.
- **L7** Analyzer điểm DCC/Game còn lệch nhẹ so với thật (trong band nhưng
  chưa khớp): cần hiệu chuẩn weight — cố ý không overfit vào 1 file.
- **L8** Mapping alias `ball_l` cho role Toe có thể map nhầm: cần rà soát
  alias.
