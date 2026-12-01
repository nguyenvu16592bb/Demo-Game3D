# Rig / Animation đa dạng cơ thể — MONSTER-MULTIFORM

> Tài liệu tổng hợp vòng multiform (2026-11-30 → 2026-12-01). Không đẩy GLB/binary lên GitHub — chỉ file text.
> **Quy ước trạng thái:** `file thật` = đo trên file user gửi; `tổng hợp` = cloud tham số trong `test/test-multiform.js` (không có file thật); `chưa test` = chỉ có định nghĩa dữ liệu trong `js/body-forms.js`, chưa có rig test tổng hợp.
> **Đính chính quan trọng (user 2026-11-30 ~18:37):** boss1/monster2 là **người 2 chân 2 tay** (humanoid lùn ~1,07 m, có sừng/giáp) — chiều cao 1,07 m nằm theo trục Z (file Z-up), rộng 0,93 m do tay dang chữ T. Chúng KHÔNG phải thú 4 chân. Thú 4 chân test bằng soidown (sói thật).

## 0. Kiến trúc: profile dạng cơ thể theo DỮ LIỆU

- 1 định nghĩa dạng = tỉ lệ khớp + mapping + clip. Thêm dạng mới chỉ cần thêm 1 định nghĩa trong `js/body-forms.js` (`BODY_FORM_DEFINITIONS`, 28 định nghĩa / 8 kind), không đổi engine.
- Phát hiện tự động: `detectBodyForm(positions, opts?)` trong `js/rig.js` — input `[[x,y,z],...]` world (Y-up); output `{form, variantId, variantLabel, heightClass, build, flags, restPose, height, upAxis, proportions, scores, reasons, confidence}`; `form` ∈ `human | monster-biped | quadruped | unknown`. Người dùng cũng có thể chọn tay từ dropdown "Dạng cơ thể" (basicrig / basicAI / rig-algorithms / testrig-3dlabtools; basicaccurig qua `js/accurig-wizard.js`).
- `registerBodyForm(name, profile)` có guard: khi chưa có module đăng ký, `generateRigFromDefinition('quadruped')` từ chối có cấu trúc (`quadruped-no-module`) — không rig giả dạng người.
- `checkNeckHeadGeometry` tự đo proportions khi caller không truyền (stride-sample ≤ 60.000 verts, fallback trục cố định) — mọi caller trong `app.js`/`rig-ai.js`/`advanced-animation.js`/`analyzer.js` hưởng lợi không đổi code. `generateRig` tự detect dạng khi `adapted` null/`'auto'` + `opts.positions` được truyền. `measureTestRig`/`measureTestRigAsync` tự suy proportions + bodyForm khi input không có.
- Đo tỉ lệ bằng **phương pháp ống đo tay**: verts top-2% |x−cx| + chiếu dọc trục tay, loại vũ khí (perp > 0,02H). Sừng chỉ tính khi CÓ ĐÔI (`2×min(trái,phải)`); đuôi cần phần nhô hẹp y-extent 0,02–0,15H; chân digitigrade cần hock thắt thật (rộng 1 bên ≤ 0,65× median các lát).

## 1. Hệ người (human)

| Dạng | Cao | Tỉ lệ đặc trưng (đo thật) | Profile rig | Trạng thái |
|---|---|---|---|---|
| chibi | 0,85–1,15 m | đầu 0,19–0,26H (nv2 0,192H, nv3 0,242H), headUnits nv2 5,22 / nv3 4,13; tay 0,48–0,50H (ống đo), armSpan 0,749/0,717H; chân ngắn | standard64 (+adapted) | **file thật** nv2_1.glb, nv3_1.glb — human/chibi |
| trẻ em (child) | 1,10–1,35 m | headUnits 6,0; tay/chân ngắn hơn chuẩn | standard64 (+adapted) | **tổng hợp** — child 1,2 m ✓ |
| lùn (short) | 1,35–1,62 m | headUnits 7,0 | standard64 (+adapted) | **tổng hợp** |
| chuẩn (standard) | 1,62–1,92 m | headUnits 7,5; tay 0,31H; chân 0,52H | basic35/standard64/advanced133 | **file thật** Mixamo FBX 1,8 m (41 khớp) ✓ |
| cao (tall) | 1,88–2,15 m | headUnits 7,8 | standard64 (+adapted) | **tổng hợp** — tall 2,0 m ✓ |
| humanoid lùn (boss1/monster2) | ~1,07 m | đầu 0,139–0,154H, tay 0,48–0,51H, armSpan 0,858/0,913H, vai/hông 0,72/0,61, giáp D/H 0,69–0,73, sừng đôi (chỉ boss1 đo được) | standard64 (+adapted) | **file thật** boss1/monster2_2048.glb — xem §2 |
| vạm vỡ (muscular) | mọi cao | vai/hông ≥ 1,38 | standard64 (+adapted) | **tổng hợp** |
| gầy (thin) | mọi cao | vai/hông ≤ 1,12 | standard64 (+adapted) | **tổng hợp** |
| tay dài / chân dài | mọi cao | armSpanRatio ≥ 1,05 / legRatio ≥ 0,56 | standard64 (+adapted) | **tổng hợp** |
| tay ngắn / chân ngắn | mọi cao | armSpanRatio ≤ 0,90 / legRatio ≤ 0,47 | standard64 (+adapted) | **tổng hợp** |
| thân dài / thân ngắn | mọi cao | torsoRatio ≥ 0,30 / ≤ 0,23 | standard64 (+adapted) | **tổng hợp** |
| T-pose / A-pose / tay xuôi | mọi cao | tay ngang ≥ 0,70H / tay 45° ≥ 0,56H / còn lại | standard64 (+adapted, hướng tay theo tư thế) | **tổng hợp** — cả 3 tư thế ✓ |

**Số đo thật (`measureBodyProportions`, 2026-11-30):**
- nv2_1.glb (chibi 1,0 m): H 1,000; headUnits 5,22; headFrac 0,192; chinY 0,79H; shoulderY 0,796H; hipY 0,519H; armLen **0,501H**; armSpan 0,749H; armDir [0,46,−0,89] (63° dưới ngang); shoulderHip 1,047; neckLen −0,006H (không cổ); tail 0; digi 0; horn 0; armor 0,03.
- nv3_1.glb (chibi 1,0 m): H 1,000; headUnits 4,13; headFrac 0,242; chinY 0,75H; shoulderY 0,797H; hipY 0,516H; armLen **0,483H**; armSpan 0,717H; neckLen −0,047H; tail 0,18.
- nv2_Rigged.glb: 21 khớp, cùng mesh nv2_1 → human/chibi.
- Test Rig chibi (nv2_1 + rig adapted): không indices + không neck-fix = **63** (lỗi duy nhất: neck-geometry 0/10 — chibi thật không có cổ đặc ở trục kiểm tra, head bottom 0,801H / torso top 0,777H có khe hở; đây là đặc tính mesh, neck-autofix sinh ra để sửa); + indices thật = 75; + neck-fix = 73; + cả hai = **85**.
- Test Rig chấm đúng từng dạng: đầu chibi 19%H không trừ điểm; chân digitigrade đổi dấu gập gối; dạng bay không chân thì 10/14 pose, feet-ground không đo.

## 2. Hệ quái 2 chân (monster-biped)

| Dạng | Đặc điểm nhận dạng (đo thật) | Tỉ lệ đặc trưng | Profile rig | Trạng thái |
|---|---|---|---|---|
| horned-humanoid (sừng + giáp) | sừng ĐÔI trên đầu (spike verts 2 bên, 31L/23R ở boss1), giáp D/H ≥ 0,6 | H ~1,07 m; headUnits 7,18 | standard64 (+adapted, hunchZ) | **file thật** boss1 ✓; **monster2 KHÔNG vào dạng này** (horn 0 — sừng không đo được; nó vào big-belly nhờ armor) |
| rock-armored (quái đá giáp nặng) | giáp D/H ≥ 0,6; độ dày thân lớn | armor 0,98 (boss1) / 1,0 (monster2) | standard64 (+adapted) | **file thật** boss1 + monster2 (giáp) ✓ |
| ogre (vạm vỡ lùn) | vai/hông ≥ 1,38 + cao < 1,6 m | — | standard64 (+adapted) | **tổng hợp** |
| goblin (gầy nhỏ) | vai/hông ≤ 1,12 + cao < 1,3 m | — | standard64 (+adapted) | **tổng hợp** |
| long-arms-short-legs (tay dài/chân ngắn) | armSpanRatio ≥ 1,05 + legRatio ≤ 0,47 | — | standard64 (+adapted) | **tổng hợp** |
| hunchback (gù lưng) | hunchScore 0,6–0,85 | cloud gù 0,10H → hunch 0,81 | standard64 (+adapted, hunchZ) | **tổng hợp** ✓ |
| tailed (có đuôi) | phần nhô hẹp sau hông, y-extent 0,02–0,15H | cloud đuôi → tail 1,0 | standard64 (+adapted, Tail01–03 sau hông) | **tổng hợp** ✓ |
| digitigrade (chân chim) | hock thắt thật + bàn chân dài ≥ 0,13H | cloud chân chim → digi 0,94, hockY 0,19H, footLen 0,24H | standard64 (+adapted: cổ chân cao, gập gối ngược) | **tổng hợp** ✓ |
| big-head-small-body (đầu to/thân nhỏ) | headUnits ≤ 5,5 + vai/hông ≤ 1,12 | nv2 headUnits 5,22 (nhưng là người) | standard64 (+adapted) | **file thật** nv2/nv3 làm đối chứng (người) |
| wide-shoulders (vai rộng/tay to) | shoulderHip ≥ 1,38 | — | standard64 (+adapted) | **tổng hợp** |
| long-neck (cổ dài) | neckLenFrac ≥ 0,10H | — | standard64 (+adapted) | **tổng hợp** ✓ |
| no-neck (không cổ) | neckLenFrac ≤ 0,02H | nv2 −0,006H; nv3 −0,047H | standard64 (+adapted) | **file thật** nv2/nv3 ✓ |
| big-belly (bụng to) | bellyDepthFrac ≥ 0,55H | monster2 bellyDepth 0,62H | standard64 (+adapted, bellyZ) | **file thật** monster2 (chỉ nhờ armor) + tổng hợp ✓ |
| heavy-hunch (gù nặng) | hunchScore ≥ 0,85 | cloud gù 0,20H → hunch 1,0 | standard64 (+adapted, hunchZ lớn) | **tổng hợp** ✓ |
| small-head (đầu nhỏ) | headUnits ≥ 8,5 | — | standard64 (+adapted) | **tổng hợp** |
| bow-legs (chân vòng kiềng) | kneeBowFrac ≥ 0,03H | — | standard64 (+adapted, kneeX) | **tổng hợp** ✓ |

**Số đo thật boss1/monster2 (`measureBodyProportions`):**
- boss1_2048.glb: H 1,072; headUnits 7,18; headFrac 0,139; chinY 0,84H; shoulderY 0,784H; hipY 0,523H; armLen **0,512H**; armSpan 0,858H; armDir [0,55,−0,84] (57°); shoulderHip 0,723; horn 1,0 (sừng đôi 31L/23R); tail 0; digi 0; hunch 0,67; armor 0,98; neckLen 0,056H. Neck-check tự đo: usable, neck **[43,39,29]**, head [942,891,800], trục z 0,086H. Khớp tay adapted nằm trên tay thật: Hand_L 0,010H / ForeArm_L 0,009H / UpperArm_L 0,015H. Test Rig (indices thật): standard **85/100** (14/14 pose), adapted **81/100** (13/14, chỉ squat rớt). Pose lỗi standard: Bend Elbows, Knee Bend, Combined Reach; low-confidence verts 953/4303 (22%).
- monster2_2048.glb: H 1,055; headUnits 6,50; headFrac 0,154; chinY 0,84H; shoulderY 0,793H; hipY 0,521H; armLen **0,480H**; armSpan 0,913H; armDir [0,58,−0,82] (55°); shoulderHip 0,61; **horn 0** — sừng không đo được bằng tín hiệu đỉnh/bên nào; tail 0; digi 0; hunch 0; **armor 1,0** — phân loại quái chỉ nhờ armor (cửa quái armor ≥ 0,8). Variant: **big-belly**, KHÔNG phải horned-humanoid. Neck-check tự đo: usable (trước đây FAIL 0/0/0 trên trục đứng), neck [65,54,26], head [222,162,94], trục z 0,051H. Test Rig: standard **84/100**, adapted **82/100** (adapted jointsInside 0,469 vs standard 0,641; khuỷu adapted lệch 0,031H vs standard 0,017H — cần điều tra thêm, chưa khẳng định adapted tốt hơn).

## 3. Thú 4 chân (quadruped)

| Dạng | Đặc điểm nhận dạng | Profile rig | Trạng thái |
|---|---|---|---|
| soidown (sói) | dài/cao 1,23 (> 1,2) | quadruped 26 khớp (`js/quadruped-rig.js`) | **file thật** soidown GLB ✓ |
| thú 4 chân khác | dài/cao > 1,1 + 4/4 góc chân chạm đất | quadruped 26 khớp | **chưa test** |

- `js/quadruped-rig.js` (mới, 408 dòng): profile thú — cột sống ngang, 4 chân, đầu/cổ phía trước, đuôi chỉ khi đo được từ mesh (26 khớp có đuôi / 23 không đuôi), khớp theo tỉ lệ bbox thật hiệu chỉnh từ soidown, skinning nearest-2-segments. `detectQuadruped` + `detectTail` + `buildQuadrupedRig` + `registerQuadrupedProfile()` (guard hook).
- Nút mới `#btn-ba-quad-rig` "Rig thú 4 chân (theo mesh — soidown)" trên `tools/blender-addons.html`, loading % + tên bước + Hủy thật. File đã rig → chỉ đo, không phá rig; mesh-only → rig thật + Bone Heat + bind; không phải thú → từ chối + báo dạng người.
- Đo thật soidown mesh-only → rig 26 xương: cột sống ngang (chênh y chậu–ngực 0,0000 m), đầu trước ngực (z 0,38 > 0,21), 4 bàn chân y 0,024 m, đuôi 3 đốt, mapping **25/25**, 0 đỉnh không trọng số, nhìn bằng mắt: sói đứng 4 chân, không biến dạng, 0 console error.
- Mapping thú (`js/mapping.js`): `autoMapQuadruped` (25), `autoMapMonster` (26), `autoMapByTopology` (theo vị trí, cho rig UniRig `bone_N`), `autoMapForm` (registry-first), vai trò đuôi, alias Rigify/Blender + ARP, strip tiền tố `Model` (XBot).
- Clip thú (`js/packs.js` `QUADRUPED_PACK`): `quad_idle`/`quad_walk`/`quad_run`/`quad_attack` — dáng trot cặp chéo (FL+HR vs FR+HL lệch pha 0,5), spine twist 0. Đo trên soidown: bàn chân đi trước 0,358 m / sau 0,332 m, chạy trước 0,526 m, tấn công với tới 0,314 m. Cổng chặn: clip người 2 chân KHÔNG được phát trên rig thú (báo rõ lý do + dạng rig + tỉ lệ); clip người ĐƯỢC phát trên `monster-biped` (quái 2 chân là người).
- `js/app.js` ép `ready:false` dù mapping thú 21/23 (91%) vì thiếu toeL/toeR (thú không có ngón chân) — xem §9, chưa sửa (ngoài phạm vi vòng này).

## 4. Quái hình dạng khác (other-shape) — định nghĩa dữ liệu, chưa có file thật

| Dạng | Số chi / đốt sống | Khớp riêng | Profile rig | Trạng thái |
|---|---|---|---|---|
| winged (có cánh) | 2 tay + 2 cánh | WingRoot/Mid/Tip mỗi bên, sải 1,6H | winged 70 khớp | **tổng hợp** — cánh tip x 0,8H ✓ |
| four-armed (4 tay) | 2 cặp tay | Shoulder2/UpperArm2/ForeArm2/Hand2 (dưới vai 0,12H, dài 0,9×) | four-armed 72 khớp | **tổng hợp** — hand2 y < hand1 ✓ |
| centaur (nhân mã) | 4 chân thú + thân người | thân thú ngang (backY 0,58×0,61H) + torso người (đầu 0,94H) | centaur 36 khớp | **tổng hợp** — đầu torso 0,94H, móng y 0,022H ✓ |
| snake (rắn) | 0 chân, 12 đốt sống | chuỗi cột sống nằm ngang, đầu ngẩng 30% cuối | snake12 12 khớp | **tổng hợp** — đầu y 0,60H, đuôi z −0,81H ✓ |
| spider (nhện) | 8 chân (4 cặp) | Coxa–Femur–Tibia–Tarsus × 4 cặp | spider35 35 khớp | **tổng hợp** — tarsi y 0,010H ✓ |
| floating (ma bay) | 0 chân | HoverRoot + thân/tay, không khớp chân | floating15 15 khớp | **tổng hợp** — không khớp chân, đầu 1,66H ✓ |

Clip cho các dạng này (`js/packs.js` `OTHER_FORMS_PACK`, 9 clip): winged fly/glide/perch, four-armed lift, centaur walk/run, snake slither, spider walk, ghost hover (registry id `floating`). Chỉ kiểm trên rig tổng hợp — **chưa có file thật, không bịa kết quả**.

## 5. Clip animation + thích ứng theo rig

- Thích ứng trục tay theo từng rig (`detectArmAxes`/`adaptClipToRig` từ `js/ba-real.js`, chỉ đọc) + knee-bend + lấp bone-map từ tên xương thật — bọc trong `Viewer.prototype.play` ở `tools/animation.html` + `tools/advanced-animation.html` (không thêm nút, không sửa `js/app.js`/`js/viewer.js`). Cổng chặn đo dạng rig từ hình học thật của model (bbox + verts) — không theo tên file.
- Đo cổ tay đi tiến/ngang khi Walk (Node FK): nv2 Mixamo21 0,135/0,027 m (chưa thích ứng: tiến 0,000, ngang 0,222 m — hết vung ngang), xamtro UniRig34 0,214/0,031 m, boss UniRig46 0,42–0,44/0,06–0,08 m, monster 0,38–0,40/0,07–0,09 m, Standard64 H=1–2 0,234–0,468/0,000 m. Cross-punch peakFwd: nv2 0,105 m, xamtro 0,191 m, boss 0,328 m, monster 0,317 m.
- **Bug thật tìm ra + sửa trong vòng này: clip tấn công đấm NGƯỢC.** Đo có dấu (lần đầu trong repo): trên Standard64 (mặt +z), tay phải x +60° → cổ tay dz −0,421 m, tức +x = lùi, −x = tiến. Mọi bump tấn công một phía đều viết +x nên `basic_cross` trên nv2 đi lùi 0,125 m, tiến 0,000 m trước sửa. Đã lật dấu 11 biên độ trong `js/packs.js` (giữ nguyên độ lớn), nay có check `peakFwd` nhạy dấu giữ lại.
- Monster46 KHÔNG digitigrade ở tư thế bind (foot pitch −33° vs nv2v8 −25°); spine lean boss 6,0°, monster 1,8°; không có xương đuôi (tail resolve null, bỏ qua).
- **Khoảng trống mocap (đo chính xác, không phải việc retarget):** 4 clip BVH quái (144 frame, CMU 31) import OK trên boss46 (`mappable: true`) nhưng `autoMap` (chỉ alias theo tên) khớp **0/23** vai trò trên `bone_0..45` nên phát/retarget/export đều no-op (mesh đứng yên, không crash). Đối chứng: cùng BVH map đủ trên Mixamo21 (19/23). Phần thiếu: bản đồ bone_N→vai trò (UniRig v9) đưa vào `state.mapping`.

## 6. Nhập file quái — kết quả chẩn đoán (trình duyệt thật)

- **Nhập file KHÔNG lỗi.** boss1/monster2 (41–43 MB gốc, 14 MB gọn, mesh-only) nhập được trên animation.html (29–50 s) và blender-addons.html (65–116 s), 0 pageerror. Cái user thấy "nhập bị lỗi" thực ra là lỗi ở các bước SAU nhập + nhập CHẬM mà không có thanh tiến độ (40–116 s im lặng, rất giống treo).
- Nguyên nhân xếp hạng: (1) Rig đặt khớp theo tỉ lệ chiều cao, giả định tay xuôi — `js/rig.js` CORE_PLACEMENT tay [±0,22H, 0,49H] vs tay thật boss1 ~0,78H, ±0,43H (lệch ~0,3H); khớp tay sinh ra chạy DỌC xuống 2 bên thân trong khi tay thật dang NGANG chữ T. Đã sửa bằng đường adapted (§0–§2). (2) Neck-check trục đứng — đầu monster2 nhô trước (trọng tâm dải đầu z=+0,092) nên head 0/0/0 → `Skeleton not usable: Head has no surrounding geometry`; Rig AI lỗi cứng không gọi neck-autofix. Đã sửa bằng neck-check tự đo (§0, §8). (3) Rig UniRig 46 xương mapping 0/23, clip phát im lặng — `bone_0..45` không alias nào; guard cho phép clip người trên monster-biped nhưng `resolveClipBoneMap` trả toàn null → `js/viewer.js:420` `if (!bone) continue` → clip "phát" mà không nhúc nhích, không lỗi, không cảnh báo. Chưa sửa (cần nối `autoMapMonster`/`autoMapByTopology` vào luồng phát — xem §9).
- Bằng chứng chẩn đoán: `~/workspace/monster-multiform-test/repro/` (REPORT.md, results.jsonl, 34 ảnh).

## 7. Alias mapping theo nguồn rig

| Nguồn rig | Strict `autoMap` | Với `autoMapWithFallbacks` | Alias thiếu / gây rớt |
|---|---|---|---|
| Mixamo 41 | 20/23 | 23/23 | `Spine` mơ hồ (Spine/Spine1/Spine2), `Chest` + `UpperChest` thiếu (fallback qua Spine2) |
| Standard 64 | 23/23 | 23/23 | đủ |
| ARP 40 | 23/23 | 23/23 | đủ (snake_case aliases đã có) |
| UniRig 34/46 | 0/23 (tên) | 0/23 (tên) | `bone_0..bone_45` không có tên — **bắt buộc mapping theo vị trí** (`geometricRoleMap` trong `js/rig.js`: dùng chung alias `autoMap`+`ROLES` từ `mapping.js`, 2 pha tên-trước/vị-trí-sau; dùng hierarchy GLB thì 23/23, chỉ vị trí thì 20/23) |
| Blender tay 21 | 19/23 | 19/23 | như Mixamo trừ ngón tay |

`detectRigSource` đã sửa: 'mixamo' chỉ khi ≥ 30 khớp hoặc có ngón tay; Blender 21 → 'basic35'. FBX trích tên xương phải qua **FBXLoader** (byte thô có 0 hit `Model::` — tiền tố do FBXLoader tự ghép; quét latin1 tìm `Model::` là sai). Hips-role trên rig UniRig là xấp xỉ vị trí (bone_1 đốt sống dưới thay cho bone_0 chậu thật).

## 8. Kiểm chứng (node — chưa có trình duyệt thật cho các trang này)

- `test/test-multiform.js` (mới): **137 PASS / 0 FAIL** (registry 28 định nghĩa / 8 kind; up-axis; phát hiện dạng file thật; tỉ lệ khớp; neck theo dạng; hook đăng ký; nguồn rig + mapping; Test Rig công bằng; engine định nghĩa; cloud tổng hợp; neck tự đo; generateRig tự adapted; Test Rig tự suy dạng). Điều phối viên chạy lại: 137/0.
- `test/test-quadruped-rig.js`: **82/0**. `test/test-quadruped-clips.js`: **319/0**. `test/test-neck-autofix.js`: **34/0**. `test/test-testrig.js`: 38/0. `test/test-testrig-3dlabtools.js`: 35/0. `test/test-auto-rig.js`: 34/0. `test/test-basicrig.js`: 90/0. `test/test-basicrig-human.js`: 141/0. `test/test-rig-ai.js`: 14/0. `test/test-rig-algorithms.js`: 29/0. `test/test-rig-extra.js`: 88/0. `test/test-advanced-animation.js`: **60/0** (đã sửa check mm exact-query so khoảng cách thay vì identity frame — 2.335 frame trùng feature hệt nhau trong DB 4.460 frame, cây KD-tree trả frame hòa nào cũng đúng). `test/test-blender-addons-real.js`: 57/0. `test/test-accurig.js`: 34/0. `test/test-basicaccurig.js`: 73/0. `test/test-basicaccurig-advanced.js`: 55/0. `test/test-basicaccurig-max.js`: 66/0.
- **Full suite (builder hệ người chạy 2026-12-01 ~01:15 +07): 8.205 PASS / 7 FAIL, 102 suites.** 3 fail `test-i18n` (45/3: chuỗi VI cứng ở `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` — không thuộc vòng này, đã có từ trước; điều phối viên chạy lại xác nhận đúng 3 file này). 4 fail `test-autorig-measure.js` **chỉ trong lần chạy suite** — file `js/autorig-measure.js` + test của nó bị sửa giữa chừng (mtime 17:44/17:56 UTC, trong cửa sổ suite chạy) bởi điều phối khác; chạy riêng sau đó 5 lần (builder) + 2 lần (điều phối viên) đều **179/0** (test xác định, không random). Đề nghị chạy lại full suite sau khi các điều phối khác ổn định.
- **Chưa kiểm bằng trình duyệt thật** cho các trang multiform (390/768/1280/1919px: basicrig / basicAI / rig-algorithms / testrig-3dlabtools / basicaccurig × nv2_1, nv3_1, nv2_Rigged, Mixamo FBX, thieulam FBX, boss1/monster2_2048 + rigged 46 xương — nhập + rig từng profile + mapping + Test Rig, chụp ảnh từng dạng). Driver kiểm clip đã viết sẵn, chưa chạy: `~/workspace/monster-multiform-test/quad-clips/driver-quad-clips.mjs`.
- Hai hồi quy tìm thấy + sửa trong vòng này: (a) `basicaccurig-detect.js` — `footLenFrac` là độ dài TOÀN BỘ gót→mũi (nv2 0,214H; monster2 0,486H do váy), không phải vị trí mũi chân; đặt điểm ngón ở footLen đếm được 0 đỉnh trên cả 4 file thật → sửa: bàn chân/ngón giữ điểm chuẩn z=0,03/0,10H (đếm được cả 4 file: nv2 173/47, NeckFix 173/47, boss1 80/10, monster2 68/31); sau sửa 73/0, overall nv2_1 58 (cũ 55), NeckFix 71 (cũ 68). (b) Neck-check trên vỏ rỗng tổng hợp — check tự đo tưởng vỏ rỗng H=1.8/H=1.0 là đạt (cổ [0,16,48]/[16,16,16] do đáy cầu đầu lọt vào bóng cổ) nên autofix từ chối sửa → sửa 3 lớp: **chin-cutoff** (đếm cổ loại verts y ≥ cằm: 2 vỏ → [0,0,0], boss1 [201,339,407] → [43,39,29]); **ép Y-up khi tự đo trong check** (hình học sửa làm loãng lát chân dưới ngưỡng share 3% nên `detectUpAxis` nhận nhầm trục X); **flag `neckChinCutoff:false` cho lần đếm SAU sửa** (bóng/trụ thêm vào LÀ cổ theo cấu trúc). Đã thử cố định Y cổ [0.78,0.80,0.82] rồi bỏ — Y cố định đặt sai điểm cổ trên dạng gù/cằm thấp.
- Hai claim của repro đã tự kiểm và BÁC BỎ: "headUnits LUÔN = 6.25 (`js/basicrig-human.js`)" — grep không thấy 6.25; file ghi headUnits 7.5 (male/female/muscular), 6.0 child, 7.0 elderly, 3.5 chibi. "2 file FBX không tồn tại" — cả hai đều tồn tại: `~/workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx` (4.727.888 B) và `~/workspace/user/files/thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx` (7.337.772 B).
- Gốc rễ chibi phân loại nhầm (đã sửa): nv2_1 từng ra `monster-biped / no-neck` vì sừng tính cả ăng-ten tóc 1 bên (55 verts 1 phía) + digitigrade giả 0,92 (hock đo nhầm khe đùi dưới váy ở 0,288H). Sửa: sừng chỉ tính theo cặp; hock > 0,25H không phải hock, hock < 0,10H là cổ chân; đuôi cần phần nhô hẹp y-extent 0,02–0,15H. Sau sửa nv2 → human/chibi.

## 9. Lỗi còn mở — nói thật

1. **Nối call-site ngoài phạm vi (chưa làm — cần giao follow-up sau khi parent báo đẩy wave 1 xong):** `generateRig(profile, height)` thuần, chưa truyền positions (lõi đã tự adapted khi có positions, nhưng các trang này chưa truyền nên vẫn ra rig chuẩn trừ khi user dùng dropdown): `js/app.js:1946, 3724`; `js/basicrig.js:452` (+378 provisional, 2025 Mixamo-style); `js/basicai.js:702, 720, 810`; `js/basicaccurig.js:611` (+2185, 2199); `js/advanced-animation.js:196`; `js/rig-algorithms.js:195`. Lệnh gọi mới: `generateRig(profileId, height, null, { positions: <world triples> })`. `collectTestRigInput` ở `js/app.js:2240` (caller 1221, 1235, 1580, 1822, 2167, 2341) — đã mitigated trong `measureTestRig`, nhưng đếm cổ/chuẩn bị trước trong `js/testrig-3dlabtools-page.js` (~dòng 230) vẫn dùng trục cố định. `checkNeckHeadGeometry` không proportions (`js/app.js:1187, 1865, 1963, 1975, 2116, 2205, 2313, 3113, 3144`; `js/rig-ai.js:411`; `js/analyzer.js:343`; `js/advanced-animation.js:171, 186`) — giờ tự đo bên trong nên đã hưởng lợi, không cần sửa gấp.
2. **UniRig 46 xương mapping 0/23 + clip phát im lặng (ngoài phạm vi — app.js + mapping):** `resolveClipBoneMap` ở `js/packs.js:264` trả toàn null cho `bone_N` → `js/viewer.js:420` `if (!bone) continue` → clip "phát" mà không nhúc nhích, không lỗi/cảnh báo. Guard `tools/animation.html:637` cho phép clip người trên monster-biped (`js/packs.js:173-181` FORM_COMPAT). Sửa: gọi `autoMapMonster`/`autoMapByTopology` trong luồng phát clip — hiện chỉ `js/autogen-ai-fix.js:570-572` gọi. Nút Phát yêu cầu chọn clip trước (`js/app.js:4397/4399` toast `pickClipFirst`).
3. **Quadruped mapping ép `ready:false` dù 21/23 (91%):** `js/app.js:4749` — thiếu toeL/toeR (thú không có ngón chân). Sửa: cho ready khi chỉ thiếu 2 vai trò ngón chân, hoặc loại toes khỏi required-set của quadruped.
4. **Adapted Test Rig thấp hơn standard trên quái** (boss1 81 vs 85, monster2 82 vs 84) dù khớp tay adapted nằm trên tay thật. monster2: jointsInside adapted 0,469 vs standard 0,641; khuỷu adapted lệch 0,031H vs standard 0,017H — cần điều tra đặt khuỷu, chưa khẳng định adapted tốt hơn.
5. **monster2 vào `big-belly`, không phải `horned-humanoid`** — sừng không đo được bằng tín hiệu đỉnh/bên nào (hornScore 0); phân loại chỉ nhờ armor.
6. **Cloud thân dài tổng hợp vẫn fail cờ long-torso** (torsoRatio 0,269; groin scan không tìm được khe giữa vì torso là hộp đặc) — cần generator có khe chân thật hoặc xem lại kỳ vọng test; không lặng lẽ bỏ check.
7. **Toe rig adapted overshoot ~0,05H trên file có váy:** `placementRatios` (`js/rig.js:1337,1413`) dùng `footLenFrac` (độ dài toàn bộ gót→mũi) làm z ToeBase — cùng nguyên nhân footLen như §8(a), chưa sửa ở placement.
8. **`detectUpAxis` vẫn mong manh với mesh dày thêm:** share-weighting /0,03 làm lát chân thật (2,1% share sau khi gộp hình học sửa) thua lát mỏng — đã vòng tránh bằng ép Y-up trong neck self-measure, nhưng hàm detect gốc chưa sửa.
9. **Test Rig `neckHeadCounts` không có chin-cutoff** (không nhất quán với `checkNeckHeadGeometry`) — điểm neck-geometry có thể đếm nhầm verts hàm ở điểm cổ trên cùng; chưa đo ảnh hưởng.
10. **Import chậm + không thanh tiến độ lúc nhập** (40–116 s im lặng) — `js/import.js` ngoài phạm vi vòng này; Test Rig/AI Rig đã có thanh % + Hủy.
11. **Snippet đăng ký module thú vào `js/rig-quadruped.js` (5 dòng, chưa nối):**
```js
import { registerBodyForm } from './body-forms.js'; // hoặc './rig.js' (re-export)
import { detectQuadruped, generateQuadrupedRig } from './rig-quadruped.js';
registerBodyForm('quadruped', { detect: (positions, bbox) => detectQuadruped(bbox, positions),
  buildRig: (height, length, width) => generateQuadrupedRig(height, length, width), mappingRoles: quadrupedRoleMap() });
```
12. **Lỗi mới ngoài vòng này (đang sửa riêng, builder khác):** clip Basic States không làm tay cử động trên rig Standard 64 của trang Animation (live, đo 2026-11-30 23:55–00:02 — Walk/Run/Attack tay đứng yên, Wave vẫn cử động tay). Xem `~/workspace/clip-arms-test/` khi xong.

## 10. File đã đổi trong vòng multiform (chưa đẩy GitHub)

- Mới: `js/body-forms.js` (registry 28 định nghĩa), `js/quadruped-rig.js` (408 dòng), `test/test-multiform.js` (137/0), `test/test-quadruped-rig.js` (82/0), `test/test-quadruped-clips.js` (319/0), `docs/MONSTER-MULTIFORM.md` (file này).
- Sửa: `js/rig.js` (detectBodyForm, measureBodyProportions ống đo, neck tự đo + chin-cutoff, generateRig tự adapted, geometricRoleMap dùng chung alias mapping), `js/auto-rig.js` (detectCharacterForm/buildRigForForm), `js/neck-autofix.js` (chin-cutoff flag), `js/mapping.js` (autoMapQuadruped/Monster/ByTopology/Form, alias Rigify/ARP/XBot, tail role), `js/packs.js` (QUADRUPED_PACK, OTHER_FORMS_PACK, FORM_COMPAT, canPlayClip, resolveClipBoneMap, lật dấu 11 biên độ tấn công), `js/clip-tracks.js` (quad/exotic gait checks, sampleTrackAt, addKneeBendTracks), `js/testrig-measure.js` (tự suy dạng, Test Rig công bằng), `js/accurig-wizard.js`, `js/rigalgo-unirig.js`, `js/basicaccurig-detect.js`, `test/test-advanced-animation.js` (check mm so khoảng cách), `test/test-neck-autofix.js` (kỳ vọng harness), `tools/basicrig.html`, `tools/basicAI.html`, `tools/rig-algorithms.html`, `tools/testrig-3dlabtools.html` (dropdown "Dạng cơ thể"), `tools/blender-addons.html` (nút `#btn-ba-quad-rig`), `tools/animation.html` + `tools/advanced-animation.html` (wrapper play: gate + thích ứng trục tay).
- Bằng chứng: `~/workspace/monster-multiform-test/repro/`, `~/workspace/monster-multiform-test/human/`, `~/workspace/monster-multiform-test/quad-rig/`, `~/workspace/monster-multiform-test/quad-clips/`, `~/workspace/.shot-multiform/`.
- Không sửa `index.html`, không tạo trang mới. Wave 1 fix-all đã đẩy (theo builder hệ người: ~23:05, `cdbc6b78`); vòng multiform KHÔNG chạm 30 file đợt đó trong lúc đẩy.
