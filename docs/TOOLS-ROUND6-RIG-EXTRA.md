# Rig Extra — Bộ rig bổ sung (Round 6, 2026-11-29)

Panel **"Rig nâng cao"** trong tab Rig của `tools/animation.html`. 10 tính năng
mới, mỗi tính năng 1 module pure trong `js/rig-*.js` + 1 test chung
`test/test-rig-extra.js` (**77 PASS / 0 FAIL**). Không sửa file của
BasicRig / Auto Gen Suite / video-mocap Auto Gen / Auto Rig / AccuRIG;
chỉ nối dây tối thiểu vào `tools/animation.html`, `js/app.js`
(vùng `// === RIG EXTRA ===`), `js/i18n.js` (key `rigx*` VI+EN).

## 1. IK/FK + Control rig — `js/rig-ik.js`, `js/rig-control.js`

- **IK 2 xương** (giải tích, luật cos): tay/chân (Standard 64, Basic 35,
  Mixamo). Pole target cho khuỷu/gối (khuỷu ra sau, gối ra trước).
  Đầu chi chạm đúng mục tiêu < 1 mm khi trong tầm với; ngoài tầm thì
  kẹp tại tầm với tối đa và báo `reachable: false`.
- **FK→IK giữ nguyên tư thế**: pole lấy từ hướng gập hiện tại nên đầu
  chi giữ nguyên vị trí (sai số < 1 mm) và lệch góc < 0,5°.
- **Control rig**: Master (dời toàn thân), COG (dời thân trên, chân
  đứng yên), 4 handle IK, Đầu. **Foot roll** 0→1: gót 0–30°, bàn
  0–45°, mũi 0–30°.
- **Kéo handle IK bằng chuột**: bấm "Kéo handle IK", bấm vào chấm cuối
  chi rồi kéo (kéo trên mặt phẳng vuông góc camera). Orbit tắt trong
  lúc kéo, bật lại khi tắt chế độ.
- Giới hạn: IK 2 xương giải tích, không phải IK đầy đủ của Blender
  (không stretch, không giới hạn xoay).

## 2. Rig 4 chân — `js/rig-quadruped.js`

- Nhận diện dáng 4 chân từ bbox mesh: dài/cao > 1,2, hoặc > 1,1 kèm
  4/4 cụm chân gần mặt đất. Nút "Tạo rig 4 chân" chỉ bật khi phát
  hiện đúng dáng (soidown: dài 1,000 m / cao 0,813 m = tỉ lệ 1,23;
  nv2: 0,749 → không phải 4 chân).
- Rig 26 khớp: cột sống ngang (Pelvis → Spine01 → Spine02 → Chest),
  đầu + đuôi 3 đốt, 4 chân × 3 đoạn (trên/dưới/bàn chân). Mapping
  23 vai trò: chân trước = tay, chân sau = chân, ngón chân = null
  (21/23).
- Giới hạn: chỉ dáng sói/chó 4 chân đứng, không cho chim/rắn.

## 3. Chuẩn hoá T-pose / A-pose + chiều cao — `js/rig-normalize.js`

- Đo góc cánh tay so với phương thẳng đứng (buông ≈ 17° trên rig
  Standard 64, T-pose 90°, A-pose 45°); xoay cả chuỗi cánh tay quanh
  vai trong mặt phẳng trán. Sau chuẩn hoá: 90° ± 2° / 45° ± 2°.
- Chuẩn hoá chiều cao 1,0 m: scale khớp + scale mesh + scale vị trí
  đã lấy mẫu, báo hệ số scale trước → sau.

## 4. Xuất script Blender (.py) — `js/rig-blender-export.js`

- Tải 2 file: `rig_blender.py` (tạo armature, đủ 64 lệnh xương cho
  Standard 64 / 26 cho 4 chân, chuyển Y-up → Z-up) + `rig_weights.json`
  (vertex groups, trọng số > 0,001). Script đọc JSON cùng thư mục,
  gắn Armature modifier; không có JSON thì vẫn tạo đủ xương và hướng
  dẫn bind bằng Ctrl+P → Automatic Weights.
- Kiểm chứng: script tạo ra pass `python3 -m py_compile`. **Không có
  Blender trên máy này nên chưa kiểm chứng xuất FBX thật** — các bước
  dùng trong Blender ghi trong `blenderUsageSteps()` và hiển thị sau
  khi xuất. Đây là cầu nối cho giới hạn "trình duyệt không xuất FBX".

## 5. Mirror khớp + trọng số — `js/rig-mirror.js`

- Mặt phẳng giữa x = x0 từ bbox khớp; từ chối khi không có khớp
  trái/phải hoặc bề rộng x = 0 (báo rõ lý do).
- Mirror khớp L→R: phía phải thành ảnh gương đúng của phía trái
  (sai lệch tối đa 0,02 m → ~0 trên rig thử).
- Mirror trọng số L→R (chỉ sao chép trái → phải, không sao chép
  ngược): bất đối xứng trung bình giảm (thử nghiệm 0,2 → 0).
  Với skin đã bind thật (Auto Rig) thì ghi lại vào SkinnedMesh;
  với rig ảo thì đo + mirror trên mẫu 4.000 đỉnh và báo rõ.

## 6. Thư viện tư thế — `js/rig-poses.js`

- 16 preset sẵn: T-pose, A-pose, Rest + 14 tư thế Test Rig
  (Raise Arms, Arms Forward, Bend Elbows, Wrist Flex, Finger Curl,
  Finger Spread, Hip Flex, Knee Bend, Ankle Flex, Ball/Toe Bend,
  Legs Apart, Combined Crouch, Combined Reach). Áp bằng FK thật
  (quaternion, khớp con xoay theo khớp cha).
- Lưu tư thế: preset góc (localStorage `demo3d.rig-poses-v1`) và
  snapshot vị trí khớp hiện tại (`demo3d.rig-pose-snapshots-v1`).

## 7. Preset xương mở rộng — `js/rig-presets-extra.js`

- Mixamo 22, Unity Humanoid, Rigify meta-rig, Chibi 21, Quadruped 26
  (không sửa `js/skeleton-presets.js`).
- "Đổi tên xương theo chuẩn": qua 23 vai trò + khớp tên trực tiếp;
  báo bảng cũ → mới + số không map được + trùng tên. Mixamo 22/22
  map được sang Mixamo 22; sang Chibi 21 có 1 trùng tên
  (Spine1/Spine2 → Spine1, giữ nguyên Spine2).

## 8. Kiểm tra sức khoẻ rig — `js/rig-health.js`

- Chẩn đoán: xương 0 độ dài, parent rời rạc, 2 khớp trùng vị trí,
  trái/phải lệch > 10%, **gối lệch tâm** (lệch khỏi đường hông–cổ
  chân > 5% độ dài chân — đúng lỗi thật của 3DLabTools), thiếu
  twist, xương quá dài, nhiều root. Điểm 100 trừ phạt
  (High 15 / Medium 7 / Low 3) — chỉ số tham khảo, KHÔNG phải điểm
  Test Rig.
- "Tự sửa" cho lỗi sửa được: gắn lại parent gần nhất, nudge khớp
  trùng 5 mm, cân 2 bên về độ dài trung bình, chiếu gối về đường
  hông–cổ chân; báo trước → sau từng lỗi. Rig Standard 64 gốc có
  sẵn 2 lỗi (Root→Pelvis 0 độ dài — tính chất có sẵn, xem
  docs/TOOLS-ROUND6-PACKS-12.md).

## 9. Xương lò xo — `js/rig-spring.js`

- Thêm chuỗi lò xo 3 đốt tại Head (tóc đuôi ngựa) hoặc Chest (áo
  choàng); mô phỏng verlet (trọng lực + giảm chấn + độ cứng, ràng
  buộc khoảng cách). "Xem trước đu đưa" chạy dao động thử
  0,1 m / 2 Hz và báo đu đưa tối đa (mỏng 0,08 m / lỏng 0,21 m
  trong test). Giới hạn: mô phỏng đơn giản, không va chạm, không
  phải mô phỏng vải/tóc thật.

## 10. Root motion — `js/rig-rootmotion.js`

- Trích từ track dịch chuyển hips/root (đơn vị m): tổng quãng đường,
  tịnh tiến, hướng, tốc độ TB. Clip không có track root thì báo
  "không đo được" (không bịa số).
- Checkbox "Root motion khi phát clip": tắt = phát bản bake tại chỗ
  (track root x/z về 0), bật = phát bản gốc.

## Thanh loading (riêng của panel, không dùng js/progress-bar.js)

Mỗi thao tác dài (Blender, mirror trọng số) hiện bar 0–100% + tên
bước + % + thời gian đã chạy; ETA chỉ hiện khi đo được (không bịa).
Nút Hủy luôn ẩn vì các thao tác đều ngắn + đồng bộ — không có gì
để hủy giữa chừng.

## Kiểm chứng

- `node test/test-rig-extra.js`: **88 PASS / 0 FAIL** (×2; 77 ban đầu + 11
  check hồi quy cho 4 lỗi dưới đây).
- Trình duyệt thật (headless Chromium + CDP, mirror local, /tmp/rigextra-shots/report.json):
  - A — nhanvat2_NeckFix.glb → rig Standard 64 → IK armR (sai số 0,0000 m,
    lệch góc 0,00°) → kéo handle tay phải 0,379 m → chuẩn hoá T-pose
    (trái 17,1° → 90,0°, phải 72,1° → 90,0°) → sức khoẻ 78/100 → tự sửa
    2 lỗi → 100/100 → mirror khớp 27 cặp 0,2125 m → 0,000000 m →
    đổi tên Rigify 23/64, 0 trùng → lò xo tại head, đu đưa tối đa
    15,9 cm (39,1°) → xuất rig_blender.py (67 xương: 64 + 3 lò xo,
    `py_compile` OK) + rig_weights.json → root motion: clip procedural
    không có root motion (báo đúng, không bịa số).
  - B — soidown_NeckFix_v3_Rigged.glb: nút rig 4 chân bật
    ("body length 1.23x height, 4/4 leg quadrants") → rig 4 chân
    26 khớp, profile quadruped.
  - Không trùng nút: 21 nút đo được ở 1919px và 390px, **0 chồng lấn**,
    không tràn ngang ở 390px (scrollW = 390). 0 lỗi console.
- `node --check` sạch cho 11 module + `js/app.js` + `js/i18n.js`.
- Toàn bộ suite (chạy lại 2026-11-29 ~23:0x, sau khi sửa i18n):
  **3.239 PASS / 0 FAIL, 40 suite** — gồm test-rig-extra 88/0,
  test-i18n 48/0, test-basicrig 90/0, test-autogen-suite 83/0,
  test-videomocap-autogen 52/0. Cây xanh hoàn toàn.
- Chưa thử trên điện thoại thật.

## Sửa lỗi tìm được khi kiểm chứng trình duyệt (2026-11-29 ~22:5x)

1. **Nút "Tạo rig 4 chân" không bao giờ bật sau khi import** — `syncRigExtraButtons()`
   chỉ được gọi lúc init và khi bấm tab Rig, không gọi sau import. Sửa:
   gọi `syncRigExtraButtons()` cuối `onImportFile()` trong `js/app.js`
   (1 dòng) + expose `quadDetect` trên `window.__rigExtra` để test.
2. **Kéo handle IK bỏ rơi ngón tay + twist** — `applyIKToJoints()` chỉ
   dời 2 khớp mid/end, ngón tay ở lại vị trí cũ → health báo xương ngón
   ảo 0,38–0,41 m. Sửa (`js/rig-ik.js`): mỗi khớp ngoài chuỗi dời theo
   delta của tổ tiên chuỗi gần nhất (ngón theo tay, twist theo đốt tay/
   chân). Test hồi quy: đoạn tay→ngón và cẳng tay→twist giữ nguyên
   10⁻⁹ m sau khi kéo.
3. **Chuẩn hoá T-pose xoay sai hướng sau khi kéo IK** — đo góc 3D từ
   hướng xuống nhưng chỉ xoay trong mặt phẳng trán với dấu cố định theo
   bên; tay đã kéo vừa chéo ra trước vừa vượt đường giữa → phải 78,0°
   → 70,2° (đi ngược). Sửa (`js/rig-normalize.js`): đo góc có dấu
   trong mặt phẳng trán φ = atan2(dx, −dy), xoay đúng (φ_mục tiêu − φ)
   → cả 2 tay về đúng 90,0°. Test hồi quy: tay chéo trước + vượt giữa
   → 90° ± 2°.
4. **"Tự sửa" sức khoẻ làm điểm tụt (36 → 23)** — sửa bất đối xứng chỉ
   dời bên ngắn về độ dài trung bình (không cân bằng 2 bên) và dời khớp
   không kèm con → sinh lỗi mới ở khớp con. Sửa (`js/rig-health.js`):
   cân CẢ 2 bên về trung bình + mọi lần dời đều kèm cả subtree;
   ngoại lệ duy nhất là sửa gối lệch tâm — chỉ dời khớp gối, vì cổ
   chân là mốc đo (kéo theo subtree sẽ dời luôn đường hông–cổ chân).
   Sau sửa: health 78 → 100/100, không sinh lỗi mới. Test hồi quy:
   bất đối xứng tiêm vào biến mất sau fix, điểm tăng, đoạn khớp con
   giữ nguyên.
5. **Chọn anchor lò xo chết sau khi đổi tên xương** — option tĩnh
   `Head`/`Chest` không còn tồn tại sau rename Rigify (`head`) → thêm
   lò xo lỗi "anchor not found", status không đổi. Sửa (`js/app.js`):
   `refreshRigxSpringAnchor()` dựng lại option từ tên khớp hiện tại
   (giữ lựa chọn cũ nếu tên còn, khớp không phân biệt hoa/thường),
   gọi sau rename + khi mở tab Rig + lúc init. Sau sửa: anchor tự
   theo thành `head`, thêm 3 xương lò xo thành công.
6. **Literal tiếng Việt hard-code trong `refreshRigxSpringAnchor()`**
   (2026-11-29 ~23:0x, lỗi duy nhất làm đỏ `test-i18n.js`):
   `<option value="Head">Tóc đuôi ngựa (Head)...` trong `js/app.js`.
   Sửa: dùng key dictionary đã có `rigxSpringHead` / `rigxSpringChest`
   qua `t(lang(), key)` (không thêm key mới). `test-i18n.js`:
   47/1 → **48/0**.
