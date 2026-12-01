# Lỗi 13 — Clip người bị chặn nhầm thành "clip thú 4 chân" trên rig người boss1

> File riêng của builder 13 (vòng sửa boss1-Walk). KHÔNG append vào
> `docs/BOSS1-WALK-FIX.md` (builder 7 đang sửa file đó; coordinator gộp sau).
> Ngày: 2026-12-01. Repo: `~/workspace/Demo-Game3D` (nguyenvu16592bb/Demo-Game3D,
> main). KHÔNG đẩy GitHub.

## 1. Báo cáo của user (09:59, 2026-12-01)

Tải `boss1_rigged_14clips.glb` (người 2 chân, tỉ lệ dài/cao 0,87 — chính chẩn
đoán trên trang cũng ghi rig là human/biped) nhưng trang vẫn hiện cảnh báo:

> "Clip thú 4 chân không dùng cho rig người 2 chân — hãy chọn gói Basic States /
> Combat / Wuxia."

## 2. Kết luận ngắn

**Không có clip người nào bị gán nhầm thành clip thú.** Mọi clip người đều phát
được trên boss1 (đã tái hiện bằng trình duyệt thật — xem §4). Thông báo user
chụp là verdict **ĐÚNG** của cổng chặn cho một **clip thú thật** (`quad_walk`
và các clip gói Quadruped): `clipForm = 'quadruped'` + `rigForm = 'human'`
chính là nhánh sinh ra đúng câu đó. User đã bấm clip ở gói Quadruped (nơi duy
nhất có clip `quad_*`) — có lẽ khi tìm clip Walk, vì gói Quadruped cũng có
`quad_walk`.

**Lỗi thật tìm được trong đường gọi bộ chặn (caller):** hai trang truyền cho
`detectBodyForm` một bbox `{min, max}` **không có `size`**, trong khi
`js/rig.js:1206` đọc `bb.size[1]` → `TypeError` **mọi lần phát** → guard lặng
lẽ rơi về detector dự phòng theo tỉ lệ bbox, và detector chính (builder) **không
bao giờ chạy**. Đây là lỗi (b) trong phân loại của task — nơi gọi truyền sai
đầu vào cho detector — không phải lỗi ở `clipForm`/`canPlayClip` (đã kiểm: đúng
hết) cũng không phải ở phát hiện dạng rig (đúng, và `js/rig.js` CẤM sửa nên
không đụng vào).

**Sửa:** thêm `size` vào bbox trong `measureModelBox` ở cả hai trang
(§5). Sau sửa, detector chạy thật: boss1 → `monster-biped` (xem §6), soidown
→ `quadruped`. Verdicts cho boss1/soidown **không đổi** (hai detector đồng ý
trên hai file này) — sửa này khôi phục detector đầy đủ cho các rig mà hai
detector sẽ **không** đồng ý (ví dụ người mặc áo choàng rộng có tỉ lệ > 1,1
+ đủ 4 góc chân gần đất, hoặc thú lùn có tỉ lệ < 1,1).

## 3. Nơi gọi bộ chặn (file:dòng)

| Thành phần | Vị trí |
|---|---|
| `Viewer.prototype.play` wrapper (cổng chặn) — trang Animation | `tools/animation.html:673` (`clipForm`), `:675` (`canPlayClip`) |
| Cùng wrapper — trang Advanced Animation | `tools/advanced-animation.html:506` (`clipForm`), `:508` (`canPlayClip`) |
| `rigFormOf(viewer)` — đo dạng rig, gọi detector rồi fallback | `tools/animation.html:580`, `tools/advanced-animation.html:407` |
| `measureModelBox(viewer)` — **chỗ lỗi: bbox thiếu `size`** | `tools/animation.html:560`, `tools/advanced-animation.html:387` |
| `clipForm` / `canPlayClip` | `js/packs.js:157` / `:183` (đúng, **không sửa**) |
| `detectBodyForm` (đọc `bb.size[1]`) | `js/rig.js:1205-1206` (CẤM sửa — không đụng) |
| `detectQuadruped` (fallback) | `js/rig-quadruped.js` (đúng, không sửa) |

`canPlayClip`/`clipForm` **không** được gọi từ `js/app.js` (grep 0 kết quả) —
đúng như nghi ngờ ban đầu: nơi gọi duy nhất là wrapper trong hai trang trên
(+ một check chỉ-đọc trong `js/fbx-auto-gen-ai-animation-app.js:294-297`,
không chặn phát).

## 4. Tái hiện bằng trình duyệt thật (TRƯỚC sửa)

Headless Chromium + server local, đúng file
`~/workspace/user/files/boss1_rigged_14clips_17_fz18.glb` (3.707.512 B).
Bằng chứng: `~/workspace/fix-boss1-walk-test/clipform13/` (`repro7.json`,
`repro10.json`, `repro.json`).

### 4.1. boss1 trên `tools/animation.html` — không có cảnh báo lúc nhập file

Lúc nhập file: banner ẩn, `lastBlock = null`, `lastPlay = null` — bộ kiểm
**không** chạy lúc nhập file (giả thuyết (c) về "chạy lúc nhập file" bị bác).
Gói mặc định là **Attack Melee** (PACKS[0]), không phải gói thú.

### 4.2. Từng loại clip trên boss1 (TRƯỚC sửa)

| Clip bấm | `clipForm` thực tế | `rigForm` thực tế | Kết quả |
|---|---|---|---|
| Basic States `basic_walk` | `human` | `human` (tỉ lệ 0,87) | **PHÁT** (`adapted: true`) |
| Combat `combat_block` | `human` | `human` (0,87) | **PHÁT** |
| Wuxia `wuxia_staff_spin` | `human` | `human` (0,87) | **PHÁT** |
| Quadruped `quad_walk` | `quadruped` | `human` (0,87) | **CHẶN — đúng câu user chụp** (`lastBlock: {clip: quad_walk, form: quadruped, rigForm: human}`) |
| Other Monster `winged_fly` | `winged` | `human` (0,87) | **CHẶN** (lý do dạng exotic, câu khác) |
| Mocap của boss1 `Walk` | `human` | `human` (0,87) | **PHÁT** |
| Mocap của boss1 `Attack_Punch` | `human` | `human` (0,87) | **PHÁT** |
| Mocap của boss1 `Idle` | `human` | `human` (0,87) | **PHÁT** |

Ghi chú tái hiện: `setInputFiles` của Playwright trên `#mocap-file-input`
timeout 3 lần dưới tải VM (30 s); lần thành công dùng CDP
`DOM.setFileInputFiles` trực tiếp. Import mocap ra đủ **14 clip**
(`mocap-imported: count 14`).

### 4.3. Đối chứng soidown — thú thật (TRƯỚC sửa)

File `~/workspace/UniRig/results/soidown_run/tripo_convert_soidown_rigged.glb`
(tỉ lệ 1,23):

| Clip bấm | `clipForm` | `rigForm` | Kết quả |
|---|---|---|---|
| Basic States `basic_walk` | `human` | `quadruped` (1,23) | **CHẶN** đúng (`Clip người 2 chân không dùng cho thú 4 chân…`) |
| Quadruped `quad_walk` | `quadruped` | `quadruped` (1,23) | **PHÁT** |

Cổng chặn hoạt động đúng cả hai chiều trên thú thật.

### 4.4. Vì sao detector chính không chạy (bằng chứng Node)

```text
$ node -e "detectBodyForm(pts, {bbox: {min, max}})"   # bbox kiểu trang truyền
TypeError: Cannot read properties of undefined (reading '1')
    at detectBodyForm (js/rig.js:1206)   # const H = bb.size[1]
```

`bboxOfPositions` (`js/rig.js:505-511`) trả `{min, max, size}`, nhưng
`measureModelBox` ở hai trang chỉ trả `{min, max}`. `rigFormOf` bọc lời gọi
detector trong `try/catch` nên lỗi bị nuốt lặng và fallback
`detectQuadruped` chạy thay. Bằng chứng trên trình duyệt: `rigForm.reason`
trước sửa luôn là chuỗi của fallback (`"body not longer than tall (ratio
0.87 <= 1.1) — looks biped"`, `ratio: 0.87`), **không bao giờ** là chuỗi
`"builder detector detectBodyForm …"`.

Node với bbox đúng hình (`{min, max, size}`):

| File | `detectBodyForm` | `detectQuadruped` (fallback) |
|---|---|---|
| boss1 | `monster-biped` / `rock-armored` (armor 0,98; ratio 0,87) | `human` (ratio 0,87) |
| soidown | `quadruped` (ratio 1,23) | `quadruped` (ratio 1,23) |

Cả hai detector đều cho verdict cổng như nhau trên hai file này
(human clip được phép trên cả `human` lẫn `monster-biped` — xem
`FORM_COMPAT` trong `js/packs.js`), nên lỗi bbox không tự nó gây ra cảnh
báo sai cho boss1 — nhưng nó làm chết toàn bộ integration detector, và
là lỗi duy nhất tìm được trong đường gọi bộ chặn.

Các giả thuyết khác đã kiểm và bác bỏ:
- (a) clip bị gán `kind`/`form` `quad-`: `data/packs.json` không có clip
  người nào mang field `form`; `generateProceduralClip` giữ nguyên
  `form`/`kind`; `importMocap` cho ra `kind: 'mocap'`, không có `form`
  → `clipForm` = `human` (kiểm bằng test Node trên đúng 14 animation
  của file boss1, §7).
- (c) gói mặc định là gói thú / kiểm chạy lúc nhập: gói mặc định là
  Attack Melee; lúc nhập không có block (bảng §4.1).
- Trang live `nguyenvu16592bb.github.io/Demo-Game3D/js/packs.js` đã đối
  chiếu: `clipForm`/`canPlayClip`/`QUADRUPED_PACK` **giống hệt local**.

## 5. Sửa (tận gốc, tối thiểu, phía gọi)

**Không sửa** `js/packs.js`, `js/rig.js`, `js/rig-quadruped.js`,
`js/app.js`, `js/viewer.js`, `js/playback.js`, `js/mapping.js`,
`js/retarget.js` và các file cấm khác. Chỉ sửa `measureModelBox` và
`rigFormOf` ở hai trang — mỗi trang **~13 dòng thêm + 4 dòng đổi**
(comment + code):

`tools/animation.html:560` và `tools/advanced-animation.html:387`
(trước):

```js
const bbox = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
```

(sau — thêm `size`, kèm comment LỖI 13):

```js
const bbox = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z],
  size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] };
```

Hiệu ứng: `detectBodyForm(positions, {bbox})` không còn throw;
`rigFormOf` dùng detector chính, fallback chỉ còn khi detector lỗi thật.
Không đổi hành vi chặn đúng: clip thú vẫn bị chặn trên rig người, clip
người vẫn bị chặn trên rig thú (xem §6).

**Hậu sửa — tỉ lệ trên banner:** các nhánh detector trong `rigFormOf`
trước đây ghi cứng `ratio: 0`, nên banner chặn hiện "tỉ lệ dài/cao —"
thay vì 0,87 (trước sửa, nhánh fallback ghi `det.ratio` nên banner hiện
0,87). Đã sửa cùng vòng: tính `bboxRatio = max(size[0], size[2]) /
max(size[1], 1e-6)` — **cùng công thức với `detectQuadruped`** — và dùng
nó cho cả 3 nhánh detector (2 × `ratio: bboxRatio`, 1 ×
`ratio: r.ratio ?? bboxRatio`). Banner sau sửa hiện lại "tỉ lệ dài/cao
0.87" (đã kiểm bằng ảnh, §6).

## 6. Kiểm lại (SAU sửa, trình duyệt thật)

Bằng chứng: `~/workspace/fix-boss1-walk-test/clipform13/repro11.json` +
ảnh `boss1-postfix-*.png`, `soidown-postfix-*.png`. 0 console error.

| File | Clip | `clipForm` → `rigForm` | Kết quả | Ghi chú |
|---|---|---|---|---|
| boss1 | `quad_walk` | `quadruped` → `monster-biped` | **CHẶN** (đúng) | `rigForm.reason: "builder detector detectBodyForm (big-belly)"` — detector đã chạy |
| boss1 | `basic_walk` | `human` → `monster-biped` | **PHÁT** | `adapted: true` |
| soidown | `basic_walk` | `human` → `quadruped` | **CHẶN** (đúng) | detector: `"builder detector detectBodyForm (quadruped)"` |
| soidown | `quad_walk` | `quadruped` → `quadruped` | **PHÁT** | |

nv2/nv3 không đụng tới (không sửa code phát/retarget; test Node
`test-quadruped-clips.js` §F vẫn pin chúng là human — xem §7).

**Ảnh banner chặn (đã chụp lại, tự xem):**
`boss1-blocked-banner.png` + `banner-state.json` (probe12, sau cả hai
sửa): banner hiện "Clip thú 4 chân không dùng cho rig người 2 chân —
hãy chọn gói Basic States / Combat / Wuxia. (rig đang tải: monster-biped
/ big-belly, tỉ lệ dài/cao 0.87 — builder detector detectBodyForm
(big-belly))" — tỉ lệ 0,87 đã hiện lại sau sửa bboxRatio; `rigForm.ratio`
trong state = 0,8661499192116792.

Lưu ý nhỏ: variant của boss1 khác nhau giữa hai cách đo — trình duyệt
`big-belly`, Node `rock-armored` — do lấy mẫu positions khác nhau
(browser tối đa 4000 verts theo từng mesh, Node theo accessor). **Form
`monster-biped` ổn định ở cả hai**; chỉ nhãn variant nhạy với lấy mẫu.
Không ảnh hưởng verdict cổng (cả hai variant đều là `monster-biped`).

## 7. Test

### 7.1. Test Node mới — `test/test-clip-form-gate.js` — **55 PASS / 0 FAIL**

Chạy: `node test/test-clip-form-gate.js` → ghi `test-clip-form-gate.json`.
Bao phủ:
- A) `clipForm`: null/`{}`/`walk`/`mocap` → human; `quad-*` → quadruped;
  field `form` thắng `kind`; các form exotic.
- B) Ma trận `canPlayClip` incl. case boss1 (human+human cho phép;
  quad+human chặn với **đúng từng chữ** câu user chụp; human+quadruped
  chặn với đúng câu ngược lại; rig `unknown` cho qua; exotic +
  `extraForms`).
- C) Hồi quy gói: `TOTAL_CLIPS` vẫn 81 trước đăng ký; sau khi đăng ký
  quad + other-forms, **cả 94 clip** (+ bản procedural) phân loại đúng
  form của gói mình (`generateProceduralClip` giữ nguyên form).
- D) File thật: boss1 không phải thú theo bbox (0,87) và
  `detectBodyForm` là human/monster-biped, không bao giờ quadruped;
  soidown là thú theo cả hai (1,23); verdicts cổng cho hai dạng rig đo
  được.
- E) Đúng 14 animation của file boss1 chạy qua **importMocap thật**
  (track dựng lại từ accessor GLB): cả 14 đều `kind: 'mocap'`, không có
  `form`, `clipForm` = human, phát được trên rig human/monster-biped.
- F) Mức source: hai trang wrap `Viewer.prototype.play`, có banner,
  đăng ký đủ 2 gói, gọi detector dạng `(positions, {bbox})`,
  `measureModelBox` trả bbox **có `size`** (2 check này FAIL trước sửa:
  51 PASS / 2 FAIL → sau sửa 53 PASS / 0 FAIL), và các nhánh detector
  trong `rigFormOf` mang `bboxRatio` để banner hiện tỉ lệ thay vì "—"
  (+2 check hậu sửa → **55 PASS / 0 FAIL**).

### 7.2. Toàn bộ suite — **HOÀN TẤT: 157/157 suite → 10.816 PASS / 4 FAIL (đếm theo runner chính)**

Chạy: `~/workspace/animation-redesign-test/run-full-suite.sh`
(baseline vòng này 8.341 PASS / 3 FAIL — baseline cũ, repo đã thêm test
mới và builder khác đã sửa code trong lúc vòng chạy). Log:
`~/workspace/fix-boss1-walk-test/clipform13/full-suite-after.log`
(có dòng `==== TOTAL: 10816 PASS / 6 FAIL, 157 suites ====` — 6 fail
là cách đếm của script resume-safe; runner chính đếm **4 fail**, xem
dưới).

Chạy xong sau 6 lần restart giết tiến trình (serial runner + bản
resume-safe `run-remaining.sh` — bỏ qua suite đã có trong log, đếm
chỉ dòng tóm tắt cuối mỗi file như runner chính). Lần chạy cuối cùng
(`suite-chunks7.log`) chạy hết 34 suite còn lại trong 16 phút không
bị giết. **Suite mới 0 fail.**

**4 fail thật còn lại (đều đã kiểm lại trực tiếp, không do sửa lỗi 13):**

| Suite | Fail | Nguyên nhân |
|---|---|---|
| `test-i18n.js` | 3 | Literal tiếng Việt cứng trong `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js` — có sẵn / builder khác |
| `test-fullsite-silent-refusals.js` | 1 | `optimizer: browser app guarded by #opt-results presence` — trang optimizer, builder khác |

**2 suite đóng góp 0/0 theo runner chính (không tính fail):**
- `test-multiform.js` — crash lúc import (`js/auto-rig.js` import bare
  `'three'`, repo không có `node_modules/three`); lần chạy thành công
  gần nhất 2026-12-01 02:31.
- `test-mocap-video.js` — **không phải fail**: bị `timeout 900` của
  script resume-safe giết (exit 124) vì suite này chạy > 15 phút
  (đo thật trên GLB nv2 + 240 frame landmarks + fix loop); runner
  chính không có timeout nên không đếm nó fail. Đang chạy lại riêng
  không timeout, log tại
  `~/workspace/fix-boss1-walk-test/clipform13/mocap-video-longrun.log`
  (chưa xong lúc báo cáo).

**Ghi chú về quá trình chạy:** runtime restart 6 lần trong phiên, mỗi
lần giết tiến trình chạy suite (serial runner bị giết ở suite 11, bản
resume-safe `run-remaining.sh` bị giết 5 lần ở ~24, ~27, ~30, ~118 và
~123 suite). Mấy suite đầu alphabet (`test-autogen*.js`) đo thật trên
file GLB nv2, mỗi suite 6–8 phút. Script resume-safe đã lưu ở
`~/workspace/fix-boss1-walk-test/clipform13/run-remaining.sh` — nó bỏ
qua các suite đã có trong `full-suite-after.log` (theo đúng cách đếm
của runner chính: chỉ dòng tóm tắt cuối mỗi file) và nối tiếp phần còn
lại; lần chạy cuối đã chạy hết 34 suite còn lại trong 16 phút.

**Lịch sử fail trong vòng (để đối chiếu, các dòng log stale đã làm tươi
lúc bổ sung lần 3):** lúc đầu chỉ có audit RED `glbcases` 17 fail;
giữa vòng xuất hiện thêm `quadruped-clips` 318/1 do builder khác sửa
`tools/advanced-animation.html` lúc 06:23:51 (bỏ import
`adaptClipToRig` ở dòng 343) — builder 13 không tự thêm lại import;
đến bổ sung lần 3 cả hai đã được builder khác sửa xong (glbcases 35/0,
quadruped-clips 319/0).

**Suite ưu tiên đã chạy riêng (liên quan trực tiếp sửa này), tất cả
0 fail** (log: `~/workspace/fix-boss1-walk-test/clipform13/priority-suites.log`):
`test-clip-form-gate.js` (mới) 55/0, `test-quadruped-clips.js` 319/0
(chạy lại lúc bổ sung lần 3, sau khi builder khác sửa xong),
`test-quadruped-rig.js` 82/0, `test-packs-12.js` 71/0,
`test-viewer-exact.js` 243/0, `test-mapping-normalize.js` 48/0,
`test-mocap-import.js` 48/0, `test-playback-loop.js` 34/0,
`test-retarget-tracks.js` 25/0, `test-clip-bake.js` 26/0,
`test-clip-smooth.js` 60/0, `test-advanced-animation.js` 60/0,
`test-animation-errors.js` 31/0, `test-animation-recheck.js` 86/0.

**`test-multiform.js` — 0/0 theo runner chính (không tính fail):**
crash lúc import vì `js/auto-rig.js` import bare `'three'` mà repo
không có `node_modules/three`. Log của bản resume-safe ghi `fail=1`
cho suite này chỉ là marker "crash, không có dòng tóm tắt" của script
đó (đặt fail=1 khi exit ≠ 0 mà pass=fail=0) — runner chính đếm nó 0/0.
Lần chạy thành công gần nhất: 2026-12-01 02:31
(`test-multiform.json` còn đó: boss1 → `monster-biped` /
`horned-humanoid`). Không sửa môi trường để tránh làm lệch tổng số so
với baseline.

**Lưu ý — test audit `test-advanced-animation-glbcases.js` (không phải do
vòng này):** file này là danh sách RED có chủ ý của đợt audit GLB-import
ngày 2026-12-01 (header ghi rõ "they FAIL on the current code and are the
fix round's target"). Nó fail 17/34 trên code hiện tại **trước** sửa lỗi 13
(không liên quan tới sửa này — sửa này chỉ chạm `measureModelBox` ở hai
trang; 17 fail kia thuộc các mục (a)–(h) của audit: elbow-bend, thứ tự
đăng ký gói, adapter Test Rig, autoMap, AdvProgress, import GLB…). Hai
điểm trong đó liên quan tới cổng chặn nhưng thuộc đợt audit, KHÔNG sửa ở
vòng này:
- `f4`: muốn `clipForm` tin `kind` hơn field `form` mâu thuẫn
  (kind `quad-*` + form `human` → phải ra `quadruped`). Hiện tại field
  `form` thắng (`human`). Không có clip thật nào mang cặp mâu thuẫn
  (clip quad có cả form lẫn kind đều là quad; clip người không có form),
  nên không ảnh hưởng lỗi 13 — quyết định thuộc về đợt audit.
- `f7`: các đường pose trực tiếp trên trang Advanced (MM live /
  transition / ragdoll / loco) đi qua `applyPose`, bypass hẳn
  `Viewer.prototype.play` nên không qua cổng chặn — lỗi thiếu cổng
  (ngược với lỗi 13), thuộc đợt audit.
- `h2`: `importAndRig` ở trang Advanced bỏ luôn 14 animation của file
  GLB nhập vào (chỉ giữ `{object, stats}`) — liên quan tới cảm nhận
  "tải boss1 14 clip" của user nhưng là trang khác, thuộc đợt audit.

## 8. Giới hạn còn lại + phần live cần browser task

- **Trang Advanced Animation chưa kiểm lại bằng trình duyệt thật** sau
  sửa (guard code giống hệt trang Animation; chỉ có check source Node ở
  §7.1-F). Cần browser task: mở `tools/advanced-animation.html`, nhập
  boss1, phát `basic_walk` (phải phát, rig `monster-biped`) và thử một
  clip Quadruped nếu select có (select được build trước khi đăng ký gói
  nên mặc định không có clip quad — kiểm luôn điểm này).
- **Kiểm điện thoại thật (live Pages)** sau khi coordinator đẩy: user
  mở trang, nhập boss1, bấm clip ở gói Basic States / Combat / Wuxia
  (phải phát) và clip Walk trong "Mocap của tôi" (phải phát); bấm
  `quad_walk` thì **vẫn** hiện cảnh báo — đó là hành vi đúng, không phải
  lỗi (clip thú không dùng cho rig người).
- **Nhắn user:** cảnh báo user chụp chỉ hiện khi bấm clip thú
  (`quad_walk`…); clip người của boss1 — gồm cả 14 clip trong chính file
  boss1 — đều phát được. Nếu user vẫn thấy cảnh báo khi bấm clip mà họ
  tin là clip người, cần tên clip + gói đã bấm (guard đã ghi lại
  `window.__quadGuard.lastBlock = {clip, form, rigForm, reason}` để đối
  chiếu).
- Môi trường VM lúc tái hiện rất tải (load avg 15–53, nhiều probe chạy
  song song): trình duyệt chết 3 lần giữa chừng, `setInputFiles` của
  Playwright timeout trên `#mocap-file-input` (đã vượt bằng CDP
  `DOM.setFileInputFiles`); các lần chạy lại đều cho cùng verdicts.
  Ảnh banner bị chặn trong `boss1-postfix-blocked-quad_walk.png` không
  lọt vào khung hình ở 1024×768 (banner nằm dưới vùng viewport) — đã
  chụp lại riêng bằng probe12: `boss1-blocked-banner.png` (tự xem,
  hiện đúng tỉ lệ 0,87) + `banner-state.json`.
