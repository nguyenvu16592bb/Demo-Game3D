# Blender Addons — Auto-Rig Pro (Full $50 mô phỏng) / Rigify / CloudRig / Puppet Studio / Trình quản lý Add-ons

Trang: `tools/blender-addons.html` + `css/blender-addons.css` + `js/blender-addons.js`
Module: `js/arp-*.js`, `js/puppet-studio.js`, `js/addonmgr-*.js`
Test: `test/test-blender-addons.js` (+ `.json`) — **146 PASS / 0 FAIL** (Node, 2026-11-30)
Trạng thái: **XONG — sẵn sàng chờ đẩy gộp** (không đẩy trong vòng này, theo quy tắc).

## 1. Trang gồm những gì

| Trụ cột | Nội dung | Panel chạy được |
|---|---|---|
| 1 — Auto-Rig Pro Full ($50) | Smart Rigging, Modular, Facial, Skinning, IK/FK + Foot Roll + 3-bone IK, Spline IK/Kilt/Wings, Secondary Controllers, Custom Rig/ChildOf/Multi-character, Remap, Export Presets | 1.1–1.10 |
| 2 — So sánh · miễn phí · quy trình | Bảng Lite vs Full (20 tính năng), so sánh 6 công cụ, 2 hướng tích hợp cloud+ARP, Rigify, CloudRig, wizard 4 bước miễn phí, advisor theo mục đích | 2.1–2.7 |
| 3 — Puppet Studio (Beta) | Puppet Rig, Non-destructive Limb Editing, Silhouette Cues, Auto Skin, thêm chi sau skin, Procedural Animation Generator, Motion Paths + pin + Onion Skin, Monitor tự sửa lỗi, Scale Visualization, Rigify Converter, Merge Skeletons, Stick to, so sánh + khi nào dùng | 3.1–3.7 |
| 4 — Trình quản lý Add-ons | Danh mục 7 add-on (thêm RealMotion Pro 2026-11-30), bật/tắt khóa panel thật, tìm kiếm + lọc, hướng dẫn cài, script .py cài trong Blender, thêm add-on của user (.zip/.py đọc bl_info), localStorage, manifest JSON | mục 4 |

## 2. Nguồn + giá (kiểm tra 2026-11-30)

- **Auto-Rig Pro**: Superhive https://superhivemarket.com/products/auto-rig-pro — **Lite $25 / Full $50** (một lần, cập nhật trọn đời; sale Black Friday 27/11/2026: Full $32.50 / Lite $16.25). v3.76, Blender 2.93–5.2, 65.000–71.000+ sales. **KHÔNG có bản miễn phí** — nhân vật demo "Mike" miễn phí để thử; các bản "free" khác là lậu (malware + vi phạm bản quyền).
- **Puppet Studio (Beta)**: Superhive https://superhivemarket.com/products/puppet-studio — **$21 (giảm từ $30)**, Gumroad https://mortus4.gumroad.com/l/puppetstudio ($30), **miễn phí trên Discord khi còn Beta**. Blender 4.2–5.2, 1400+ sales, 9 ratings. Tác giả Marcin Cieśla (Mortus).
- **Rigify**: tích hợp sẵn Blender, miễn phí — https://docs.blender.org/manual/en/4.0/addons/rigging/rigify/introduction.html
- **CloudRig**: Blender Studio, GPL, miễn phí — https://github.com/bpype/blender-studio-pipeline/blob/HEAD/docs/addons/cloudrig/introduction.md
- **AccuRIG-to-Rigify (CC Blender Tools)**: Reallusion, miễn phí — https://www.reallusion.com/auto-setup/blender/download.html
- **Mixaify-Retarget**: netherby, miễn phí (script GitHub, Blender 5+) — https://github.com/netherby/mixaify-retarget

## 3. Số đo Node (test/test-blender-addons.js — 146/0)

- Smart: 8 marker; Guess AI tin cậy trung bình **0.946**, thấp nhất **0.82** (cằm chibi); rig **64 deform + 18 control = 82 khớp**, 4 IK chain, mapping **21/23** (91,3%); build 0,87 ms; dời marker non-destructive chỉ **7 xương** đổi, rebuild 0,37 ms.
- Modular: Human **63 khớp** (ngón tay 30, ngón chân 10), Spider 49, Centaur 81, Dragon 82, Quadruped **26 khớp**; Smart KHÔNG dùng được cho quadruped (đúng tài liệu ARP).
- IK/FK: tay nắm **84,7%** / mở 6,3%; Foot Roll 50%: gót **35°** / ball 11,2° / nâng gót 0,072 m / mũi chạm đất 75%; 100%: gót 35° / ball 45° / ngón 30°; 3-bone IK chân sói: đùi −25,5°, gối 79,2°, sai số với tới **0 m**.
- Facial: 16 xương, cười 7 xương hoạt động, lệch đối xứng 0°.
- Remap: Mixamo 21 → ARP **39/64 (60,9%)** trong 74,18 ms (Node) — chưa map: clavicle + ngón tay + talus/calcaneus/ball; Rigify→ARP 64/64; Unreal→ARP 64/64; clip remap 2,25 ms, lệch góc tối đa **0°**; Quick Rig 21 → 64 deform + 18 control, 8,93 ms.
- Export: Unity FBX scale 1 (m), Unreal FBX scale **100 (cm)**, Godot glTF scale 1; Unreal đổi tên 6 xương; twist 4 → mất thể tích **1,2%** vs twist 1 → 6,2% (LBS 0 twist: 10,31% khi xoắn 90°); script Python Unity 1.533 B / 36 dòng, Unreal 1.947 B / 41 dòng, Godot 1.436 B / 35 dòng.
- Rigify: metarig Human 25 xương (+30 ngón) → deform **55** + control **33** (widget 33), 4 IK chain, Generate 0,28 ms (mô phỏng; thật mất vài giây tới 1 phút).
- Pipeline miễn phí: 4 bước, tổng chi phí **$0**, 2 bước cần Blender thật.
- Puppet: rig **63 khớp**, build 0,31 ms; đổi ngón 5→3 lệch khớp cũ **0,00 m** (57 khớp); đổi đốt đuôi 3→5 lệch 0,00 m (68 khớp); Auto Skin 0 đỉnh chưa gán; thêm cánh sau skin: weight cũ giữ nguyên; clip walk/run/dance **foot slide 0 m**, Shake 0,005 m → slide **0,0086 m** (đo được, ≤ 2×Shake); Motion Path 25 điểm / 1,127 m; monitor giãn 3× → tự sửa về 1,0×; scale 1,0 m OK (lệch 0%), 0,5 m cảnh báo lệch 50%; Rigify Converter giữ đủ **88 khớp (100%)**; Merge 2 rig → 114 khớp, 63 tên trùng đổi tên; Stick to đầu khoảng cách 0 m.
- Add-on Manager: parse bl_info .py 7,48 ms; .zip stored 0,92 ms; .zip deflate 2,8 ms; script sinh ra (3 add-on) 2.498 B / 71 dòng, **py_compile PASS**.

## 4. Số đo trình duyệt thật (Chrome 159 headless + SwiftShader, 2026-11-30, nhanvat2_NeckFix.glb)

Nhập file: thành công (52.016 tris / 39.753 verts, cao 1,00 m, rig ARP 82 khớp, mapping 21/23, 0 đỉnh chưa gán; nhập + bind ~26,4 s trên máy test).

- runAll: Smart build **0,4 ms** (tổng 1,5 ms); Modular Human 63 khớp; Quadruped 26; Facial neutral (0 xương hoạt động, lệch 0°); Foot Roll 50% đúng như Node; Remap Mixamo 39/64 (60,9%); Export Unity FBX scale 1, twist 1, mất thể tích 6,2%, script 1.533 B/36 dòng; Rigify Human 25 meta → deform 55 + control 33, Generate 0,2 ms (mô phỏng).
- Tất cả panel còn lại đều bấm được và ra kết quả: skin (0 đỉnh chưa gán), hand (mở 6,3%), footroll, ikfk, ik3, spline (75 khớp), secondary (Twist uốn 30°), apose (90°→40°), squash (thể tích giữ 1), custom (tentacle 7 khớp, JSON 119 B), shape (mirror), childof (lệch 0°), multi (2 rig), expr, look, remap-offset, quickrig (254,3 ms), litefull (20 tính năng), paths, rigify-cmp, pipe 1–4, goal-game, export-py → tải `arp-export-unity.py` **1.592 B**, **py_compile PASS**.
- Puppet (runPuppet + bấm từng nút UI): rig 63 khớp → đổi ngón còn 57, lệch 0,00 m; silhouette đùi/bàn chân đổi theo locator; Auto Skin 0 đỉnh chưa gán; thêm cánh sau skin (+5 khớp, weight giữ nguyên); 5 clip walk/run/idle/jump/dance **foot slide 0 m** (48/48/48/38/58 frame), Shake → 0,0086 m; Motion Path 25 điểm/1,127 m + pin; monitor 3× → sửa về 1,0×; scale 0%/50%; convert 88 khớp/100%; merge 114 khớp; stick 0 m; bảng so sánh 9 tiêu chí; 5 mục đích "khi nào dùng".
- Add-on Manager: 6 thẻ add-on; tìm "rigify" → **2** (Rigify + AccuRIG-to-Rigify); lọc retarget → 2; lọc miễn phí → 4; lọc không khớp → 0; script sinh ra (6 add-on đang bật) **3.306 B / 92 dòng**, có ZIP_DIR + đủ URL chính thức, **py_compile PASS** (file tải về từ trang, kiểm chứng sau khi tải); manifest JSON 1.326 B.
- Bật/tắt khóa panel thật (đã kiểm chứng từng cái):
  - Tắt ARP → **1 panel khóa / 5 mở**: trụ cột 1 + nút header Smart đều disabled, class `mgr-locked` hiện; bật lại → 0 khóa / 6 mở.
  - Tắt Puppet → trụ cột 3 khóa (nút Rig kiểu Puppet disabled); tắt Rigify → nút Generate disabled; tắt Mixaify → nút Bước 4 disabled; bật lại → mở hết.
  - Trạng thái lưu localStorage (`blender-addons-manager-v1`) — kiểm chứng: sau toggle, localStorage ghi đúng enabled true/false.
- Đọc file add-on thật trong trình duyệt (fixture zip deflate qua `DecompressionStream`): `sample-addon.zip` → **OK** (Sample Puppet Helper v2.0.1, Blender 4.2.0, 2 entries, **1.411,5 ms**); `sample-noinit.zip` → **lỗi trung thực** "thiếu __init__.py"; `.txt` → lỗi "chỉ .zip/.py"; `__init__.py` thiếu bl_info → lỗi.
- Lite-lock (scenario riêng): Lite khóa đúng Smart/Remap/Export (+ tiêu đề khóa), Full mở hết.
- **0 console error** trong mọi scenario (main, lite, shots 390, shots 1919, check-arp-lock). **0 nút trùng/chồng** (84 nút kiểm tra ở cả 3 cỡ). **Không tràn ngang** (overflowX 0) ở 390px, 1280px, 1919px. Ảnh: `/tmp/arp-test/shot-390.png`, `/tmp/arp-test/shot-1919.png` (viewport render đúng, rig overlay xương cam hiện trên model).

## 5. Lỗi thật tìm ra và sửa (trong vòng này)

1. **Header Smart button không khóa khi tắt ARP** — nút nằm ở header, ngoài khối `[data-addon="arp"]` nên `applyAddonLocks()` không chạm tới: tắt ARP thì pillar 1 khóa nhưng nút Smart trên header vẫn bấm được. Sửa: thêm `data-addon="arp"` vào chính nút header. Kiểm chứng lại bằng driver riêng: tắt ARP → Smart disabled=true, bật lại → false, 0 console error.
2. **3 kỳ vọng sai trong test (không phải lỗi module — số đo thật thắng kỳ vọng)**:
   - Đổi ngón 5→3 (1 tay): kỳ vọng 51 khớp, đo thật 57 (63 − 2 ngón × 3 đốt = 57 — kỳ vọng cũ tính nhầm cả 2 tay).
   - Shake 0,005 m: kỳ vọng slide đúng 0,01 m, đo thật 0,0086 m (lấy mẫu 24 fps không bắt đúng đỉnh sin — đúng bản chất lấy mẫu; sửa kỳ vọng thành 0 < slide ≤ 0,01).
   - Tìm "rigify": kỳ vọng 1, đo thật 2 (AccuRIG-to-Rigify cũng chứa "Rigify" trong mô tả — đúng hành vi tìm kiếm).
   Sau sửa: **146/0**.
3. **7 lỗi thật từ vòng ARP gốc** (đã sửa trước khi thêm Puppet/Manager): giá trị nắm tay, ChildOf mirror chained-replace, Rigify metarig 6→7 (thêm Basic Human + heel.L/R), ngưỡng remap đặt theo số đo thật, neck-autofix dùng fix.vertices/indices, Viewer.play cần bone OBJECTS (S.playBoneMap).

## 6. Giới hạn trung thực (ghi trong trang + docs này)

- Trang là **mô phỏng viết lại từ đầu trong trình duyệt** theo danh sách tính năng công khai — KHÔNG phải code gốc của ARP hay Puppet Studio (code đóng/trả phí, không lấy được, không được sao chép). ARP/Puppet Studio thật chạy trong Blender; mua/ủng hộ chính thức trên Superhive (link trong trang).
- Trình duyệt **KHÔNG xuất được FBX** — trang sinh script Python để chạy export thật trong Blender. Script cài add-on **KHÔNG tải add-on hộ user** (đặc biệt ARP trả phí) — user tự tải .zip chính thức, sửa đúng 1 chỗ ZIP_DIR.
- Trình quản lý Add-ons **KHÔNG tự cài được gì vào Blender thật** — cài bằng script sinh ra hoặc cài tay theo hướng dẫn; trạng thái "Đã cài" là do user tự đánh dấu (trang không kiểm tra được Blender thật); add-on của user chỉ tồn tại trong phiên, không lưu lên đâu.
- Số đo thời gian rig/clip trong trình duyệt là mô phỏng tính toán số học — **nhanh hơn rất nhiều** so với làm thật trong Blender (đặc biệt claim "rig < 3 phút" của Puppet Studio: mô phỏng build 0,31 ms, không được đọc là thời gian rig thật).
- Clip procedural (không phải mocap): Puppet generator, ARP Remap, Rigify Generate đều mô phỏng theo luật; Text-to-Motion không phải model AI thật.
- CloudRig không mô phỏng bằng code (component system quá rộng) — Rigify làm đại diện miễn phí chạy được.
- Chưa thử trên điện thoại thật (chỉ headless Chromium + SwiftShader trên VM).

## 7. File (chỉ file của trang này + 1 dòng link index.html)

- `tools/blender-addons.html` (5 trụ cột + manager — thêm trụ cột 5 RealMotion Pro 2026-11-30, xem docs/TOOLS-ROUND6-REALMOTION.md)
- `css/blender-addons.css` (+ `.badge-puppet`, `.mgr-locked`, `.addon-card`)
- `js/blender-addons.js` (Viewer + Bone Heat bind + driver `window.__blenderaddons`)
- `js/arp-smart.js`, `js/arp-modular.js`, `js/arp-ikfk.js`, `js/arp-facial.js`, `js/arp-remap.js`, `js/arp-export.js`, `js/arp-skin.js`, `js/arp-secondary.js`, `js/arp-custom.js`, `js/arp-rigify.js`, `js/arp-compare.js`, `js/arp-pipeline.js`, `js/arp-progress.js`
- `js/puppet-studio.js` (mới)
- `js/addonmgr-catalog.js`, `js/addonmgr-blinfo.js`, `js/addonmgr-script.js` (mới)
- `test/test-blender-addons.js` + `test/test-blender-addons.json` (146/0)
- `docs/TOOLS-ROUND6-BLENDER-ADDONS.md` (file này)
- `index.html`: đúng 1 dòng link tới `tools/blender-addons.html`
- Không sửa file builder khác hay file chung.

## 8. Mở rộng RealMotion Pro — trụ cột 5 (2026-11-30)

Xem chi tiết đầy đủ: `docs/TOOLS-ROUND6-REALMOTION.md`.

- Thêm trụ cột 5 RealMotion Pro (Alhassan Suabiru, v2.0.2): thư viện 81 clip
  procedural của clone (KHÔNG phải 450+ preset / 1.700+ mocap thật), Dummy
  Character (ARP 82 / Rigify 88 / Mixamo 21), viewport tweak/blend/reverse/
  smooth, Foot Lock (walk 375 mm → 0 mm, run 561 mm → 0 mm), IK/FK snap &
  bake (sai số 0 mm), Strip Timer (hệ số đo đúng), retarget ARP/Rigify/
  Mixamo/Daz/Cascadeur (lệch 0°), so sánh vs Puppet Studio, giá kiểm tra thật
  Superhive 2026-11-30 ($22.75 sale 35% / gốc $35, 5 sao từ 20 đánh giá;
  "800+ lượt mua" CHƯA kiểm chứng), pipeline 4 chặng.
- Trình quản lý Add-ons: catalog 6 → 7 add-on; tắt RealMotion khóa thật
  trụ cột 5 (1 panel khóa / 6 mở); script .py gồm đủ 7 add-on.
- Test mới `test/test-blender-addons-realmotion.js`: 79/0. Test cũ
  `test/test-blender-addons.js` giữ 146/0 (5 kỳ vọng đếm catalog cập nhật
  6 → 7 add-on). Toàn cây: 4.421/0 (50 suite). Trình duyệt thật: 38/0.
- 3 lỗi thật tìm ra và sửa trong lúc viết module: quy ước góc IK/FK sai
  (snap lệch 848,53 mm → 0 mm), smooth làm jerk tăng (co cửa sổ ở biên →
  làm mịn vòng tròn), Foot Lock stance sai chân + hông sai cao độ (gối bù 0°
  + toàn bộ frame không với tới → walk 375 mm → 0 mm, gối bù 67,52°).

## 9. Thiết kế lại bố cục (2026-11-30) — dashboard 3 cột

- Bố cục mới theo mockup user gửi: desktop ≥1400px grid 3 cột (trái: Edition
  Bar + viewer + player + So sánh nhanh; giữa: trụ cột 1 ARP 1.1–1.10;
  phải: trụ cột 2 So sánh + trụ cột 3 Puppet + trụ cột 5 RealMotion + trụ
  cột 4 Trình quản lý Add-ons — đủ 5 trụ, không giấu trụ nào). 768–1399px:
  2 cột, viewer chiếm trọn hàng trên (16/9), panel xếp 2 cột dưới. ≤767px:
  1 cột xếp chồng, viewer trong luồng sau header. Bỏ cap 1400px (trang
  width 100%), viewer dùng aspect-ratio 4/3 (16/9 ở 2 cột) thay cho height
  cố định 420px, bỏ sticky (viewer không đè panel nào). Header gọn lại ở
  mobile (390px: 246px → 174px).
- Chỉ sửa `tools/blender-addons.html` + `css/blender-addons.css` (thêm class
  `ba-page` cho body để scope CSS header). KHÔNG sửa file JS nào (JS chỉ
  dùng getElementById / querySelectorAll document-wide nên đổi thứ tự DOM
  không ảnh hưởng); mọi id/handler/nút giữ nguyên, không xóa nút nào.
- Kiểm chứng trình duyệt thật (headless Chromium, driver ở
  `~/workspace/blender-addons-redesign-test/driver.mjs`): **35/35 PASS** ở
  390/768/1280/1919 — 0 tràn ngang, 0 nút chồng trong 109 nút (kiểm toàn
  tài liệu, kể cả nút disabled), 5 trụ + edition + viewport đúng ×1, viewer
  trong luồng + canvas lấp đầy, 0 console error. Import thật
  nhanvat2_NeckFix.glb ở 1280px: 52.016 tris / 39.753 verts, cao 1,00 m,
  canvas 1254×705. Test Node giữ nguyên: 146/0 + 79/0.
- Baseline trang cũ (đo trước khi sửa, 27/27 PASS về cấu trúc nhưng bố cục
  chưa giống dashboard): 2 cột, cột panel phải cao ~9.000px trong khi viewer
  chỉ 633×420; header 390px cao 246px (~29% màn hình); viewer cao cố định
  320px ở mobile (aspect 2,33, rất bẹt).
- Lỗi thật tìm ra khi kiểm chứng: (1) driver lần đầu timeout vì route
  intercept CDN thiếu `.split('/').pop()` nên `three.module.js` +
  `GLTFExporter.js` bị abort — đã sửa driver, không phải lỗi trang;
  (2) **note đầu trang bị hỏng chữ trong file local**: cuối note ghi
  "theo hư/div>" thay vì "theo hướng dẫn.</div>" — đã sửa; bản trên GitHub
  (commit c08a2a39) vẫn đúng, nên lần đẩy tới PHẢI gồm file này nếu không
  sẽ đẩy bản hỏng lên thay bản đúng. Đã quét các file tools/*.html khác,
  không còn chỗ hỏng tương tự.
- Ảnh mockup user gửi là do Gemini tạo, KHÔNG phải chụp trang thật. Đã grep
  từng chuỗi trong html/css/js của trang: **KHÔNG tồn tại trong code**
  (0 kết quả, không sửa gì): "Gratvite Fioe Rig", nhãn "ACTIVE", "Quick
  Comparison", "ARP Edition Bar", "Comparison & Free", "Goal Selector",
  "4-Step Pipeline", số mục nhảy 2.1/2.2 rồi 2.4–2.7 (code có đủ 2.3 "Hai
  hướng tích hợp cloud + ARP"), "2. Puppet Studio Beta" (code là "Trụ cột 3
  — Puppet Studio (Beta)"). **Có thật trong code, giữ nguyên:** "Kilt"
  (1.6 Spline IK · Kilt · Wings + checkbox Modular), "Smart Rig (ARP Full)",
  đủ 5 trụ cột 1–5. Bản làm lại lấy đúng ý đồ dashboard 3 cột trong mockup
  với chữ thật trong code.
- Giới hạn: trang 1 cột ở 390px rất dài (~18.800px full-page, 5 trụ cột
  chiếm phần lớn) — xem hết được bằng cuộn trang; cột giữa ngắn hơn 2 cột
  bên nên có khoảng trống dưới panel ARP ở desktop (cố ý, align-items:
  start); viewer ở 1280px cao 707px (16/9 toàn hàng) nên phải cuộn mới tới
  panel; chỉ kiểm chứng bằng headless Chromium, chưa thử điện thoại thật.

## 10. Viết lại cho chạy thật trên nhân vật (2026-11-30) — Giai đoạn 1 đo + Giai đoạn 2 viết lại

File nhân vật: `nhanvat2_1_mixamo_202228-28230600.fbx` (user gửi 30-11-2026,
4.727.888 B, FBX binary 7700) — **KHÔNG phải mesh-only**: chứa sẵn bộ xương
Mixamo (41 khớp, 34 khớp trong skin), 47.000 tris · 141.000 verts · cao 1,80 m.
Chứng cứ đo: `~/workspace/blender-addons-functional-test/phase1-report.json`,
`probe3..probe5d` (headless Chromium, server local, three CDN chặn về module
three local; màn 1280×900 / 1024×768; 0 console error mọi lần chạy).

### 10.1 Trước khi viết lại — Giai đoạn 1 (đo thật, 30-11-2026)

- Nhập FBX thành công (47.000 tris · 141.000 verts · 1,80 m, 4,7 s) NHƯNG
  cổng kiểm cổ (neck gate) HỦY pipeline rig: "Cổ không sửa được: Sau khi sửa
  vẫn chưa đủ đỉnh: điểm thấp nhất 38 (cần >= 50)" — `hasModel=true,
  hasArpRig=false`. Nguyên nhân gốc: `checkNeckHeadGeometry` dùng bán kính
  cố định 0,05 m trong khi hình học sửa cổ xây theo tỉ lệ chiều cao H (trụ
  0,045H, bi 0,035H) — với H=1,8 m, hình sửa ở 0,081/0,063 m, nằm NGOÀI bán
  kính kiểm, nên `computeNeckAutofix` đo minCount 38 < 50 và từ chối;
  `importAndRig` dừng ngay trước khi tạo rig, Bone Heat, bind,
  `enableAfterImport()`.
- Sau nhập lỗi: **65/88 tính năng vẫn KHÓA** (toàn bộ Modular, Facial,
  Skinning, IK/FK, Spline, Secondary, Custom, Rigify, Pipeline, Puppet,
  RealMotion). 22 nút bấm được chỉ tính số/chữ hoặc tải script: Smart =
  chỉ số marker (8 marker, tin cậy 0,946, "64 deform + 18 controls" là
  CHỮ — không tạo xương); Remap = chỉ số (39/64 map, 60,9%); Export =
  chỉ số + tải script Python; Compare/Paths/Goals = chữ gợi ý.
- Phát clip walk: pixel-diff **0%** (không phát gì — không có rig, boneMap
  rỗng). Nút Dừng **LÀM HỎNG tư thế nghỉ Mixamo**: pixel-diff 6,81% sau
  Dừng — `Viewer.resetPose()` zero mọi góc xoay xương, trong khi xương
  Mixamo có góc nghỉ khác 0.
- Export GLB (nút header): tải được, 43 node, 1 mesh, 1 skin, **0
  animation** (export không truyền animation nào).

### 10.2 Sau khi viết lại — số đo thật (probe3 / probe4b / probe5a / probe5b / probe5c / probe5d)

| Tính năng | Trước | Sau (đo thật) |
|---|---|---|
| Nhập FBX user | Có mesh, rig bị hủy ở cổng cổ | Rig Mixamo sẵn dùng luôn: `rigMode='existing'`, 41 khớp, `unweighted: 0` (10,4 s); mesh-only: cổng cổ KHÔNG còn chặn (cảnh báo rồi tiếp tục) |
| Smart Rig | Chỉ chữ "64+18" | Rig thật 64 deform + 18 control = 82 khớp, Bone Heat + bind thật, mapping **23/23** (trước 21/23), 0 đỉnh chưa gán trên mesh thật 141k verts, ~70–118 s |
| Phát clip | 0% (không phát) | Walk trên rig Mixamo: pixel-diff **5,86%**, chân di chuyển 7 px; Run trên rig ARP: **6,4%**, chân 43,4 px; Puppet walk: **2,88%**, chân 15,6 px |
| Dừng → tư thế nghỉ | Hỏng 6,81% | **0%** — `resetPose()` khôi phục tư thế nghỉ thật (snapshot position+quaternion) |
| Chọn xương bằng click viewport | Không | Click thật bằng chuột: chọn `mixamorigLeftArm`, nhãn hiện tên; FK driver xoay z=45°: diff 1,62%; thanh trượt FK: 1,54%; nút Reset FK: **0%** (trước 26,93%) |
| Xem skin weights | 0% | **6,11%** (tô màu đỉnh theo trọng số xương đã chọn, xanh→đỏ); tắt: 0% |
| Puppet Rig | Chỉ chữ | Rebuild thật 63 khớp, **mapping 20/23** (trước 2/23), 0 đỉnh chưa gán, ~144–260 s |
| Puppet Motion Path | Không có | Đường thật của bàn chân: 48 điểm lấy mẫu trên rig, dài **1,90 m**, đường xanh lá vẽ trên viewport, diff 2,46% |
| RealMotion áp clip | Chỉ dummy không mesh | Áp `basic_walk` lên rig ARP: **5/5 track map**, phát thật |
| RealMotion Foot Lock | Chỉ số mô phỏng (375→0 mm) | Đo thật trên rig: slide **236 mm → 0 mm** (dự đoán 0 mm), 13/48 frame stance, gối bù tối đa 0,2° |
| RealMotion IK/FK snap | Chỉ số mô phỏng | Sai số đầu tay thật **108 mm → 0 mm** (solver IK 2 xương 3D); Bake: độ lệch tối đa **0,00 mm** |
| Export GLB | 0 animation | **1 animation "basic_walk", 5 track**, 43 node, 1 mesh, 1 skin 34 khớp, 11.996.600 B — kể cả khi chỉ chọn clip trong dropdown mà chưa bấm Phát (trước: 0 animation) |
| Bố cục 390/768/1919 | — | Giữ nguyên 3 cột redesign: 0 tràn ngang, 0 nút chồng (kiểm 110–113 nút), 0 console error |

### 10.3 Lỗi thật tìm ra khi viết lại (đã sửa, có test hồi quy)

1. **Bán kính kiểm cổ cố định 0,05 m** (`js/rig.js`): đổi sang `0,05 × H`
   — khôi phục bất biến "hình sửa nằm trong bán kính kiểm" ở mọi chiều cao
   (H=1,0 giữ nguyên 0,05 m như cũ). Test hồi quy H=1,8 trong
   `test-blender-addons-real.js`.
2. **`resetPose()` zero góc xoay** (`js/viewer.js`): giờ khôi phục snapshot
   tư thế nghỉ thật; `play()`/`tick()` áp track dạng DELTA trên `baseRot`
   (rig tạo mới baseRot=0 nên hành vi cũ không đổi). Thêm `snapshotRestPose`,
   `pickJoint` (raycast dot overlay), `highlightJoint`, `addMarker`,
   `showPath`.
3. **FK đặt góc TUYỆT ĐỐI** (`js/blender-addons.js`): thanh trượt giờ là
   DELTA so với tư thế nghỉ (xương Mixamo có góc nghỉ ~26°); nút Reset gọi
   `viewer.resetPose()` thay vì chỉ zero thanh trượt.
4. **Puppet rig PHẲNG**: `buildPuppetRig` không có trường `parent` → mọi
   khớp parent=null. Thêm bản đồ `PUPPET_PARENT` (ngón → bàn tay/đốt trước,
   đuôi, cột sống/cổ/đầu); sửa fallback loại chân sai `'humanoid'` →
   `'legHuman'`.
5. **Foot Lock sai chỉ số thời gian** (`js/ba-real.js`): bản đầu lập chỉ mục
   quỹ đạo 48 mẫu bằng chỉ số keyframe 29 của track → khóa sai thời điểm,
   slide 236→276 mm (tệ hơn). Sửa bằng nội suy theo thời gian +
   khoảng stance theo THỜI GIAN + track hiệu chỉnh xây trên hợp thời gian
   (key gốc + biên stance + biên fade). Lần 2: đo lại bằng `detectStance`
   mới trên clip đã khóa nhặt thêm frame chuyển tiếp → 187 mm ảo; sửa bằng
   đo lại trên ĐÚNG frame stance gốc (`measureFootSlide(traj, stanceFrames)`).
   Kết quả cuối: **236→0 mm**.
6. **IK 2 xương 2D sai với tay xòe ngang** (`js/ba-real.js`): solver mặt
   phẳng dọc bỏ qua độ xòe ngang ~24° → sai số 108 mm. Thêm
   `solveTwoBoneIK3D` (xoay vai quanh pháp tuyến mặt phẳng cong, rồi xoay
   khuỷu quanh trục tính SAU khi xoay vai) — sai số 0,00 mm (Node + trình
   duyệt thật).
7. **autoMap không biết tên Puppet/ARP** (`js/mapping.js`): Puppet 2/23,
   ARP 21/23. Thêm alias chữ thường (`spine1`, `neck`, `hand_L`,
   `shoulder_L` = cánh tay trên, `hip_L` = đùi, `knee_L` = cẳng chân,
   `forearm_l`…) — Puppet **20/23**, ARP **23/23**, standard64 23/23,
   Mixamo21 19/23 (không đổi). Lần thử đầu (khớp không phân biệt hoa/thường)
   làm rớt standard64 xuống 21/23 (toe mơ hồ) — đã hoàn lại, dùng alias
   tường minh phân biệt hoa/thường.
8. **Weight view không hiện màu**: `paintWeights` đặt `vertexColors=true`
   mà không `material.needsUpdate=true` → three.js giữ shader cũ. Sửa ở
   cả `paintWeights` và `clearWeightView` (0% → 6,11%).
9. **Export GLB 0 animation**: `exportGLBWithClip` chỉ dùng `S.clip`
   (chỉ có khi đã bấm Phát). Thêm fallback `selectedClipFromDropdown()` —
   xuất đúng clip đang chọn trong dropdown; báo rõ khi không có clip nào.

### 10.4 File đổi (chưa đẩy — theo yêu cầu user)

- `js/rig.js` — bán kính kiểm cổ `0,05 × H`.
- `js/viewer.js` — snapshot tư thế nghỉ, resetPose thật, play dạng delta,
  pickJoint/highlightJoint, marker, path. (Engine dùng chung — đổi tương
  thích ngược.)
- `js/ba-real.js` (MỚI, thuần — không THREE/DOM, test được bằng Node) —
  `poseAtTime`, `proceduralToAnimationData`, `solveTwoBoneIK2D/3D`,
  `detectStance`, `measureFootSlide`, `buildFootLockCorrection`,
  `remapClipKeys`, `sampleTrajectoryAt`.
- `js/blender-addons.js` — viết lại handler: nhập (dùng rig sẵn / mesh-only
  không chặn), `rebuildRig` (arp/puppet/rigify), `activateRig`,
  `playClipOnRig`, `sampleBoneTrajectories`, `paintWeights`,
  `selectBone`/`fkRotateSelected`, `exportGLBWithClip`; trụ cột 1 (1.1–1.10),
  2.4 Rigify, 3 Puppet, 5 RealMotion. Panel FK mới trong
  `tools/blender-addons.html` (`#ba-panel-fk`: tên xương + 3 thanh trượt +
  Reset + Weight + Overlay). Manager (trụ 4) giữ nguyên — đã chạy thật.
- `js/mapping.js` — alias Puppet/ARP.
- `test/test-blender-addons-real.js` (MỚI) — **57 PASS / 0 FAIL**.

### 10.5 Test

- `test-blender-addons.js` **146/0**, `test-blender-addons-realmotion.js`
  **79/0**, `test-blender-addons-real.js` **57/0** (mới). **Full suite
  (run-full-suite.sh, 2026-11-30 ~07:35): 4.487 PASS / 0 FAIL, 51 suite**
  (trước vòng này: 4.421/0, 50 suite; +57 test mới + 9 test hồi quy cổ
  H=1,8 trong test-neck-autofix 16→25).
- 10 suite bị ảnh hưởng bởi sửa autoMap chạy lại sau sửa: 0 FAIL
  (test-animation-recheck 86/0, test-accurig 34/0, test-basicaccurig 73/0,
  test-basicaccurig-advanced 55/0, test-basicaccurig-max 66/0,
  test-testrig 38/0, test-testrig-3dlabtools 35/0, test-blender-addons 146/0,
  test-blender-addons-realmotion 79/0, test-blender-addons-real 55/0 lúc đó).

### 10.6 Giới hạn còn lại (trung thực)

- **Trình duyệt headless trên VM này chết 3 lần** (probe4b, probe5b, probe5c)
  giữa chừng khi chạy 2 lần Bone Heat liên tiếp trên mesh 141k verts trong
  cùng 1 phiên + có driver khác chạy song song (RAM ~7,9 GB, lúc chết chỉ
  còn ~1 GB trống) — lỗi môi trường kiểm thử, KHÔNG phải lỗi trang: mỗi
  bước chết đều chạy lại được ở phiên mới (Puppet ở probe5c, export ở
  probe5d). Trên điện thoại thật của user mỗi lần chỉ làm 1 việc nên không
  gặp tình trạng này — vẫn cần user thử thật trên điện thoại để xác nhận.
- Puppet mapping 20/23 (thiếu upperChest, shoulderL, shoulderR — Puppet
  không có xương đòn/ngực trên, đúng thiết kế Puppet).
- Mixamo21 mapping 19/23, 2 High — xương Mixamo thiếu ngực trên/đòn, đúng
  giới hạn file gốc.
- IK chân 3 xương (1.5) vẫn dùng solver 2D — mục tiêu nằm trong mặt phẳng
  dọc, chân gần thẳng đứng nên đủ chính xác; chưa đo sai số thật trên rig.
- Facial: Standard 64/Mixamo KHÔNG có xương mặt (mày/mí/môi/má/hàm) nên
  chớp mắt/mím môi là không thể trên các rig này — chỉ xoay được xương
  đầu/cổ theo giá trị hàm.
- Modular Quadruped từ chối đúng (mesh 2 chân không bind được rig 4 chân);
  Kilt/Wing chỉ là định nghĩa.
- Xuất FBX vẫn KHÔNG làm được trong trình duyệt — GLB rồi mở bằng Blender
  để xuất FBX; nút FBX trong trang báo rõ lý do.
- Chưa thử trên điện thoại thật.
