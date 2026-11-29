# Auto Gen — tạo lại rig sau Test Rig (vòng 6, 2026-11-29)

Nút **"Auto Gen — Tạo lại rig"** trong tab Rig của tool Animation: sau khi chạy
Test Rig, bấm để tạo lại rig (fit khớp + ép đối xứng + tách khớp chồng + gán
lại skin theo vùng giải phẫu) sao cho rig qua test không bị biến dạng, phục vụ
12 trạng thái animation (Idle, Run, Attack, Walk, Jump, Wave, Bow, Slash,
Thrust, Jab, Cross, Hook/Uppercut/Combo).

**Tính năng này là của riêng bản clone — trang 3DLabTools thật KHÔNG có nút
này** (trang thật chỉ có "Vẫn chấp nhận bộ xương" khi Test Rig fail). Đừng
giả vờ giống trang thật.

## Cách dùng (trình duyệt)

1. Nhập nhân vật (có rig sẵn hoặc bấm "Tạo bộ xương & Skin").
2. Chạy **Test Rig**.
3. Nút **Auto Gen** hiện ra (tab Rig, cạnh nút Test Rig). Bấm → nút hiện
   "Đang tạo lại rig…" trong lúc chạy (vài giây với mesh ~50k verts).
4. Xong: panel Validation hiện điểm trước → sau, số vòng đã chạy, danh sách
   đã sửa, và phần còn chưa đạt (nếu có). Rig mới được áp vào viewer + state
   (rig sinh ra: chỉ đổi state; rig import: vị trí xương THREE + thuộc tính
   skinIndex/skinWeight được viết lại). Nút **"Khôi phục rig cũ"** hiện ra để
   hoàn tác — bấm sẽ trả lại rig cũ và chạy lại Test Rig.
5. Bấm "Tạo bộ xương & Skin" mới hoặc nhập nhân vật mới sẽ xoá kết quả
   Auto Gen cũ.

## Thuật toán (`js/rig-autogen.js`, thuần — không THREE, không DOM)

Chạy được cả Node (harness) lẫn trình duyệt trên cùng dữ liệu thô như
`js/testrig-measure.js`. Giữ nguyên số khớp và tên khớp; trả lại rig gốc để
khôi phục.

Mỗi vòng (tối đa 3 vòng), đo lại bằng chính `measureTestRig` +
`scoreTestRig` (không có bộ chấm riêng):

- **(a) Fit khớp**: khớp nào ray-cast thấy ngoài mesh thì kéo 60% về phía
  centroid của các đỉnh nó ảnh hưởng (tối đa 5% chiều cao/vòng).
- **(b) Mirror**: từng cặp khớp trái/phải (cả 2 cách đặt tên `X_L/X_R` và
  `LeftX/RightX`) ép về vị trí đối xứng trung bình.
- **(c) Destack**: khớp chồng lên khớp cha (< 0.4% chiều cao) được đẩy ra dọc
  chuỗi xương.
- **(d) Gán lại skin theo vùng giải phẫu** (không phải nearest-bone):
  đỉnh thân → chuỗi spine; đỉnh tay → chỉ chuỗi tay bên đó; đỉnh chân →
  chỉ chuỗi chân bên đó; tấm áo/váy giữa 2 chân → chỉ Hips; đỉnh đầu/cổ →
  chuỗi cổ/đầu. Đây là cùng quy tắc vùng đã làm file NeckFix v2 rig tay đo
  được 14/14 trong một công việc khác (nearest-bone gán tấm áo 50/50 cho cả
  2 chân nên rách ở squat). Sau đó làm mượt Laplacian ×4 trên kề mesh +
  chuẩn hoá trọng số (tối đa 4 xương/đỉnh).
  - Với rig **đã có skin thật** (import): đỉnh nào mà skin gốc đã "sạch
    vùng" (mọi xương có trọng số > 0.01 đều thuộc vùng cho phép — ví dụ
    khuỷu tay vẽ UpperArm+ForeArm) thì **trộn** skin gốc với gán vùng theo
    tỉ lệ 0.7 gốc / 0.3 vùng, giữ gradient đã vẽ; đỉnh nhiễm chéo vùng
    (áo, háng) thì gán vùng hẳn.
  - Với rig **sinh ra** (chưa có skin): gán vùng thuần từ nearest-bone
    trong tập đoạn cho phép.

**Luật giữ vòng**: giữ vòng mới khi pose tăng (chống biến dạng là mục tiêu
chính), hoặc pose giữ nguyên mà điểm tăng. Một vòng làm điểm tụt 1 nhưng
pose tăng 1 vẫn được giữ. Vòng không cải thiện → giữ rig tốt nhất đã thấy
và dừng. Không ép số: nếu sau 3 vòng chưa đạt 14/14, kết quả ghi rõ phần
còn fail.

**Ngưỡng**: dừng khi điểm ≥ 70 VÀ 14/14 tư thế. `reached` = điểm ≥ 70 VÀ
pose ≥ 13/14 (mức tối thiểu trong yêu cầu); `fullPass` = 14/14.

**Mặc định đã đo**: `smoothPasses = 4`, `blendOrig = 0.7` — xem mục "Thí
nghiệm chọn tham số" bên dưới.

## Số đo thật trên file nv2 (`node test/test-autogen.js`, 30 PASS / 0 FAIL)

Baseline đo bằng `measureRig` độc lập (không dùng số tự báo của module);
"sau" đo lại độc lập trên rig Auto Gen trả ra — số module báo khớp số đo
lại (74/14 và 90/14).

### nhanvat2_Rigged.glb — rig 21 xương Mixamo import, skin thật

| | Trước | Sau Auto Gen (1 vòng) |
|---|---|---|
| Test Rig | 75/100 | **74/100** (−1) |
| Pose | 13/14 | **14/14** |
| Squat p95 | 2.30 (fail) | **1.99** (pass) |
| Stretch (extreme pose) p95 / max | 1.80 / 28.30× | 2.07 / **11.72×** |
| Joints-inside | 21/21 | 21/21 |
| Symmetry | 0 | 0 |
| 12 trạng thái | 11/12 (run fail) | **12/12** |

Điểm tụt 1 (test stretch-p95 mất điểm vì p95 1.80 → 2.07) nhưng đổi lại
+1 pose và squat hết rách — đúng luật "pose trước, điểm sau". Còn fail:
test `neck-geometry` (mesh gốc không có hình học cổ — lỗi mesh, rig không
sửa được), `stretch-p95`, `stretch-max`.

Clip procedural ở frame cao điểm (p95 / max, ngưỡng pass p95 ≤ 2.0,
max ≤ 20): idle 1.06/1.30 → 1.04/1.17; walk 1.75/6.00 → 1.42/2.51;
run 2.22/8.54 → 1.70/3.39; attack 1.58/6.33 → 1.53/5.14;
jump 1.56/8.25 → 1.47/3.13; wave 1.57/9.29 → 1.46/5.84;
bow 1.38/4.54 → 1.35/3.14. Tất cả đều cải thiện.

### nhanvat2_NeckFix.glb — rig Standard 64 sinh ra, skin nearest-bone

| | Trước | Sau Auto Gen (1 vòng) |
|---|---|---|
| Test Rig | 83/100 | **90/100** |
| Pose | 13/14 | **14/14** |
| Squat p95 | 2.53 (fail) | **1.67** |
| Stretch (extreme pose) p95 / max | 1.27 / 9.80× | 1.24 / **6.19×** |
| Joints-inside | 55/64 | **56/64** |
| Symmetry | 0 | 0 |
| 12 trạng thái | 11/12 (jump fail) | **12/12** |

Đã sửa: fit 9 khớp (ForeArm_L/R, Hand_L/R, ForeArmTwist_L/R,
Thumb02_L/R, Calcaneus_L) + mirror 5 cặp + destack 1 (Pelvis) + reskin.
Còn fail: test `joints-inside` (56/64 — 8 khớp vẫn ngoài mesh theo
ray-cast, chủ yếu ngón tay/cổ chân ở rìa vỏ mỏng), `stretch-max`.

Clip procedural ở frame cao điểm: idle 1.02/1.17 → 1.02/1.12;
walk 1.33/2.97 → 1.09/1.87; run 1.56/4.09 → 1.18/2.47;
attack 1.29/4.56 → 1.29/2.33; jump 1.25/3.78 → 1.01/2.23;
wave 1.19/6.56 → 1.00/1.69; bow 1.15/2.99 → 1.21/2.41.

### 12 trạng thái (`STATE_POSES` trong `js/rig-autogen.js`)

Định nghĩa bằng góc quay vai trò ở biên độ cao điểm (cùng quy ước trục
với 14 pose của Test Rig): Idle, Walk, Run, Attack, Jump, Wave, Bow,
Slash, Thrust, Jab, Cross, Hook/Uppercut/Combo (trạng thái cuối đo bằng
pose tệ hơn trong 2 pose con Hook và Uppercut). Đo bằng neighbor-instability
(p95 ≤ 2.0, max ≤ 20) — cùng hàm đo với Test Rig. Cả 2 file đều từ 11/12
lên 12/12 sau Auto Gen.

Lưu ý: 5 trạng thái đấm/chém (Slash, Thrust, Jab, Cross, Hook/Uppercut)
không có kind procedural riêng trong packs của clone (chỉ có idle/walk/
run/attack/jump/wave/bow) nên chỉ đo bằng pose vai trò; 7 trạng thái còn
lại đo thêm bằng clip procedural thật ở frame cao điểm (bảng trên). Frame
cao điểm đo bằng rotation trục-world theo vai trò (cùng quy ước với pose
Test Rig); viewer áp clip bằng Euler local của xương nên số clip là ước
lượng biến dạng, không phải tư thế chính xác của viewer.

## Thí nghiệm chọn tham số (đã đo, không đoán)

Trên file Rigged (skin thật), các cách gán skin khác nhau, cùng đo bằng
`measureTestRig`:

- **Lọc skin gốc theo vùng** (xoá trọng số sai vùng, giữ lại phần đúng):
  squat 2.30 → **2.43**, điểm 75 → 72 — tệ hơn. Nguyên nhân: cắt sạch
  gradient Hips↔Thigh thành bậc cứng ở ranh giới vùng.
- **Gán vùng thuần** (thay hẳn skin gốc): squat 2.30 → 1.69, điểm
  75 → 80, nhưng elbow gãy (13 → 12 pose, elbow p95 ~2.2) — chuyển tiếp
  ở khuỷu quá sắc so với skin vẽ tay.
- **Tăng làm mượt Laplacian ×2 → ×4 → ×6 → ×8** trên gán vùng thuần:
  elbow p95 vẫn ~2.1 — làm mượt thêm không cứu được khuỷu.
- **Trộn skin gốc (blend-clean)**: đỉnh sạch vùng trộn với gán vùng.
  blend 0.5 + smooth 2: 76/13, squat 1.91, elbowR fail 2.08.
  blend 0.7 + smooth 2: 75/13, squat 2.08 fail.
  blend 0.5 + smooth 4: 76/13, squat 1.84, elbowR fail 2.06.
  **blend 0.7 + smooth 4: 74/14, squat 1.99, elbow đều pass** — tổ hợp
  duy nhất đạt 14/14 trên file Rigged; trên file NeckFix vẫn 90/14.
  → chọn làm mặc định.

Cảnh báo trung thực: squat trên file Rigged sau Auto Gen là **1.99, sát
ngưỡng tự định nghĩa p95 ≤ 2.0** (các tổ hợp lân cận cho 2.06–2.08).
Kết quả này là đo thật, không hạ ngưỡng, nhưng đừng đọc nó như "squat đã
chắc chắn hết rách" — vẫn nên xem thực tế trên trình duyệt.

## File mới / sửa (Auto Gen)

- Mới: `js/rig-autogen.js` (module thuần), `test/test-autogen.js`,
  `test/test-autogen.json` (số đo), `docs/TOOLS-ROUND6-AUTOGEN.md` (file này).
- Sửa: `js/testrig-measure.js` (thêm `jointsInsideList` xuất ra — để biết
  khớp nào ngoài mesh; `jointsInsideFrac` giữ nguyên hành vi),
  `js/state.js` (`autogen`, `autogenOriginal`), `js/app.js` (nút Auto Gen /
  Khôi phục, áp rig vào viewer, render kết quả), `tools/animation.html`
  (2 nút), `js/i18n.js` (+20 key VI/EN: 709 key).

## Kiểm chứng

`node test/test-autogen.js`: **30 PASS / 0 FAIL** (chạy 2 lần trong đợt
kiểm chứng cuối — xem báo cáo gộp vòng 6). Các suite cũ chạy lại không vỡ:
test-phases 70, test-nv2 19, test-testrig 38, test-round3 105,
test-round4 27, test-animation-recheck 86, test-i18n 48 — đều 0 FAIL.

## Giới hạn còn lại

- Chưa test trên trình duyệt/điện thoại thật — mới đo bằng Node trên file
  nv2. Nút bấm + render kết quả + áp rig vào viewer (đặc biệt viết lại
  skinIndex/skinWeight cho rig import) cần thử trên trình duyệt thật.
- File Rigged: test `neck-geometry` vẫn 0/10 — mesh không có hình học cổ,
  Auto Gen không tạo hình học nên không sửa được; cần NeckFix (thêm hình
  trụ cổ) ở bước mesh, không phải bước rig.
- File NeckFix: joints-inside còn 56/64 — 8 khớp (ngón tay, cổ chân)
  vẫn ngoài mesh theo ray-cast; fit đã kéo 60%/vòng nhưng 1 vòng chưa đủ
  để đưa hết vào trong; vòng 2 dừng vì đã đạt 14/14.
- 12 trạng thái đo bằng pose tĩnh ở biên độ cao điểm, không phải phát clip
  đầy đủ từng frame; clip của clone vẫn procedural (không phải mocap thật).
- Auto Gen chỉ sửa rig/skin, không sửa mesh, không thêm/xoá khớp, không
  đổi tên khớp.
