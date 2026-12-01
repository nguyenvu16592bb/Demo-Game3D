# Basic AccuRIG — Kiểm thử + sửa biến dạng (docs/BASICACCURIG-DEFORM.md)

Vòng sửa 2026-12-01: kiểm thử trang `tools/basicaccurig.html` thật kỹ, sửa hết lỗi
biến dạng nhân vật và các lỗi liên quan. Chạy trong trình duyệt theo luật đo được —
KHÔNG API key, KHÔNG model cloud, KHÔNG gọi API ngoài. Bone Heat là xấp xỉ trong
trình duyệt, KHÔNG phải Bone Heat thật của Blender. Trình duyệt KHÔNG xuất được FBX
trực tiếp (xuất GLB; FBX qua script Blender).

## 0. Xuất phát (ảnh PC thật của user, 2026-12-01 ~10:23)

- Trang `tools/basicaccurig.html` live; các mục 10–13 đều "Chưa chạy"/"Chưa tạo":
  10. Preset tỉ lệ cơ thể (chibi đầu to / cao gầy / trẻ em);
  11. Facial ước lượng (3 xương ước lượng từ hình học);
  12. Retarget so sánh song song AccuRIG 64 vs Mixamo 21;
  13. Rig Report Card (tạo + tải JSON).
- Log: "Bước 1: nhập 1df8389b-....glb (299557 đỉnh, 50000 tris, cao 1.80m).
  Bước 1: prep checklist 9/15 ĐẠT, 3 CẢNH BÁO, 3 LỖI."
- Hai điểm lạ cần làm rõ: (a) 50.000 tris mà 299.557 đỉnh (gấp ~6 lần);
  (b) 3 lỗi prep checklist là gì, có phải gốc biến dạng không.

## 1. Phạm vi

- Được sửa: `tools/basicaccurig.html`, `js/basicaccurig.js`,
  thêm mới `js/basicaccurig-*.js`, test mới.
- Module dùng chung (`js/testrig-measure.js`, `js/rig.js`, `js/mapping.js`):
  chỉ sửa tối thiểu khi chứng minh được lỗi nằm ở đó, kèm test hồi quy.
- `js/rigbiendang.js` + `js/autogen-ai-fix.js`: CHỈ IMPORT, không sửa.
- KHÔNG đụng file của coordinator khác (animation.html/app.js/viewer.js/
  mocap-import.js, các trang FBX/video-mocap/mocap-skinbind/export-optimizer/
  model-optimizer/autorig-*, css/main.css).
- `js/i18n.js`: chỉ THÊM key mới trong khối ghi rõ BASICACCURIG-DEFORM.
- KHÔNG đẩy GitHub.

## 2. File thật dùng để kiểm (chỉ đọc)

- `~/workspace/nhanvat23/` — nv2/nv3 chibi 1,0 m, nv2/nv3_Rigged,
  nv2/nv3_NeckFix, soidown.
- `~/workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb` — boss1, 14 clip.
- `~/workspace/user/files/` — Mixamo FBX 1,8 m 41 xương, X-Bot-Mixamo.fbx,
  `1df8389b-a905-4194-a50a-9b36afd1ab4c_0_ypi7.glb` (file user up trong log).

## 3. Baseline — số đo (test Node, 2026-12-01)

Test mới `test/test-basicaccurig-deform.js`: **74 PASS / 0 FAIL** (baseline
65/0, +9 check sau fix #1 + fix #2).
Test cũ `test/test-basicaccurig.js`: **73 PASS / 0 FAIL**.
`test/test-basicaccurig-max.js`: **66/0**. `test/test-basicaccurig-advanced.js`: **55/0**.
Tổng toàn suite baseline: xem `~/workspace/basicaccurig-deform-test/measurements/SUITE-BASELINE.md`.

| File | Prep checklist (đạt/cảnh báo/lỗi) | Detect humanoid |
|---|---|---|
| nv3_NeckFix | 11 / 4 / 0 | — |
| nv3_Rigged | 11 / 4 / 0 | humanoid, overall 66, neck 0 |
| boss1 SMOOTHED | 9 / 5 / 1 (lỗi duy nhất: horizontal) | humanoid, overall 58, head+neck 100 |
| user upload 1df8389b…_0_ypi7.glb | 7 / 5 / 3 trước sửa → **9 / 5 / 1 sau sửa** (chỉ còn lỗi origin THẬT) | unknown 30 refuse=true → **humanoid 89 refuse=false** |

MÂU THUẪN CẦN LÀM RÕ: log trên trang của user ghi prep 9/15 ĐẠT, 3 CẢNH BÁO,
3 LỖI cho file 1df8389b-....glb (299.557 đỉnh), trong khi test Node trên file
`1df8389b-..._0_ypi7.glb` đo 7/5/3 — có thể khác phiên bản file hoặc khác
đầu vào đo (sample verts). Builder kiểm toán đang xác minh.

## 4. Lỗi đã sửa + còn lại

### Fix #1 — ĐÃ XONG 2026-12-01 (prep/detect đo bằng Y tuyệt đối)
Nguyên nhân gốc: prep + detect giả định bàn chân ở y=0. File user có gốc
ở giữa thân (chân y=−0,90 m) → 3 lỗi prep giả + detect từ chối (unknown,
overall 21/30). Nguyên nhân sâu hơn: `detectUpAxis` nhận nhầm file thành
Z-up (đo chiều cao 1,07 m thay vì 1,80 m) → điểm đầu rơi ngoài mesh.
Sửa: chuẩn hóa Y về chân=0 trong `prepChecklist` + `detectHumanoid`
(check origin vẫn đo bằng bbox gốc), và ép Y-up khi Y là cạnh dài nhất
(≥1,2× cạnh ngang dài nhất). Kết quả (test Node, full + sampled):
file user prep 7/5/3 → 9/5/1 (chỉ còn origin thật), detect unknown 30
refuse → humanoid 89 không từ chối, head 100; nv2/nv3/boss1/soidown
không đổi (soidown vẫn từ chối đúng — thú 4 chân); coco unknown 37 →
humanoid 65 (cần kiểm bằng mắt xem có phải false positive không).
File: `js/basicaccurig-prep.js`, `js/basicaccurig-detect.js`
(shared — sửa tối thiểu, chỉ thêm chuẩn hóa + tham số upAxis).

### Fix #2 — ĐÃ XONG 2026-12-01 (giữ rig gốc + đo tỉ lệ báo cáo, KHÔNG dùng để đặt khớp)
Nguyên nhân gốc (2): `runAutoRig` gọi `generateRig(profile, height)`
không truyền tỉ lệ đo → khớp đặt bằng tỉ lệ cố định, lệch 44–291 mm so
với rig gốc; và Auto-Rig trên file đã rig âm thầm PHÁ rig gốc.
**Phát hiện quan trọng khi đo:** truyền tỉ lệ đo được vào `generateRig`
CẢI THIỆN boss1 (trung bình 152,2 → 99,8 mm, max 291,3 → 147,8 mm)
nhưng LÀM LỆCH nv2 (68,7 → 84,4 mm, tay 91,7 → 159 mm) vì
`armLenFrac` đo trúng vạt áo choàng (0,501H so với thật 0,354H — ống tay
lấy max projection dọc trục, trừ 0,08H bàn tay vẫn không đủ). Hai proxy
chọn tự động (khoảng cách tới đỉnh gần nhất: toàn bộ khớp / chỉ khớp
lệch nhau) đều chọn SAI trên boss1 (khớp sâu trong thân dày thì xa bề
mặt dù đặt đúng) → không có cách chọn tự động đáng tin trong vòng này.
**Quyết định:** (1) Auto-Rig mặc định GIỮ rig gốc (adoptNativeRig:
khớp + worldJoints từ xương thật, mapping/coverage/Test Rig chạy trên
rig gốc; nút mới “Rig lại từ đầu” để ép tạo rig mới; batch cũng giữ
gốc); (2) Bind trên rig gốc chỉ KIỂM TRA weight gốc (đếm đỉnh chưa gán +
maxDev), không tính lại; (3) runAutoRig ĐO tỉ lệ thật và hiện trong kết
quả + log (vai/hông/tay/chân %H + dạng) nhưng KHÔNG dùng để đặt khớp,
ghi rõ lý do; (4) marker kéo + mirror bị khóa trên rig gốc (chỉ xem).
Việc sửa phép đo tay (định vị cổ tay bằng lát hẹp nhất) + cách chọn
plain/adapted đáng tin (ray-cast joints-inside trên mesh đã giảm) giao
cho coordinator posrot (sở hữu js/autorig-measure.js).
File: `tools/basicaccurig.html` (nút mới), `js/basicaccurig.js`
(adoptNativeRig, guard, Bind native, đo+báo cáo). Test:
`test/test-basicaccurig-deform.js` §6 ghìm chính sách (nv2 plain
68,7/102 mm; boss1 adapted 99,8 mm tốt hơn plain 152,2 mm).

### Fix #3 — ĐÃ XONG 2026-12-01 (Builder D đo + coordinator sửa: hinge, facial, weight, retarget, preset, report card, autofix)
- **(b) Trục bản lề — 2 phát hiện.** (1) Cổ tay 0,5145 là ARTIFACT ĐO,
  không phải lỗi trục: `hingeAxisCheck` lấy child ĐẦU TIÊN của cổ tay
  làm hướng bàn tay, mà trên Standard/Advanced đó là Thumb01 (lệch ~50°
  so với cẳng tay); sửa thành child THẲNG với cẳng tay nhất (dot > 0,5),
  không thì dùng proxy hướng cẳng tay → cổ tay đo đúng 1,0. (2)
  `fixHingeRoll` MỚI (js/autorig-armaxis.js): re-roll rest quats để mọi
  trục bản lề đạt |dot| ≥ 0,9995 mà KHÔNG dời vị trí khớp (roll theo trục
  uốn của khớp con, chọn variant gần rest quat cũ nhất). Đo: gen-64
  khuỷu 0,9899 → 1,0 (sửa roll 14 khớp, 0 lỗi, vị trí không đổi);
  nv2/nv3/boss1 file rest → toàn 1,0 (boss1 khuỷu 0,9816 theo vị trí +
  identity rest; số 0,7712 trong log Builder D dùng rest quats của file
  — khác input, không mâu thuẫn). **Trang CHỈ đo + báo cáo** (trước/sau
  trong kết quả Bước 3 + log + S.hingeRoll): CHƯA áp dụng restQuats vì
  đường phát clip của trang dùng AnimationMixer + track tuyệt đối —
  áp sẽ bị track ghi đè mỗi frame và lệch boneInverses → cần kiểm trình
  duyệt (áp ở Bind + compose track, đo wrist travel + elbow drift trên
  Walk trước/sau) trước khi áp thật. File: `js/autorig-armaxis.js`
  (chỉ Builder D sửa), `js/basicaccurig.js` (đo+báo cáo).
- **(c) Weight/bind — đổi quy ước segment parent→joint thành
  joint→child.** Đo: Bone Heat với segment parent→joint gán weight cẳng
  tay cho Hand, đùi cho Calf — dominant-bone agreement với skin gốc chỉ
  ~20% (nv2) / 18,6% (boss1); đổi sang joint→child giảm lệch biến dạng
  tư thế cực đoan knee90 17,2 → 7,8 mm, elbow120 20,9 → 6,6 mm, kết hợp
  35,8 → 13,6 mm. Khớp lá (Head, đầu ngón) giữ đoạn parent→joint để
  vẫn có vùng phủ. Hàm mới `rigSegmentsFor` (js/basicaccurig-max.js,
  pure) thay `rigSegments` cũ ở 5 điểm dùng trong trang + `runBatchRig`.
  Lưu ý: agreement vẫn thấp ở mức dominant-bone (~20%) vì Bone Heat
  xấp xỉ vốn lệch 1 khớp xuống chuỗi; top-2 overlap 81–93% cho thấy
  weight đúng vùng, chỉ lệch nhãn kề. File: `js/basicaccurig-max.js`,
  `js/basicaccurig.js`.
- **(d) Retarget (mục 12) — metric CŨ MÙ, đã thay bằng góc 3D thật.**
  devDeg cũ đo HIỆU GÓC NÂNG: với clip xoay 90° quanh Z, hiệu này đồng
  nhất = 90° với mọi đoạn xương hướng xuống → dịch khớp nghỉ 50 mm ở
  H=1,8 đọc 0,00° (H=1 chỉ 11,42° vì đoạn xương bị đẩy qua ngưỡng
  ngang). devDeg mới = góc 3D thật giữa 2 hướng đoạn xương sau pose
  (acos |dot|): cùng ca dịch đó đo 22,81° (H=1) / 10,95° (H=1,8).
  Thêm devMm (58,3 mm ở cả 2 H — cùng độ dịch tuyệt đối) và devMmPerH
  (58,3 mm/H ở H=1; 32,4 mm/H ở H=1,8 — so sánh công bằng giữa các file
  khác cao). Bảng mục 12 hiện thêm 2 cột mm. File:
  `js/basicaccurig-max.js` (`compareRetarget`), `js/basicaccurig.js`
  (cột mm + truyền S.height).
- **(e) Preset tỉ lệ (mục 10) — 2 lỗi.** (1) `applyBodyPreset` đẩy head
  ratio lên tỉ lệ CANNED của preset (chibi 0,26) trong khi đo thật
  0,174–0,190 → thêm `opts.targetHeadRatio`: trang truyền tỉ lệ ĐÃ ĐO
  (vd 0,1796 → 0,1796, scale 0,898); mặc định không target giữ hành vi
  cũ (0,20 → 0,26, scale 1,3) để không phá test cũ. (2) Handler
  `runMaxBodyRatio` trước đây KHÔNG chạm tới select profile/ngón ở Bước
  3 → nay đồng bộ profile + fingerCount theo preset và báo rõ.
  (3) `suggestBodyPreset` trả thêm `boundaryGap`/`nearBoundary`/
  `nearestOther`: phép đo đầu dao động mạnh theo ngưỡng (nv2 0,1796
  @0,87 → 0,1524 @0,89) nên phân loại cách ngưỡng < 0,01 (vd user
  0,1744 → child, cách chibi 0,0006) được ghi rõ là “gần như chibi”.
  Đo đầu bằng pinch theo width-profile đã THỬ và BỎ: chỉ nv2 có minimum
  rõ ở 0,78H; nv3/boss1/coco/user1df không có pinch → không dùng.
  File: `js/basicaccurig-max.js`, `js/basicaccurig.js`.
- **(11) Facial (mục 11) — eyeV3 + hàm theo mắt.** Mắt cũ (mean toàn bộ
  band theo dấu x) lệch z 64–116 mm (band chứa cả má/tóc sau mặt);
  eyeV3: band y [0,88, 0,95]H + z>0 → sliver trong 0,015H của maxZ →
  noseX = mean x sliver → mắt L/R = mean sliver có |x−noseX| > 0,01H
  (loại cầu mũi) + mirror fallback khi 1 bên trống. Đo: zGap nv2
  95,8 → 7,0 mm; nv3 63,6 → 4,9; boss1 110,2 → 6,7; coco 64,6 → 5,8;
  user1df 116,4 → 18,9 mm; đối xứng 1,5–13,1 mm (boss1 tệ nhất 13,1 do
  sừng mũ giáp lẫn vào sliver). Hàm cũ = min y band [0,82, 0,88]H =
  cạnh band cố định 0,820H trên mọi file → hàm mới = mắt đã đo − 0,10H
  (nv2 0,786; user1df 1,405). Kết quả hiện diagnostics (sym/zGap/sliver/
  jawY/phương pháp hàm) trong mục 11. File: `js/basicaccurig-max.js`
  (`estimateFacialBones`), `js/basicaccurig.js`.
- **(13) Report Card — null giờ có lý do + hướng xử lý.** `buildReportCard`
  thêm `fieldStatus` (measured/not-measured từng field) + `unmeasured[]`
  (field + lý do + bước cần chạy, vd “chưa chạy Test Rig — bấm Kiểm tra
  toàn diện (mục 14)”). `runMaxComprehensive` nay ghi cả `S.health`
  (trước đây chỉ ghi testRig/extreme) và `runMaxReportCard` truyền health
  vào card + hiện danh sách chưa đo. File: `js/basicaccurig-max.js`,
  `js/basicaccurig.js`.
- **(f) Origin autofix — ĐÃ XÁC NHẬN BẰNG SỐ (test pin, chưa kiểm trình
  duyệt).** File user: prep lỗi DUY NHẤT origin (chân y=−0,90 m);
  `autoFixPrep` dời [0, +0,900, 0] m, cao không đổi 1,80 m; prep sau
  sửa 0 lỗi, minY = 0. (Lưu ý: số prep 6/8/1 → 7/8/0 trong probe với
  indices=null; trang truyền indices thật nên tỉ lệ pass/warn có thể
  khác — pin chỉ ghìm fails + shift + minY.) File:
  `test/test-basicaccurig-deform.js` §12.
- **Còn lại sau fix #3:** (g) dòng status ghi 50.000 tris trong khi file
  500.000 tris — cần kiểm trình duyệt (checklist F1); áp rest roll thật
  cần kiểm trình duyệt; coco humanoid 65 có phải false positive không
  cần kiểm bằng mắt; phép đo tay (armLen) + cách chọn plain/adapted
  vẫn giao coordinator posrot.

## 5. Bằng chứng

- `~/workspace/basicaccurig-deform-test/` — audit/, measurements/,
  browser-checklist/, shots/ (ảnh chỉ từ trình duyệt thật).
- Test (sau fix #3, 2026-12-01): `test/test-basicaccurig-deform.js`
  (172/0 — từ 74/0 sau fix #1+#2: +98 check mới §2 cập nhật, §4 mở rộng,
  §7–§12), `test/test-basicaccurig.js` (73/0),
  `test/test-basicaccurig-max.js` (66/0),
  `test/test-basicaccurig-advanced.js` (55/0).
  Full-tree cross-check (run song song của coordinator FBX-mocap,
  xong ~07:44 UTC): 10.801 PASS / 22 FAIL, 155 suite — 4 suite lỗi đã
  kiểm lại từng cái: glbcases 17 + blender-addons 1 là nhiễu do sửa file
  song song (chạy lại đều 0 fail), silent-refusals 1 thuộc nhóm
  model-optimizer, i18n 3 là baseline đã biết; **0 lỗi do vòng này**.
  Run resumable riêng của vòng này (log measurements/fix-d/suite-fix3.log)
  vẫn đang chạy nền, 0 fail tới nay — tổng cuối sẽ ghi vào
  measurements/fix-d/SUITE-BASELINE.md khi xong.

## 6. Giới hạn trung thực (giữ nguyên sau vòng sửa)

- Bone Heat trong trình duyệt là xấp xỉ, không bằng Blender thật.
- Không xuất FBX trực tiếp trong trình duyệt.
- Facial chỉ là 3 xương ước lượng từ hình học — biểu cảm thật phải làm
  trong DCC (Blender/Maya), như trang đã ghi.
- Đo bằng trình duyệt thật chỉ xác nhận được qua browser task của parent
  (builder generic không có trình duyệt).
