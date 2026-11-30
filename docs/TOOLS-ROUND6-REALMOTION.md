# RealMotion Pro — Trụ cột 5 của tools/blender-addons.html

Mô phỏng viết lại từ đầu trong trình duyệt theo danh sách tính năng công khai
của RealMotion Pro (add-on Blender trả phí, tác giả Alhassan Suabiru, v2.0.2).
**KHÔNG phải code gốc RealMotion** (code đóng/trả phí). Trang này là trụ cột
thứ 5 của `tools/blender-addons.html` — không sửa file của builder khác,
không sửa `tools/animation.html` / `js/app.js` / `js/i18n.js`, không sửa
`index.html` (trang đã có link).

## Tính năng (10 mục theo phân tích user gửi)

1. **Thư viện chuyển động (5.1)** — RealMotion thật: 450+ preset built-in +
   1.700+ mocap, lưu vào thư viện cá nhân, xem trước trước khi load (v1.56).
   Trang này **KHÔNG có thư viện thật** — dùng **81 clip procedural của repo**
   (`data/packs.json`), chia 4 thể loại: Đi/chạy & nhảy 5, Tấn công 23, Cử chỉ
   thường ngày 41, Võ thuật (wuxia) 12. Ghi rõ trong UI: "81 clip procedural
   của clone, KHÔNG phải 450+ preset / 1.700+ mocap thật".
2. **Tương thích rig (5.7)** — Auto-Rig Pro, Rigify, Mixamo, Daz (Genesis 1–9),
   Cascadeur. Retarget theo topology (vị trí xương), không theo tên. Đo: khớp
   map được, coverage, lệch góc tối đa (°). Mixamo→ARP: 39 khớp, lệch 0°;
   Daz→ARP: 64 khớp, coverage 100%, lệch 0°; Cascadeur→ARP: 64 khớp, 100%.
   Phát hiện loại rig nguồn tự động (v2.0.2): Mixamo/Daz/Cascadeur đều 100%.
3. **Dummy Character (5.2)** — 3 dummy procedural (chỉ rig + số đo, không
   mesh): ARP 82 khớp (64 deform + 18 control), Rigify 88 (55 deform + 33
   control), Mixamo 21. Áp clip lên dummy đo thời gian + lệch góc: walk lên
   Rigify map 20 khớp, coverage 90,9%, lệch 0°.
4. **Direct 3D Viewport (5.3)** — tweak / blend / reverse / smooth trực tiếp,
   không cần Graph Editor hay NLA. Mỗi thao tác đo được: tweak +10° đổi range
   đúng 10°; blend walk+run (w=0,5) trộn 5 track chung, lệch tối đa 19,26°
   mỗi phía; reverse đổi đầu/cuối (thay đổi tối đa 55,92°); smooth w3 giảm
   jerk 1,6%, w7 giảm 9,2% (clip procedural đã mịn sẵn nên mức giảm nhỏ —
   ghi rõ).
5. **Xem trước + Favourites (5.1)** — xem trước tên/thời lượng/số track trước
   khi load; Favourites lưu `localStorage` (chỉ trang này), truy cập 1 click.
6. **Tính năng nâng cao (5.4–5.6 + 5.7)**:
   - **Foot Lock (v1.55)** — khóa bàn chân trong stance (heel strike → toe-off,
     xác định từ dữ liệu track). Đo thật trên NeckFix (h=1 m): walk slide
     **375 mm → 0 mm**, gối bù tối đa 67,52°; run slide **561 mm → 0 mm**,
     gối bù 105,41°. Mô hình đo: FK 2 đốt (đùi 0,21h + cẳng 0,19h) từ track
     góc chân của clip procedural; hông dịch về trước (root motion) trong khi
     bàn chân đứng yên; hông nhún theo track hips. 1–3 frame cuối stance
     không với tới (hông nhún lên, thiếu tối đa ~3 mm) — báo trung thực.
   - **IK/FK Snapping & Baking (v1.57.7)** — IK 2 đốt giải tích (định luật
     cos) + FK kiểm chứng lại. Snap IK→FK sai số đầu mút **0 mm** (trong tầm
     với); target ngoài tầm với báo đúng (127,14 mm). Bake 24 keyframe, lệch
     đầu mút tối đa **0,09 mm**.
   - **Strip Timer** — giãn/nén keyframe trong khoảng frame. 2× trên walk:
     1,2 s → 2,2 s, hệ số đo được **2 = đúng hệ số yêu cầu**, 125 keyframe bị
     ảnh hưởng. 0,5×: 1,2 s → 0,7 s, hệ số 0,5.
   - **Retarget từ Cascadeur (v1.55)** — 3 bước: phát hiện rig nguồn (100%)
     → build bảng map (64 khớp, 100%) → retarget + bake (lệch 0°).
7. **So sánh RealMotion Pro vs Puppet Studio (5.8)** — 10 dòng: trọng tâm,
   chức năng cốt lõi, điểm mạnh, điểm yếu, mối quan hệ bổ trợ, thư viện,
   tạo rig, tinh chỉnh viewport, chống trượt chân, giá. Kết luận: **Puppet
   Studio làm rig, RealMotion Pro cho rig chuyển động**.
8. **Giá + đánh giá (5.9) — KIỂM TRA THẬT trên Superhive ngày 2026-11-30**:
   - Trang Ratings (crawl 2026-11-30 03:01 UTC): trung bình **5 sao từ 20
     đánh giá** (95% 5 sao).
   - JSON-LD Product Offer trên trang ratings: giá hiển thị **$22.75 USD**
     (Cyber Sale 35% 27/11–02/12/2026; $35 × 0,65 = $22,75). Crawl 6 ngày
     trước: $35.00. Dải $25–$45 trong kết quả tìm kiếm (chưa rõ là 2 gói nào).
   - **Số "Full $45 / sale ~$31.50 / 800+ lượt mua / 19 đánh giá" trong phân
     tích user gửi: CHƯA kiểm chứng được** — trang bán không hiện số lượt
     mua; $45 nằm trong dải $25–$45 nhưng không xác nhận là giá Full hiện
     tại; $31.50 (= $45 × 0,7) không khớp đợt sale hiện tại (35%). Trang chỉ
     ghi số đã kiểm được làm số chính, số còn lại ghi rõ "chưa kiểm chứng".
   - Tác giả: Alhassan Suabiru (xác nhận qua trả lời review). Phiên bản:
     v2.0.2; RMP v1.57.8.1 cho Blender 3.6–4.5; v1.60.1 cho Blender 5.0x.
   - Nguồn: https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-
     (+ /ratings).
9. **Trình quản lý Add-ons (mục 4)** — RealMotion Pro là add-on thứ 7 trong
   catalog (tác giả/phiên bản/giá/Blender 3.6–5.0x/thể loại animation+retarget/
   link chính thức duy nhất). Tắt RealMotion → **trụ cột 5 khóa thật**
   (1 panel khóa / 6 mở; toàn bộ nút trong trụ cột bị disable + ghi chú khóa);
   bật lại → 7/7 mở. Tìm kiếm + lọc vẫn hoạt động (tìm "realmotion" ra 1;
   lọc animation/retarget/trả phí đều gồm RealMotion). Script .py sinh ra gồm
   đủ 7 add-on (module `realmotion_pro` + URL chính thức), py_compile PASS.
10. **Pipeline hoàn chỉnh (5.10)** — 4 chặng: Meshy.ai/AccuRIG (tạo model +
    rig thô) → Puppet Studio / ARP / Rigify (tinh chỉnh rig) → RealMotion Pro
    (khoác animation: thư viện → retarget → viewport → Foot Lock → IK/FK
    bake → Strip Timer) → Blender Export → game engine (Unity/Unreal/Godot).

## File

- Mới: `js/realmotion-library.js`, `js/realmotion-viewport.js`,
  `js/realmotion-footlock.js`, `js/realmotion-ikfk.js`,
  `js/realmotion-striptimer.js`, `js/realmotion-retarget.js`,
  `js/realmotion-dummy.js`, `js/realmotion-compare.js`,
  `test/test-blender-addons-realmotion.js` (+ `.json`),
  `docs/TOOLS-ROUND6-REALMOTION.md` (file này).
- Sửa: `tools/blender-addons.html` (trụ cột 5 + title/h1/note giá + mục 4),
  `css/blender-addons.css` (`.badge-rm`, `.badge-paid`),
  `js/blender-addons.js` (import + state + handlers + driver `runRealMotion`),
  `js/addonmgr-catalog.js` (thêm RealMotion vào catalog),
  `js/addonmgr-script.js` (ghi chú add-on trả phí gồm RealMotion Pro),
  `test/test-blender-addons.js` (5 kỳ vọng đếm catalog 6 → 7 add-on — xem dưới).

## Lỗi thật tìm ra và sửa (3 lỗi, trong lúc viết module)

1. **Quy ước góc IK/FK sai (lỗi nặng)** — `rmIkSolve2Bone` dùng quy ước atan2
   (góc 0 = trục +x) trong khi `rmFkEndEffector` dùng góc 0 = trục +y → snap
   sai 848,53 mm dù IK "reachable". Sửa: IK dùng cùng quy ước FK
   (shoulder = φ − α, φ = atan2(x, y); elbow = 180° − góc trong). Sau sửa:
   snap sai số 0 mm, FK kiểm chứng đúng target, bake lệch tối đa 0,09 mm.
2. **Smooth làm jerk TĂNG** — trung bình trượt co cửa sổ ở biên tạo kink ở
   frame đầu/cuối (jerk 0,6167 → 0,7324). Sửa: làm mịn vòng tròn (wrap-around
   theo chu kỳ N = số frame, vì clip kín seam) + giữ seam tuyệt đối. Sau sửa:
   w3 giảm 1,6%, w7 giảm 9,2%.
3. **Foot Lock: stance sai chân + gối bù = 0 / toàn bộ frame không với tới**
   — (a) stance cố định u∈[0,25, 0,75] là stance của chân trái, còn chân phải
   lệch pha nửa chu kỳ (đo nhầm swing thành stance); (b) hông cố định ở 0,52h
   (gốc Hips) thay vì khớp hông chân 0,48h → chân không đủ dài với tới bàn
   chân đã khóa. Sửa: stance xác định từ dữ liệu (heel strike = x lớn nhất,
   toe-off = x nhỏ nhất); hông ở 0,48h + bob từ track hips + dịch về trước
   (root motion) trong stance; khóa cả x và y lúc heel strike. Sau sửa:
   walk 375 mm → 0 mm, gối bù 67,52°, chỉ 1 frame không với tới (thiếu 2,6 mm).
4. **IK/FK: target mặc định ngoài tầm với của tay chibi (lỗi do trang) +
   driver chờ sai mốc (lỗi do driver)** — chuỗi tay 0,15h + 0,14h của nhân
   vật cao 1 m chỉ với tới 0,29 m, nhưng target mặc định (0,2, −0,4) xa
   0,447 m → snap báo ngoài tầm với, bake lệch 219,87 mm. Sửa trang: target
   mặc định (0,1, −0,2) và bake (0,05, −0,25h) → (0,15, −0,2h), đều trong
   tầm. Sau sửa: snap sai số 0 mm, bake lệch 0,08 mm. Driver lần 2 fail
   Favourites vì chờ `hasModel` (bật sớm, trước khi bind xong) thay vì chờ
   "Nhập xong" — sửa driver chờ progress label, không sửa trang (probe xác
   nhận sau import xong mọi nút trụ cột 5 đều mở).

## Test

- Node mới: `test/test-blender-addons-realmotion.js` — **79 PASS / 0 FAIL**
  (thư viện, viewport, Foot Lock, IK/FK snap & bake — gồm chuỗi tay chibi
  h=1, Strip Timer, retarget, dummy, so sánh/giá/pipeline, manager +
  script .py py_compile).
- Node cũ: `test/test-blender-addons.js` — 146/0 sau khi cập nhật 5 kỳ vọng
  đếm catalog (6 → 7 add-on; tìm "rigify" 2 → 3 vì mô tả RealMotion có chữ
  Rigify; lọc retarget 2 → 3; trả phí 1 → 2; panel mở 6 → 7). Đây là cập
  nhật kỳ vọng theo đúng thay đổi catalog, không phải nới lỏng test.
- Toàn cây: **4.421 PASS / 0 FAIL, 50 suite** (run-all.mjs đếm 4.227/0 nhưng
  bỏ sót 3 suite basicaccurig 73+55+66=194 vì parser của nó không nhận định
  dạng summary trần `N PASS / M FAIL` — đã chạy riêng 3 suite này, đều PASS).
- Trình duyệt thật (headless Chromium, nhanvat2_NeckFix.glb, import xong
  trong 35 s): **38 PASS / 0 FAIL** — xem `~/workspace/realmotion-test/
  report.json` + screenshots (`shot-pillar5.png`, `shot-390.png`,
  `shot-1919.png`). 0 console error; 0 nút trùng (109 nút kiểm tra); không
  tràn ngang ở 390/1280/1919 px.

## Giới hạn trung thực (ghi trong trang + docs)

- Mô phỏng viết lại từ đầu theo tính năng công khai — KHÔNG phải code gốc
  RealMotion (đóng/trả phí). Thư viện clone chỉ 81 clip procedural, không
  phải 450+ preset / 1.700+ mocap thật.
- Trình duyệt không xuất FBX; clip procedural, không phải mocap thật; thời
  gian đo được là thời gian mô phỏng (ms), không phải trong Blender thật.
- Foot Lock đo trên mô hình FK 2 đốt của clip procedural (không có tiếp xúc
  đất thật); smooth giảm jerk ít vì clip procedural đã mịn sẵn.
- Chưa thử trên điện thoại thật.
