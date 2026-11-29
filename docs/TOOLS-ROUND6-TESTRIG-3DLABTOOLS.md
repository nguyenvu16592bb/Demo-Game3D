# Test Rig kiểu 3DLabTools — nút riêng (file mới hoàn toàn)

Nút Test Rig kiểu 3DLabTools là một **trang riêng** (`tools/testrig-3dlabtools.html`),
làm lại hành vi Test Rig của trang thật (quan sát trực tiếp
https://3dlabtools.com/vi/tools/animation, 2026-11-29 ~13:18) mà **không sửa
bất kỳ file cũ nào**. Vòng rebuild cũ (sửa vào code Test Rig hiện có) đã bị
user hủy ngày 2026-11-29 ~15:05 ("không sửa vào code cũ nữa") — tính năng
này thay thế nó: nút Test Rig cũ trong trang Hoạt ảnh giữ nguyên, nút mới
sống hoàn toàn bằng file mới.

## File mới (duy nhất được tạo — không file cũ nào bị sửa)

| File | Vai trò |
|---|---|
| `js/testrig-3dlabtools.js` | Module thuần (không THREE, không DOM): 14 pose thật, công thức điểm 5 hạng mục, độ tin cậy giải phẫu, chẩn đoán kỹ thuật, logic "Vẫn chấp nhận bộ xương". Import `js/testrig-measure.js`, `js/mapping.js`, `js/rig-ai.js` (chỉ đọc). |
| `js/testrig-3dlabtools-page.js` | Glue cho trang mới: import GLB/FBX qua `js/import.js` (chỉ đọc), lắp ráp dữ liệu đo, render kết quả. Dict i18n VI/EN của riêng trang (không thêm key vào `js/i18n.js`). |
| `tools/testrig-3dlabtools.html` | Trang riêng: ô import, nút chạy, nút chấp nhận, điểm + 5 hạng mục + 14 pose + độ tin cậy + chẩn đoán. Load three r160 + GLTFLoader/FBXLoader qua CDN như các tool round 5. |
| `test/test-testrig-3dlabtools.js` (+ `.json`) | Test Node trên 3 file nv2 thật. |
| `docs/TOOLS-ROUND6-TESTRIG-3DLABTOOLS.md` | File này. |

Quy tắc cứng đã kiểm tra cuối việc: baseline md5 toàn repo trước khi viết
file đầu tiên (`/tmp/old-md5.txt`); diff cuối chỉ cho thấy file mới thêm vào
+ `test/*.json` (file kết quả do chạy test ghi lại). Xem báo cáo cuối.

## Đặc tả (lấy từ trang thật)

### 14 pose

Rest, Raise Arms, Arms Forward, Bend Elbows, Wrist Flex, Finger Curl,
Finger Spread, Hip Flex, Knee Bend, Ankle Flex, Ball / Toe Bend, Legs Apart,
Combined Crouch, Combined Reach. Định nghĩa góc xoay theo role trong
`POSES_3DLABTOOLS` (file module). Trạng thái mỗi pose:

- **Đạt** — đo được, p95 ≤ 2.0 và max ≤ 20 (ngưỡng tự định nghĩa của clone,
  giống pose check cũ, ghi rõ).
- **Không đạt** — đo được, vượt ngưỡng.
- **Xem lại** — không cử động được (không tìm thấy xương cho pose, vd Finger
  Curl/Spread trên rig Mixamo không có xương ngón tay — đúng như trang thật
  báo "An optional pose produced no movement") hoặc không có skin.

Wrist Flex xoay xương tay (Hand) làm proxy (rig không có khớp Wrist riêng);
Finger Curl/Spread xoay các xương ngón-01 làm đại diện.

### Công thức điểm 5 hạng mục (trang thật) — /100, PASS ≥ 70

Ví dụ thật: 68/100 = Structure 20 + Skin 19 + Deformation 6 + Topology 10
+ Confidence 13.

| Hạng mục | Tối đa | Cách tính (đo thật, xem code) |
|---|---|---|
| Structure | 20 | joints-inside ×10 + đối xứng ×5 + hình học cổ/đầu 5 |
| Skin weights | 25 | độ lệch tổng trọng số ×15 + tỉ lệ đỉnh chưa gán da ×10 |
| Deformation | 30 | stretch p95 ×15 + stretch max ×15 (neighbor instability từ `testrig-measure.js`) |
| Topology | 10 | **Proxy tự định nghĩa**: 10 × (1 − tỉ lệ tam giác suy biến). Công thức topology thật của trang không công khai. |
| Confidence | 15 | 15 × trung bình độ tin cậy 14 vùng |

Đường cong điểm từng hạng mục là **tự định nghĩa** (hiệu chuẩn để tổng điểm
rơi vào cùng dải với điểm 8-test cũ của clone trên cùng rig). Hạng mục nào
không đo được thì 0 điểm + cờ `unmeasured`, UI hiện "Chưa đo được" — không
bịa số.

### Độ tin cậy giải phẫu (14 vùng)

Torso, Spine, Shoulders, Arms, Elbows, Wrists, Hands, Pelvis, Legs, Knees,
Ankles, Feet, Fingers, Toes. Dùng chung `detectRegions` của `js/rig-ai.js`
(công thức tự định nghĩa: evidence = số đỉnh trong vùng / 1000, đối xứng
trái/phải, sàn 0.15). Fingers/Toes cố định 0.15 vì không có đỉnh riêng —
đúng 15% trang thật báo trên nv2.

### Chẩn đoán kỹ thuật

- Max displacement dưới extreme pose (đơn vị chiều cao h + mét).
- Extreme triangles (>5×): số lượng + 10 tam giác tệ nhất.
- Transfer counts: **không đo được** — chỉ pipeline proxy-transfer của trang
  thật mới có số này; clone dùng nearest-bone/skin thật nên không có bước
  transfer. Ghi rõ lý do, không ghi 0 giả.
- Rest bind error (avg/p95/max): |LBS(identity) − rest|.
- Unresolved verts: đỉnh chưa gán da hoặc trọng số lớn nhất < 0.5.
- Low-confidence verts: đỉnh gán vào xương thuộc vùng có độ tin cậy < 0.5.

### Nút "Vẫn chấp nhận bộ xương"

Chỉ hiện khi có điểm và điểm < 70 và chưa chấp nhận. Bấm thì trạng thái
chuyển thành **AVAILABLE**, điểm/các hạng mục/pose/chẩn đoán giữ nguyên y
hệt — đúng hành vi trang thật. Chạy Test Rig lại thì reset (kết quả mới,
chưa chấp nhận).

### Luồng import trên trang

File có sẵn skeleton → dùng skeleton + skin thật của file. File chưa rig →
thử tạo Standard 64 bằng `js/rig.js` (chỉ đọc); nếu kiểm tra cổ thất bại
thì hiện đúng lỗi của trang thật: "Skeleton not usable: head (Neck has no
surrounding geometry). Skin weights were not generated.", 0 khớp, không bịa
skeleton.

## Số đo thật trên nv2 (test/test-testrig-3dlabtools.js, 35/0, chạy ×2 giống hệt)

### nhanvat2_1.glb (mesh-only, 0 xương)
- **NOT_USABLE, điểm null, pose 0/14 (tất cả Xem lại)**. Lỗi đúng từng chữ
  của trang thật (cả lỗi Neck). Nút chấp nhận không làm gì (không có điểm).

### nhanvat2_Rigged.glb (21 xương Mixamo, skin thật, mapping 19/23)
- **78/100 PASS, pose 7/14** (7 Đạt / 2 Xem lại / 5 Không đạt).
- Hạng mục: Structure 15/20 (joints-inside 21/21 = 10, đối xứng 5, cổ/đầu 0
  — mesh Rigged không có hình học cổ, neckMax = 0), Skin 25/25,
  Deformation 14.7/30, Topology 10/10, Confidence 13/15.
- Không đạt: Raise Arms (p95 2.29), Arms Forward (2.38), Hip Flex (2.16),
  Combined Crouch (2.30), Combined Reach (2.46). Xem lại: Finger Curl,
  Finger Spread (không có xương ngón tay — như trang thật).
- Chẩn đoán: max displacement 0.361 h, extreme triangles 53 (tệ nhất
  66.75×, tam giác #10160), rest bind max 2.3e-8, unresolved 0.0%,
  low-confidence 1.2% (52/4182). Độ tin cậy trung bình 0.867.

### nhanvat2_NeckFix.glb (Standard 64 tạo từ mesh, mapping 23/23)
- **82/100 PASS, pose 12/14** (12 Đạt / 0 Xem lại / 2 Không đạt).
- Hạng mục: Structure 18.6/20, Skin 25/25, Deformation 15.4/30,
  Topology 10/10, Confidence 13/15.
- Không đạt: Knee Bend (p95 3.20), Combined Crouch (p95 2.53 — squat vốn
  đã yếu trên file này, pose cũ cũng trượt).
- Chẩn đoán: max displacement 0.155 h, extreme triangles 29 (tệ nhất
  22.85×, tam giác #13362), rest bind max 0.0, unresolved 0.0%,
  low-confidence 21.6% (954/4417 — chủ yếu đỉnh ngón tay, vùng Fingers
  0.15).
- Độ tin cậy từng vùng: Torso 100%, Spine 100%, Shoulders 99%, Arms 99%,
  Elbows 99%, Wrists 100%, Hands 100%, Pelvis 100%, Legs 97%, Knees 91%,
  Ankles 99%, Feet 100%, Fingers 15%, Toes 15% (trung bình 0.867).

## Lệch đã biết — trung thực, KHÔNG ép số

Trang thật chấm NeckFix **FAIL 68/100, pose 2/14, max stretch 110.47×**
(skin tự động của họ rách). Nút mới chấm **82/100 PASS, pose 12/14,
extreme triangle tệ nhất 22.85×** vì nó đo skin nearest-bone CỦA CLONE,
mượt hơn skin của trang thật. Nút này báo đúng số đo của clone với
công thức/pose thật — không ép điểm xuống 68, không ép pose xuống 2/14.
Lệch này ghi rõ trong UI trang mới (mục lưu ý) và trong docs này.

Độ tin cậy các vùng của clone (91–100%, trừ Fingers/Toes 15%) cũng cao hơn
trang thật (Legs 77%, Knees 73%, Ankles 64%, Feet 74%) vì công thức
evidence/đối xứng của clone không phân biệt được áo choàng che chân — ghi
rõ là công thức tự định nghĩa.

## Giới hạn

- Trang mới **chưa test trên trình duyệt/điện thoại thật** — mới chỉ đo
  bằng Node. Trang cần mạng (three r160 + loaders qua CDN).
- Không có viewport 3D trên trang mới (chỉ import + chạy + xem kết quả);
  muốn xem nhân vật thì dùng trang Hoạt ảnh / Viewer.
- Ball / Toe Bend trên file Rigged đo được p95 ≈ 1.00 → Đạt (vùng giày
  gần như cứng); trang thật xếp pose này vào Xem lại. Khác biệt do ngưỡng
  đo, ghi nhận ở đây.
- Topology là proxy (tỉ lệ tam giác suy biến), không phải công thức thật
  của trang.
