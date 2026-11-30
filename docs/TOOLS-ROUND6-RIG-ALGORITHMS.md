# Rig Algorithms — 10 thuật toán rigging nâng cao (TOOLS-ROUND6-RIG-ALGORITHMS)

Trang độc lập: `tools/rig-algorithms.html` + `css/rig-algorithms.css` + `js/rig-algorithms.js`
+ 10 module pure `js/rigalgo-*.js` + `test/test-rig-algorithms.js` (+`.json`).
1 dòng link trong `index.html` (sau dòng Basic AI Studio).

Trang triển khai 10 thuật toán trong phân tích của user thành tính năng **chạy được
trong trình duyệt, đo được bằng số**, chia 4 nhóm. Import nhân vật GLB/FBX 1 lần
(three r160 CDN) rồi dùng chung cho mọi panel. Mọi thao tác dài đều có thanh
loading riêng của trang (bar + % + tên bước + thời gian chạy; ETA chỉ hiện khi
đo được) + nút Hủy khi hủy được. Tiếng Việt trực tiếp trong file mới (không sửa
`js/i18n.js`). Không sửa bất kỳ file nào của Animation / BasicRig / basicAI /
basicaccurig / Auto Rig / rig-extra.

## Nhóm 1 — Skinning (LBS / DQS / SBS)

Cùng 1 bộ trọng số Bone Heat, cùng 1 tư thế, 3 chế độ biến dạng — chuyển đổi
được trực tiếp trong viewport (nút "Áp dụng lên viewport" + "Về T-pose").

| Thuật toán | File | Cách làm |
|---|---|---|
| (1) LBS | `js/rigalgo-skin.js` `deformLBS` | Tuyến tính chuẩn `p' = Σ wᵢ(Rᵢp + tᵢ)` |
| (2) DQS | `js/rigalgo-skin.js` `deformDQS` | Dual quaternion thật: blend dual quaternion của từng xương rồi normalize (xử lý sign flip bằng dot product), giải ra R + t |
| (3) SBS | `js/rigalgo-skin.js` `deformSBS` | Tách quaternion xoay + vector tịnh tiến, blend riêng; tâm xoay tối ưu theo trọng số (centroid của các tâm xoay) |

Panel "Chạy bảng so sánh skinning" đo 2 tư thế (xoay cẳng tay 90° — candy-wrapper,
gập khuỷu 90° — collapsing elbow) trên cùng 1 mesh.

### Số đo — cánh tay tổng hợp có kiểm soát (Node, `makeArmMesh`)

| Tư thế | LBS mất thể tích | DQS | SBS | LBS p95 giãn | DQS p95 | SBS p95 |
|---|---|---|---|---|---|---|
| Xoay 90° | **10,31%** | **0%** | **0%** | 1,208 | 1,005 | 1,005 |
| Gập 90° | **4,99%** | **0%** | **0%** | 10,121 | 1,060 | 7,200 |

DQS thắng rõ nhất ở cả 2 hiện tượng kinh điển của LBS.

### Số đo — mesh thật nhanvat2_NeckFix.glb (trình duyệt, 4.000 đỉnh lấy mẫu)

| Tư thế · Chế độ | Lệch \|Δ\| % | Chỉ xẹp % | Tỉ lệ TB | p95 giãn | Max giãn | Thời gian |
|---|---|---|---|---|---|---|
| Xoay 90° · LBS | 115,18 | 0,31 | 2,146 | 6,633 | 26,347 | 15 ms |
| Xoay 90° · DQS | **17,84** | 0,75 | 1,164 | **2,087** | **5,987** | 182 ms |
| Xoay 90° · SBS | 136,17 | 0,23 | 2,357 | 7,807 | 37,176 | 14 ms |
| Gập 90° · LBS | 314,04 | 0,26 | 4,135 | 16,354 | 53,464 | 54 ms |
| Gập 90° · DQS | **18,01** | 1,37 | 1,153 | **2,159** | **6,296** | 120 ms |
| Gập 90° · SBS | 315,20 | 0,57 | 4,141 | 15,500 | 72,378 | 6 ms |

**Đọc số đúng cách — 2 cột "mất thể tích" khác nhau:**

- "Chỉ xẹp %" = % co lại của khoảng cách láng giềng quanh khớp (chỉ đếm
  phần co, `1 − min(1, ratio)`). Trên mesh thật, số này của LBS trông nhỏ
  (0,31% / 0,26%) **không phải vì LBS tốt** — LBS giãn mạnh (tỉ lệ TB
  2,15–4,14, tức khoảng cách láng giềng giãn gấp 2–4 lần) nên phần co bị
  chìm trong phần giãn; công thức chỉ-xẹp không bao giờ đếm phần giãn.
- "Lệch |Δ| %" = độ lệch trung bình |1 − tỉ lệ| (đo đối xứng, đếm cả co
  lẫn giãn) — đây là số so sánh trung thực trên mesh thật. DQS thắng
  6,5× (xoay) và 17× (gập) so với LBS; SBS gần như LBS về độ giãn cạnh
  khi gập sâu trên mesh chibi này (p95 15,5 vs 16,35).
- Trên cánh tay tổng hợp (mỗi vòng chỉ so với cùng vòng, không lẫn
  trượt cứng) cả 2 cột trùng nhau và DQS = 0% — đó là số kiểm chứng
  sạch của hiện tượng candy-wrapper / collapsing elbow.

Cả 2 metric đều giới hạn láng giềng cùng xương chủ đạo (dominant bone):
không làm vậy, láng giềng vắt qua khớp sẽ tách nhau theo chính phép xoay
cứng và át mất tín hiệu biến dạng. Ghi chú này cũng nằm trong code
(`neighbourCollapse` trong `js/rigalgo-skin.js`).

## Nhóm 2 — IK (CCD / FABRIK / Jacobian DLS)

Cùng 1 chuỗi tay phải Standard 64 (Clavicle_R → UpperArm_R → ForeArm_R →
Hand_R), cùng 1 mục tiêu. Kéo quả cầu vàng trong viewport (hoặc trượt
X/Y/Z) để đổi mục tiêu; 3 solver chạy song song, hiện 3 đường màu trong
viewport (Cam = CCD, Cyan = FABRIK, Hồng = Jacobian DLS).

| Solver | File | Cách làm |
|---|---|---|
| (4) CCD | `js/rigalgo-ccd.js` | Duyệt khớp từ cuối về gốc, xoay từng khớp về phía mục tiêu, có giới hạn góc khớp (clamp) |
| (5) FABRIK | `js/rigalgo-fabrik.js` | Lặp 2 chiều forward/backward, giới hạn góc khớp dạng cone |
| (6) Jacobian DLS | `js/rigalgo-jacobian.js` | Ma trận Jacobian 3×N + pseudo-inverse + damped least squares (λ mặc định 0,05 — λ=0,15 cần 200 vòng lặp, λ=0,05 hội tụ sau 18) |

### Số đo — mục tiêu trong tầm (−0,30 · 0,59 · 0,12), trình duyệt

| Solver | Vòng lặp | Thời gian | Sai số cuối | Đạt đích | Giữ giới hạn | Giật tối đa |
|---|---|---|---|---|---|---|
| CCD | 14 | 2 ms | 0,91 mm | Đạt | Có | 72,9° |
| FABRIK | **2** | **0 ms** | **0,61 mm** | Đạt | Có | 68,81° |
| Jacobian-DLS | 18 | 9 ms | 0,96 mm | Đạt | Có | **14,32°** |

Cả 3 đều < 2 mm. FABRIK ít vòng lặp nhất; Jacobian chậm nhất nhưng
mượt nhất (giật góc khớp nhỏ nhất, ~5× mượt hơn CCD/FABRIK) và giữ giới
hạn khớp tốt nhất. CCD có thể kẹt cực tiểu cục bộ: ở mục tiêu gần
singularity, CCD dừng ở 15,12 mm trong khi FABRIK 0,89 mm và Jacobian
0,95 mm (test Node ghi nhận trung thực, ngưỡng chấp nhận < 25 mm).
Mục tiêu ngoài tầm: cả 3 đều báo không tới được một cách trung thực
(sai số ~302–356 mm, Node).

## Nhóm 3 — ML Auto-Rig (trung thực về giới hạn)

> ⚠️ **UniRig / RigAnything / HumanRig THẬT là mô hình transformer cần GPU +
> trọng số huấn luyện — chỉ chạy được trên Colab** (notebook UniRig của user:
> github nguyenvu16592bb/UniRig), KHÔNG chạy được trong trình duyệt. Hai nút
> dưới đây triển khai **nguyên lý** của chúng bằng thuật toán hình học trong
> JS, không phải model thật. Dòng cảnh báo này hiện ngay trong UI của nhóm 3.

| Thuật toán | File | Nguyên lý được triển khai |
|---|---|---|
| (7) UniRig/RigAnything-style template-free | `js/rigalgo-unirig.js` | Phân tích vùng giải phẫu từ hình dạng mesh (torso/đầu/tay/chân theo tỉ lệ chiều cao + cụm đỉnh), sinh skeleton theo thứ tự **BFS** từ Pelvis ra ngoài — KHÔNG dùng template khớp cố định; bone-point attention theo khoảng cách (softmax) thay cho cross-attention học được |
| (8) HumanRig-style prior-guided | `js/rigalgo-humanrig.js` | Lấy skeleton 2D gợi ý từ ảnh chiếu trước của mesh (phân tích silhouette: rộng đầu/vai/hông → vị trí khớp 2D) làm prior, nâng lên 3D (độ sâu = trung bình độ sâu mesh tại vị trí đó), rồi tinh chỉnh coarse-to-fine (2 vòng, bán kính 0,36 m → 0,05 m) + weight bằng mutual-attention đơn giản theo khoảng cách mesh–skeleton |

### Số đo — nhanvat2_NeckFix.glb, trình duyệt

- Template-free: **20 khớp** (so với Standard 64: 20/64 khớp), lệch trung
  bình so với template **0,0541 m**, lệch lớn nhất **0,1336 m**,
  **0 fallback**, bone-point attention **0 đỉnh chưa gán**.
- HumanRig: **19 khớp**; tinh chỉnh dịch chuyển khớp **0,02122 m (vòng 1)
  → 0,00967 m (vòng 2)** — hội tụ; lệch trung bình so với template
  **0,0709 m**. (Node trên nv2_1: 0,01981 → 0,00934 m, lệch 0,0697 m.)

## Nhóm 4 — Procedural & Hybrid

| Thuật toán | File | Cách làm |
|---|---|---|
| (9) Modular / Rumba-style | `js/rigalgo-modular.js` | Rig lắp từ module độc lập (cột sống, tay trái/phải, chân trái/phải, tóc, váy) — mỗi module có khớp + controller + logic riêng; thêm/bớt module chỉ thay đổi module đó, khớp cũ giữ nguyên vị trí |
| (10) Pinocchio heat-diffusion | `js/rigalgo-pinocchio.js` | Nhúng skeleton mẫu bằng distance field + medial axis (điểm neo = đỉnh gần xương nhất), rồi **giải phương trình nhiệt thật** trên đồ thị kề của mesh: mỗi xương là 1 nguồn nhiệt, khuếch tán lặp (Jacobi, 40 vòng, đỉnh neo ghim Dirichlet) — KHÔNG phải Gaussian đơn giản `1/(d+ε)²` của Bone Heat |

### Số đo — trình duyệt, nhanvat2_NeckFix.glb

- Modular: rig gốc **34 khớp / 10 controller** (cột sống 8, tay 6+6, chân
  7+7). Thêm module tóc → **+4 khớp**, thêm váy → **+6 khớp**; khớp cũ
  không di chuyển. (Node kiểm chứng: +tóc = đúng +4, rig cũ không mất,
  thêm lại module đã có = no-op.)
- Pinocchio (6.273 đỉnh lấy mẫu, 331 đỉnh neo ghim): độ lệch trọng số
  giữa đỉnh kề **0,0059** vs Bone Heat **0,1162** (~20× mượt hơn);
  **0 đỉnh chưa gán** cả 2. Gập khuỷu 90° với weight heat: lệch |Δ|
  **17,6%** vs Bone Heat **269,79%**, tỉ lệ TB 1,176 vs 3,697, p95 giãn
  **1,000** vs 14,952. (Max giãn của heat = 40,1 là 1 cặp đỉnh gần
  trùng nhau ở trạng thái nghỉ — p95 = 1,000 cho thấy phần lớn mesh
  không giãn.)

## Xuất GLB

Nút "Xuất GLB (rig + skin)" xuất rig + skin hiện tại bằng GLTFExporter:
**3.148.868 B** (nhanvat2_NeckFix.glb), 64 khớp, 37.637 đỉnh, skin chuẩn
glTF (LBS). **DQS/SBS không lưu được trong GLB** — glTF chỉ định nghĩa
skinning tuyến tính; DQS/SBS là chế độ xem + đo trong trang (ghi rõ trong
UI). FBX không xuất được trong trình duyệt — dùng Blender từ file GLB này.

## Kiểm chứng

- Node: `test/test-rig-algorithms.js` — **29 PASS / 0 FAIL** (chạy 2 lần).
  Bao gồm: DQS < LBS về mất thể tích trên xoay/gập 90° (cánh tay tổng
  hợp), SBS p95 < LBS khi gập, cả 3 solver IK < 2 mm trong tầm, FABRIK
  ít vòng nhất, Jacobian chậm nhất nhưng < 2 mm, ngoài tầm cả 3 đều
  không tới được, template-free sinh đủ khớp chính không crash trên
  nv2_1, modular +tóc đúng +4 khớp, heat-diffusion mượt hơn Bone Heat
  và 0 đỉnh chưa gán.
- Trình duyệt thật (headless Chromium + CDP, mirror local, import
  nhanvat2_NeckFix.glb): tất cả các bảng trên đều chạy ra số thật,
  **0 console error**, xuất GLB 3.148.868 B, ảnh chụp 390px + 1919px,
  **0 nút chồng** ở cả 2 cỡ, không tràn ngang ở 390px.
- `node --check` sạch trên `js/rig-algorithms.js` + 10 module
  `js/rigalgo-*.js` + test.
- Toàn bộ suite: **3.713 PASS / 2 FAIL, 45 suite** (chạy vòng lặp toàn cây
  sau khi xong). 2 FAIL đều ở `test-advanced-animation.js` (suite cũ, không
  liên quan file mới) và là flaky theo thời gian đo: chạy lại suite đó 4 lần
  liên tiếp đều ra **60 PASS / 0 FAIL**. Tính theo lần chạy lại thì cây là
  3.715/0. Tổng theo dòng tổng kết cuối mỗi suite (không dùng grep `N FAIL`
  thô: chuỗi `68/100 FAIL` trong chi tiết của 1 check ĐẠT ở `test-nv2.js`
  sẽ bị tính nhầm thành 100 FAIL).

## Lỗi thật tìm ra khi kiểm chứng trên trình duyệt (đã sửa)

1. **Trình duyệt VM không ra được CDN** (`cdn.jsdelivr.net` →
   `net::ERR_TUNNEL_CONNECTION_FAILED`): module three.js không tải được,
   trang không chạy. Shell `curl` thì tải được → driver test dùng
   Playwright route-intercept, phục vụ 10 file three@0.160.0 đã tải về
   từ `cdn.jsdelivr.net` ngay trong test (chỉ test, trang vẫn trỏ CDN).
   Không vendor three.js vào repo.
2. **Truyền mảng triples `[[x,y,z],...]` vào hàm cần mảng phẳng** ở 2 nút
   ML: mọi vùng giải phẫu đều rỗng → template-free fallback 20/20 khớp,
   HumanRig ra NaN, viewport báo `computeBoundingSphere: radius is NaN`.
   Sửa: truyền mảng phẳng như `js/rig.js` yêu cầu.
3. **Indices của mesh đầy đủ truyền vào mảng positions đã lấy mẫu**:
   p95/max stretch ra NaN (JSON → null). Sửa: remap indices lên tập đỉnh
   đã lấy mẫu + đo stretch từ cặp láng giềng khi tam giác quá thưa.
4. **Metric "chỉ xẹp" thưởng cho trượt (shear)**: LBS giãn gấp 2–4 lần
   nhưng số "mất thể tích" trông nhỏ hơn DQS. Thêm cột đối xứng
   "Lệch |Δ|" — DQS thắng 6,5×/17× trên mesh thật. (Xem mục Nhóm 1.)

## Giới hạn trung thực

- UniRig/RigAnything/HumanRig thật **không chạy trong trình duyệt** (cần
  GPU + trọng số huấn luyện, Colab-only). Bản trong trang là xấp xỉ
  nguyên lý BFS + attention theo khoảng cách / prior 2D→3D.
- DQS/SBS/heat-diffusion trong trang là **implement JS, chưa qua
  Blender/Unity kiểm chứng**; DQS/SBS không lưu được trong GLB.
- Jacobian DLS chậm trên chuỗi khớp dài (mỗi vòng lặp giải hệ 3×N;
  λ=0,05 hội tụ sau 18 vòng trên chuỗi 4 khớp, chuỗi dài hơn sẽ chậm
  hơn nhiều) — không dùng cho real-time trên chuỗi dài.
- SBS trên mesh chibi này gần như LBS về độ giãn khi gập sâu (p95 15,5
  vs 16,35) — lợi ích của SBS thể hiện rõ nhất trên cánh tay tổng hợp
  và khớp có biên độ xoay vừa.
- Chưa thử trên điện thoại thật. Số đo ms trong trình duyệt là
  SwiftShader (GPU phần mềm) trên VM.
- Template-free sinh 20 khớp (không đủ 64 của Standard 64): chỉ khớp
  chính (thân/tay/chân/đầu), không có ngón tay, twist, mặt.
- HumanRig prior 2D lấy từ silhouette nên sai số lớn ở nhân vật mặc
  áo choàng rộng (lệch TB 0,07 m so với template).
