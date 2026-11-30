# Animation nâng cao — TOOLS-ROUND6-ADVANCED-ANIMATION

Trang `tools/advanced-animation.html` + `css/advanced-animation.css` + `js/advanced-animation.js` + 10 module pure `js/advanim-*.js` + test `test/test-advanced-animation.js` (+`.json`) + 1 dòng link trong `index.html`.
Triển khai 4 trụ cột animation nâng cao thành tính năng **chạy được + đo được** trong trình duyệt. Không sửa file cũ nào.

## Cách dùng

1. Mở trang → **Nhập mô hình** (GLB/FBX, local) → **Auto Rig (Standard 64)**: kiểm tra cổ → tự sửa cổ nếu thiếu hình học → bake transform (Ctrl+A) → tạo xương Standard 64 → Bone Heat skin (chunked, có thanh loading) → bind xương THREE thật → mapping 23 vai trò → xây Motion Matching DB. Thanh loading riêng của trang (bar + % + tên bước + thời gian chạy + ETA chỉ khi đo được + nút Hủy).
2. Sau khi rig xong, mọi panel của 4 trụ cột đều bật. Crowd Simulation chạy độc lập, không cần rig.
3. Xuất GLB: nút “Xuất GLB clip đang phát” (xương + skin + 1 clip; FBX không xuất được trong trình duyệt).

## Trụ cột 1 — Data-Driven & Motion Synthesis

### 1.1 Motion Matching (`js/advanim-motionmatch.js`)
- DB: 81 clip procedural + 2 clip locomotion đã dán chân (walk 1,2 m/s / run 3,0 m/s) = **4.460 frame, 83 clip, build ~380–530 ms**.
- Feature vector 48 chiều: tư thế 22 + vận tốc 22 + tốc độ + sin/cos hướng + class dáng đi. Trọng số: pose 1,0 · vận tốc 5,0 · quỹ đạo 30,0 · dáng đi 25,0.
- KD-tree (chia theo chiều có weighted spread lớn nhất) đồng ý với tìm tuyến tính **20/20** (khoảng cách). Thời gian tìm: **trung vị 0,026 ms, p95 0,92 ms (< 5 ms)** (chạy lại: 0,042 ms / 1,66 ms — vẫn < 5 ms).
- Chơi liên tục: clip hiện tại chơi từ thời gian của nó, KD-tree chỉ chuyển hướng khi frame khớp nhất đổi clip/xa phase (> 0,3 s) — đó là 1 seam, blend 0,1 s. **Không blend mọi frame** (blend hàm mũ 0,1 s làm suy giảm chu kỳ đi bộ 0,75 s ~23% → chân trượt ~0,28 m/s theo cấu trúc).
- **Curation:** khi có clip locomotion đã dán chân cho 1 kind (walk/run), các frame sine cùng kind bị loại khỏi DB — không thì matcher sẽ chọn dáng đi sine trượt ~0,46 m/s và thanh ≤ 0,02 m không thể đạt được theo cấu trúc. Clip planted được bonus khoảng cách ×0,9.
- **Đo slide:** chân dán đất được đo bằng sai phân trung tâm của vị trí chân z = L·sin(θ) (không phải góc — θ = asin(z/L) phi tuyến, sai phân góc có lỗi sinc 17% trên chu kỳ run 0,3 s, tức 0,5 m/s slide giả). Đo từ **giá trị key của clip** (snap về key time gần nhất), giống `measureFootSlide` trong `js/autogen-locomotion.js`.
- **So sánh MM vs State Machine** (đường đi: đi 2 s → cua 90° → cua 180° → chạy 2 s → đứng 1 s, tổng 6,1 s, 122 mẫu):

| | Motion Matching | State Machine (cross-fade 0,25 s) |
|---|---|---|
| Đổi clip / seam | 16 lần | 3 lần |
| Foot slide (steady-state) | **~0 m** (3,11e-15 m, 46 frame stance) ✓ ≤ 0,02 m | ~0 m (2,00e-15 m) |
| Foot slide (vùng seam) | ~0 m (8,88e-16 m, 2 frame) | **64,8 m/s** — cross-fade trộn 2 dáng đi nên chân trượt mạnh ở seam |
| Độ giật (jerk max) | 3,96e5 °/s³ | 3,88e5 °/s³ |

### 1.2 Text-to-Motion (`js/advanim-text2motion.js`) — tổng hợp theo luật, KHÔNG phải model AI thật
- **Trung thực:** Text-to-Motion thật (VQ-VAE + Transformer, ví dụ Uthana) và real-time diffusion control KHÔNG chạy được trong trình duyệt — cần model đã huấn luyện + GPU/WebGPU, bản chất là cloud trả phí. Trang này phân tích câu lệnh VI/EN thành tham số (loại chuyển động, tốc độ, hướng, clip phụ) rồi tổng hợp clip bằng Motion Matching + blending + warping. UI + docs ghi rõ đây là tổng hợp theo luật từ mô tả.
- **10/10 câu mẫu phân tích đúng**, ví dụ: “chạy nhanh về phía trước” → run 4,8 m/s, hướng 0°; “đi bộ chậm sang trái” → walk 0,72 m/s, hướng −90°; “đi bộ rồi vẫy tay” → 2 bước, cử chỉ wave; “trong N giây” → duration. Tổng hợp 1 clip: 4,00 s, 22 track, kèm receipt liệt kê từng bước + ghi chú trung thực.

## Trụ cột 2 — Retargeting, Warping & Blending

### 2.1 Auto-Retargeting nâng cao (`js/advanim-retarget2.js`)
- Ánh xạ khớp từ **topology + orientation** (độ sâu, vị trí trong chuỗi, tỉ lệ đoạn xương, hướng, tương đồng tên) — không cần template/rest pose khớp. Điểm ≥ 0,55 mới map.
- Chuỗi: armL 7 khớp, legL 8 khớp, spine 9 khớp. Mapping Standard 64 → Mixamo 22: **35/35 (100%)**.
- Retarget 1 clip 10 s: **70,4 ms** (chạy lại: 62,8 ms; mục tiêu ~100 ms). Cấu trúc giống hệt → lệch góc **0°**. Phân phối chuỗi giữ nguyên tổng góc quay (50° → 50°).
- Trang chạy 2 target: Mixamo 22 (đổi tên) + Standard 64 bỏ twist/ngón (44 khớp, test phân phối chuỗi). Phát được clip đã retarget (boneMap map tên đích về bone Standard 64).

### 2.2 Motion Warping (`js/advanim-warp.js`)
- Warp góc bằng bump cosin trơn quanh thời điểm ràng buộc; tay-chạm-điểm dùng IK 2 xương rồi warp theo góc đường thẳng vai→đích (warp theo góc IK sẽ lệch ngang tới 3,5 cm ở gần tầm với tối đa vì format clip 7-role không có track cẳng tay).
- 3 preset: nhảy lên bệ cao, với tay lấy đồ trên kệ, bước lên cầu thang.
- Đo được: **residual 0,0026°** (giới hạn 0,5°); **sai số chạm điểm 0,15 cm** (giới hạn 2 cm, điểm trong tầm với, sai số lý tưởng 0,00 cm); **biến dạng 130,9%** — báo trung thực (chiều cao nhảy gần như gấp đôi sau warp).

### 2.3 Inertialization (`js/advanim-inertial.js`)
- Inertial blending: offset pose cũ/mới giảm theo đa thức (1−u)²(1+2u) + hạng vận tốc u(1−u)². Dead Blending: ngoại suy theo vận tốc, suy giảm mũ exp(−t/τ), τ = 0,12 s.
- **Số “mất đà” thật là handover ở cuối blend** (vận tốc lúc blend bàn giao cho clip đích): decay của inertial có đạo hàm 0 tại u=1 nên vận tốc khớp đúng vận tốc đích. Đo gap ở ĐẦU là sai với inertialization — nó cố tình cộng vận tốc nguồn vào pose đích (hạng e(u)), nên gap đầu lớn là do thiết kế (đà đang được mang theo, không phải mất).

| Cặp chuyển | Inertial (handover) | Cross-fade (handover) | Dead Blending (handover) |
|---|---|---|---|
| Idle → Run | **40,1%** | 84,4% | **1,5%** |
| Walk → Jump | **9,3%** | 59,4% | — (test chỉ assert inertial < cross-fade ở cặp này) |

Ghi chú trung thực: Dead Blending thắng handover ở cặp Idle→Run (1,5%) vì vận tốc nguồn suy giảm mũ về ~0 trước khi bàn giao — nhưng nó trả giá bằng gap lúc bắt đầu lớn (485%) và pose path có thể vượt quá (pose jump 4,07° so với cross-fade 3,58°). Inertialization có gap đầu lớn nhất (3746%) là do thiết kế (hạng e(u) cộng vận tốc nguồn) — xem ghi chú dưới bảng trong trang.

## Trụ cột 3 — Vật lý & Thủ tục

### 3.1 Active Ragdoll (`js/advanim-ragdoll.js`)
- **Trung thực:** mô phỏng đơn giản (con lắc ngược quanh mắt cá + PID từng khớp), KHÔNG phải engine vật lý đầy đủ như Unity/Unreal. Không có va chạm, không có khối lượng từng bộ phận.
- Cùng 1 cú đẩy 2,0 rad/s, 5 s:
  - **Chủ động (căng cơ 0,8):** nghiêng tối đa **7,0°**, hồi phục sau **0,03 s**, không ngã.
  - **Thụ động (căng cơ 0):** nghiêng tối đa **247,9°** (ngã), đứng dậy thủ tục sau **2,50 s** (nằm → ngồi → xổm → đứng).
- Cân bằng khi vào cua: mục tiêu nghiêng φ* = atan(v²/(g·r)) — nghiêng người vào cua như người thật.
- Trang phát lại được: nghiêng toàn thân (rotation.x của object) + góc khớp hip/knee/spine/shoulder/elbow theo từng phase get-up; lúc nằm/ngồi hạ hông xuống (xấp xỉ — sim không có chiều cao root).

### 3.2 Procedural Locomotion & IK (`js/advanim-loco.js`)
- Dự đoán vị trí đặt chân từ vận tốc (root z + sải/2), IK chân thẳng giải góc đùi + chiều cao hông để bàn chân chạm đúng mặt bậc. 3 bậc thang hiển thị 3D trong viewport.
- Đo được: **chân đặt lệch tối đa 0,00 cm** (giới hạn ±2 cm, 9 bước); **foot slide steady-state 3,63e-3 m** (giới hạn 0,02 m) cả trên đất phẳng và trên bậc.
- Slide ở frame chuyển chân (switch) **0,77 m/s** (7 frame) — giới hạn của format clip 7-role (không có track bắp chân nên chân duỗi thẳng; vận tốc dọc lúc chuyển bậc không tính là trượt, chỉ đo vận tốc ngang).

## Trụ cột 4 — Tối ưu & Quy mô lớn

### 4.1 Animation Compression (`js/advanim-compress.js`)
- Keyframe reduction Ramer–Douglas–Peucker (khoảng cách **thẳng đứng theo giá trị** — khoảng cách vuông góc trong mặt phẳng (t,v) đánh giá thấp lỗi giá trị trên đường cong dốc), lượng tử hoá đều, mã hoá delta + zigzag varint + RLE (zero-run).
- **Mức vừa (0,7° / 10-bit), 5 clip mẫu:**

| Clip | Giảm kích thước | Sai số góc tối đa |
|---|---|---|
| basic_idle | 94% | 0,63° |
| basic_walk | 82% | 0,69° |
| basic_run | 72% | 0,68° |
| basic_attack | 82% | 0,61° |
| basic_wave | 75% | 0,69° |

- Mức mạnh nén nhiều hơn mức nhẹ (88% vs 74%). `compareClips` đồng ý với sai số đã báo (1,97° vs 1,96°).
- **Trung thực:** CurveCodec 2 (model học máy) không chạy được trong trình duyệt — đây là nén cổ điển, không học máy.

### 4.2 Crowd Simulation (`js/advanim-crowd.js`)
- Mass-spring multi-agent: lực mục tiêu + tách + gắn kết + căn hàng + giảm chấn + giới hạn tốc độ; bộ giải local-global (chiếu toàn cục lặp để giữ khoảng cách tối thiểu). Vẽ top-down trên canvas 2D.
- **50 agent, 5 s → 0 va chạm còn lại.** Foveated: agent ngoài vòng nhìn (bán kính 4 m) chỉ cập nhật 1/4 frame → **chỉ cập nhật 32,5% agent** (tiết kiệm 67,5% lượt cập nhật rig), vẫn 0 va chạm. Foveated subset là strict subset (32/100 agent ở 1 frame mẫu).
- Trang chạy live 50/100/200 agent, đo fps + ms/frame (CPU step) + va chạm còn lại + % agent được cập nhật, có nút Dừng.

## Kiểm chứng

### Node test — `test/test-advanced-animation.js`: **60 PASS / 0 FAIL**
Chạy: `node test/test-advanced-animation.js`. Bao phủ 9 nhóm: MM (DB, KD-tree, query < 5 ms, slide ≤ 0,02 m), text2motion (10 câu), retarget2 (map 100%, 62,8 ms, lệch 0°), warp (≤ 2 cm), inertial (ít mất đà hơn cross-fade, có số), ragdoll (chủ động hồi phục / thụ động ngã + đứng dậy), locomotion (±2 cm), compression (≥ 50% với ≤ 2° ở mức vừa), crowd (0 va chạm sau 5 s với 50 agent).

### 2 lỗi thật tìm ra và sửa khi viết test
1. **Clip RUN có discontinuity 12° ở lift-off** (bug trong `js/autogen-locomotion.js` — KHÔNG sửa được vì đó là file của builder khác / module chung): stance kết thúc ở −17,1° nhưng swing bắt đầu ở −29,28° (chân đi `speed·stanceDur = 0,36 m` trong stance nhưng sải chỉ 0,45 m; với walk thì khớp đúng nên walk liên tục). Nội suy tuyến tính qua discontinuity làm giả ~0,5 m/s slide. Cách đo của trang né nó đúng như `measureFootSlide` gốc: chỉ đo key chính giữa stance, từ giá trị key exact. **Báo lại cho parent** — cần sửa ở `legAngleAt` (swing nên bắt đầu từ góc cuối stance, không phải −amp) nếu muốn clip run sạch hoàn toàn.
2. **Sai phân trung tâm với spacing không đều:** slideFrames sau khi snap về key có spacing không đều (0,792 → 0,833 → 0,917); công thức `2·dt` giả định đều nên đo sai 0,60 m/s trên clip walk (giá trị đúng ~0). Sửa thành chia cho span thực `t[i+1]−t[i−1]`.

### Trình duyệt thật (headless Chromium + CDP, mirror local)
- Import `nhanvat2_NeckFix.glb` → rig Standard 64 (64 xương, Bone Heat, mapping 23/23) → chạy MM bằng joystick (ghi foot slide + số seam) → warping nhảy lên bệ → ragdoll đẩy + đứng dậy → crowd 100 agent (ghi fps) → nén 1 clip rồi phát lại so sánh. Ảnh chụp 390px + 1919px: 0 nút trùng/chồng.
- *(Kết quả chi tiết — chạy 2026-11-30 ~07:10 +07, driver `/tmp/advanim-browser.mjs` (Playwright + chrome-headless-shell, SwiftShader, mirror local `http://localhost:8321`, three r160 qua route-intercept vì headless shell trên VM không ra được CDN jsdelivr — trang vẫn giữ importmap CDN, máy thật/điện thoại ra CDN bình thường). **18/18 PASS, 0 console error.**)*
- Import `nhanvat2_NeckFix.glb` → **Đã rig: 64 xương · mapping 23/23 · MM DB 4460 frames**.
- MM vs SM: **16 seam · foot slide steady-state 0,0 mm ✓ · slide vùng seam 0,0 mm · jerk max 396.300 °/s³** (đường đi 6,1 s: đi 2 s → cua 90° → cua 180° → chạy 2 s → đứng 1 s). State Machine: 3 lần đổi clip, slide vùng seam 64,8 m/s.
- Text-to-Motion: “chạy nhanh về phía trước” → clip 2,00 s · 22 track · **run 4,80 m/s · hướng 0°** · đang phát.
- Retarget2: **Mixamo 22/22 khớp (100%) trong 75,0 ms · retarget clip 10 s trong 8,4 ms · lệch góc tối đa 0,00°** (cấu trúc khớp nhau nên 1:1); Standard 64 bỏ twist/ngón (44 khớp) cũng chạy xong.
- Warp nhảy lên bệ: **residual 0,003° (giới hạn 0,5°) · biến dạng đường cong gốc 130,6%** (hông nâng ~gấp đôi chiều cao nhảy gốc — báo thật, không giấu).
- Inertial Idle→Run (basic_idle → basic_run, blend 0,3 s): **Cross-fade 84,4% · Inertialization 40,1% · Dead Blending 1,5%** mất đà (handover). Dead thắng ở handover nhưng trả giá bằng gap lúc bắt đầu lớn hơn + pose jump lớn hơn — xem bảng trong trang.
- Ragdoll đẩy 2,0 rad/s, căng cơ 0,8: **nghiêng tối đa 7,0° · tự giữ thăng bằng, hồi phục sau 0,03 s · nghiêng cuối 0,0° · standing**. Thụ động (căng 0): **ngã 247,9° · đứng dậy 2,50 s** (chuỗi get-up thủ tục).
- Locomotion bậc thang 12 cm: **chân đặt lệch tối đa 0,00 cm ✓ · foot slide 3,6 mm ✓ · 5 bước** đã lên kế hoạch.
- Nén basic_run mức medium: **1,1 → 0,3 KB (giảm 72%) · sai số 0,68° ✓**; bảng 5 clip: idle 94%/0,63° · walk 82%/0,69° · run 72%/0,68° · attack 82%/0,61° · wave 75%/0,69°.
- Crowd 100 agent: **Foveated tắt: 2 fps · 1,05 ms/frame (CPU step) · va chạm còn lại 0 · cập nhật 100%**; **Foveated BẬT: 0 fps · 0,96 ms/frame · va chạm 0 · cập nhật 35,5% — tiết kiệm 64,5% lượt cập nhật rig**. Số fps hiển thị bị giới hạn bởi render 3D SwiftShader (software, 1919px), không phải bước sim (CPU step chỉ ~1 ms) — nên tiết kiệm Foveated đo bằng % lượt cập nhật mới là số có ý nghĩa, fps trước/sau ở đây là nhiễu render.
- Live MM joystick (kéo lên, 2,40 m/s): query **trung vị 2,10 ms (25 mẫu)** · clip Run 3 m/s · **foot slide: “chưa đo được — lấy mẫu ~1 fps (cần ≥ 10 fps)”** — trung thực: ở ~1 fps (SwiftShader) 2 sample liên tiếp cách nhau cả 1 chu kỳ dáng đi nên phép đo trượt chân không còn ý nghĩa; số đo thật ở 60 fps là 0,0 mm (bảng so sánh MM). Time-scale (phát clip theo tỉ lệ speed/clipSpeed) đã giảm slide live từ 720 mm → 240 mm trước khi chuyển sang báo “chưa đo được”.
- Ảnh chụp 390px + 1919px: **0 nút trùng/chồng, không tràn ngang (390px scrollW = clientW = 390)**, nhân vật + overlay xương hiện rõ trong viewport, bảng nén + canvas crowd + joystick hiển thị đầy đủ.

**4 lỗi thật tìm ra bằng browser verification và đã sửa** (lượt chạy đầu 13/17, lượt sau 18/18): (1) `synthesizeFromParams` nhận `S.clipById` (Map id→clip) thay vì `{byKind, locomotion}` → “no clip matched any step” — sửa bằng `S.clipIndex`; (2) `runRetarget2` đẩy pose trần vào `posesToClip` (cần `{t, pose}`) → `TypeError: Cannot read properties of undefined (reading '0')`; (3) `compareTransitions` trả về MẢNG rows, trang đọc `cmp.crossfade` → `reading 'velocityGap'`; `TRANSITION_PAIRS` dùng KIND nên `clipById(pair.from)` sai — sửa bằng `clipByKind` (ưu tiên `basic_<kind>` vì byKind lấy nhầm `stretch_morning` làm “idle”); (4) crowd dùng rAF — vòng render 3D SwiftShader chiếm frame nên kết quả không bao giờ hiện — chuyển sang `setInterval(33 ms)` + báo cáo theo thời gian thực 500 ms. Thêm 3 sửa nhỏ sau lượt 2: receipt text2motion thiếu speed/heading (bổ sung vào `used` trong `advanim-text2motion.js`); warp label dùng `preset.label` (preset có field `name`) → “undefined: …”; live MM time-scale + HUD chỉ đo slide khi lấy mẫu ≥ 10 fps.

## Giới hạn trung thực
- Text-to-Motion thật (VQ-VAE + Transformer, Uthana) và real-time diffusion control KHÔNG chạy được trong trình duyệt (cần model huấn luyện + GPU/WebGPU, cloud trả phí). Trang tổng hợp theo luật từ mô tả — ghi rõ trong UI + docs.
- CurveCodec 2 (model học máy nén animation) không chạy được trong trình duyệt.
- Motion Matching dùng clip procedural + clip locomotion đã dán chân + mocap đã nhập (nếu có) — chưa có database mocap lớn thật.
- Ragdoll là mô phỏng đơn giản (con lắc + PID), không phải engine vật lý đầy đủ; không va chạm, không khối lượng từng bộ phận; get-up là chuỗi thủ tục, không phải đứng dậy vật lý thật.
- Crowd là demo 2D/3D đơn giản (top-down canvas), chưa phải production (không có navmesh, không có LOD hình học thật, agent là chấm tròn).
- Clip format 7-role không có track bắp chân/cẳng tay: chân duỗi thẳng khi lên bậc; tay duỗi thẳng khi warp chạm điểm (góc khuỷu IK chỉ báo cáo, không phát được).
- Chưa thử trên điện thoại thật. Số đo tốc độ (query ms, fps crowd) đo trên máy VM (SwiftShader với trình duyệt headless).
