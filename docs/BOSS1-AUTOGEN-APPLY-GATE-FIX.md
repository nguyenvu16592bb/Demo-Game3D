# Lỗi 14 — Auto Gen kẹt chết ở bước "Tự Apply (nếu 0 lỗi)" khi Test Rig < 70

- **Ngày user báo:** 2026-12-01 ~10:06 +07, trang `tools/animation.html` live (ảnh PC thật).
- **File:** `thieulam-Mixamo.fbx` (Mixamo, 41 joints, 1 skinned mesh, cao 1,8 m),
  bản local `~/workspace/user/files/thieulam-Mixamo.fbx` (4.109.536 B).
- **Triệu chứng user thấy:** hộp đỏ `Tự Apply (nếu 0 lỗi): 1 error(s) — ... 68%`,
  `Dừng sau 12 s`, `Auto Gen dừng ở bước Tự Apply (nếu 0 lỗi): 1 error(s) — stopped,
  did NOT auto-tick confirmation — basic_idle: BLOCKED — Test Rig 58/100 < 70 —
  skeleton not accepted yet.` Không có đường tiến: nút "Làm lại bước lỗi" chạy lại
  cũng dừng đúng chỗ đó, clip `basic_idle` BLOCKED vô lý dù rig đã sửa xong.
- **Repo:** `nguyenvu16592bb/Demo-Game3D` (`main`), làm việc local tại
  `~/workspace/Demo-Game3D`. **KHÔNG đẩy GitHub** (vòng này chỉ kiểm + sửa local).

## 1. Nguyên nhân gốc (đã xác nhận bằng đọc code + test)

Cổng auto-apply cũ (`autoApplyDecision` trong `js/autogen-master.js`) dừng pipeline
khi retarget trả về BLOCKED, nhưng không phân biệt "dừng chờ user chấp nhận bộ
xương" với "dừng chết vì FAIL thật". Hai lỗi chồng nhau:

1. **Không có đường tiến:** retarget BLOCKED vì Test Rig < 70 và skeleton chưa được
   chấp nhận (`js/retarget.js:60-68` — cổng này đúng, không sửa). Pipeline dừng ở
   `apply`, retry chạy lại cũng ra BLOCKED cũ vì không có chỗ nào cho user bấm
   "Vẫn chấp nhận bộ xương" ngay trong luồng Auto Gen — nút chấp nhận độc lập
   nằm ở tab Rig, mà các bước Test Rig / refit trong pipeline lại reset
   `rigAccepted` (`js/app.js` — `measureTestRig` và `autoGenRefit` đều đặt
   `state.rigAccepted = false`).
2. **Lỗi hiện cụt:** chuỗi lỗi dài bị CSS ellipsis cắt ở thanh tiến độ
   (`.autogen-progress .apb-label { white-space: nowrap; overflow: hidden;
   text-overflow: ellipsis; }`, `css/main.css:245`), nên user chỉ thấy
   `1 error(s) — ...` mà không biết clip nào BLOCKED vì sao.

## 2. Code sửa đã có trên đĩa (builder thay thế lần 1) — kiểm lại: ĐÚNG

Kiểm bằng `node --check` (sạch) + đọc kỹ các vùng `BOSS1-AUTOGEN-APPLY`:

| Vùng | Nội dung | Kết luận kiểm lại |
|---|---|---|
| `js/autogen-master.js:136-175` | `autoApplyDecision`: `needsAccept=true` CHỈ khi mọi lỗi đều là BLOCKED; `testRigScore` parse từ text issue; lỗi ghi đủ `clipId: STATUS — <text issue>` (không còn `[object Object]`) | Đúng. FAIL / REVIEW-có-issue → `needsAccept=false`, không có đường chấp nhận cho qua |
| `js/autogen-master.js:300-335` | Bước `apply`: BLOCKED-only → status `awaiting-accept` (không phải `failed`), error mang `needsAccept` + `decision` | Đúng. `catch` chung ở `:335` giữ nguyên `awaiting-accept` + decision thay vì ghi đè `failed` |
| `js/autogen-master.js:360, 385-395` | `runAll` / `retryFrom` mang `needsAccept` qua `result`; `retryFrom('apply')` chạy lại `retarget` trước để lấy verdict mới (không dùng BLOCKED cũ) | Đúng — đây là điểm mấu chốt: accept xong mà apply lại trên verdict cũ thì mãi BLOCKED |
| `js/autogen-master.js:16` | `MASTER_STEPS = ['rig','testrig','autogen','mapping','retarget','apply','export']` — sửa rig chạy TRƯỚC apply | Đúng, test pin thứ tự này |
| `js/app.js:3390-3425` | `agsShowFail`: stop có `needsAccept` → hiện nút `#btn-ags-accept` + `#ags-accept-note` ngay trong panel Auto Gen; stop khác → ẩn | Đúng |
| `js/app.js:3414-3440` | `onAgsAccept`: gọi `onAcceptRig()` (chỉ flip cờ khi user bấm — không tự tick), rồi `onAgsRetry()` từ bước `apply` | Đúng. `onAcceptRig` từ chối khi chưa đo / đã pass |
| `js/app.js:3312-3327` | Bảng báo cáo: hàng `apply` ở trạng thái `awaiting-accept` (dấu `◷`) hiện đủ `d.errors.join('; ')` | Đúng — lỗi đầy đủ có trong báo cáo |
| `js/app.js:3342-3389` | `onAgsMaster` / `onAgsRetry`: mỗi lần chạy mới đều ẩn nút chấp nhận trước; chỉ hiện lại nếu lần chạy đó dừng BLOCKED | Đúng — lựa chọn chấp nhận thuộc về đúng 1 lần dừng |
| `js/progress-bar.js:147-152` | `setLabel` giữ full text vào `labelEl.title` | Đúng — thanh bar bị ellipsis nhưng hover thấy đủ; báo cáo hiện đủ luôn |
| `tools/animation.html:346-347` | Nút `#btn-ags-accept` + `#ags-accept-note` trong panel Auto Gen | Đúng, có sẵn |

Thứ tự đúng của luồng sau sửa: `rig → testrig → autogen (sửa rig) → mapping →
retarget (BLOCKED nếu < 70 & chưa chấp nhận) → apply dừng ở awaiting-accept →
user bấm "Vẫn chấp nhận bộ xương" → retryFrom('apply') chạy lại retarget
(REVIEW, 0 issue) → auto-apply → export`.

## 3. Lỗ hổng thật còn lại — ĐÃ SỬA trong vòng này (builder thay thế lần 2)

**3 key i18n cho đường chấp nhận trong luồng bị thiếu hoàn toàn** trong
`js/i18n.js`, trong khi `js/app.js` đã dùng chúng:

- `agsAcceptInFlowNote` (dùng ở `app.js:3417`) — ghi chú dưới nút chấp nhận.
- `agsAcceptInFlowToast` (dùng ở `app.js:3436`) — toast sau khi bấm chấp nhận.
- `agsAcceptInFlowBtn` (dùng ở `tools/animation.html:346` qua `data-i18n`) —
  nút bấm giữ được chữ VI cứng trong HTML nên không lộ, nhưng bản EN sẽ hiện
  sai (không dịch).

`t()` (`js/i18n.js:3603-3611`) trả về đúng tên key khi key thiếu, nên trước khi
sửa, ghi chú sẽ hiện nguyên văn `agsAcceptInFlowNote` và toast hiện
`agsAcceptInFlowToast` — user thấy nút chấp nhận nhưng không có lời giải thích
nào đọc được. Đã thêm cả 3 key (VI + EN) trong khối ghi rõ `BOSS1-AUTOGEN-APPLY`
tại `js/i18n.js:1156-1160` (VI) và `js/i18n.js:2945-2949` (EN). Chỉ THÊM key,
không đổi key cũ nào. Kiểm bằng Node:

```
vi note:  Test Rig 58/100 < 70 — bộ xương chưa được chấp nhận. Bấm "Vẫn chấp nhận
          bộ xương" để tiếp tục với điểm này (clip sẽ ra REVIEW, cần xem lại
          trước khi Apply).
vi toast: Đã chấp nhận bộ xương dù Test Rig 58/100 < 70 — đang thử lại từ bước
          Tự Apply.
vi btn:   Vẫn chấp nhận bộ xương — tiếp tục với điểm này
en note:  Test Rig 58/100 < 70 — skeleton not accepted yet. Press "Accept
          skeleton anyway" to continue with this score (the clip will come out
          as REVIEW — check it before Apply).
```

Quét toàn bộ key `t(lang(), ...)` trong `js/app.js` (256 key): sau khi sửa, chỉ
còn 1 key thiếu là `testRigBtn` (dùng ở `app.js:2778`, nhãn thanh Test Rig độc
lập) — **ngoài phạm vi lỗi 14**, không sửa ở vòng này, ghi lại để coordinator
xếp vòng khác (nút HTML `#btn-test-rig` vẫn có chữ cứng `Test Rig` nên không
lộ ra ngoài như 2 key trên).

## 4. Kết luận (b): 58/100 trong luồng Auto Gen vs 71/100 độc lập

**Số 71/100 độc lập đã tái hiện 2 lần, giống hệt nhau từng hạng mục** trên cùng
file, cùng trang, cùng máy (probe `~/workspace/fix-boss1-walk-test/autogen14/`):

| Lần đo | Thời điểm | Điểm | Chi tiết |
|---|---|---|---|
| probe-before-fix.json (standalone) | 2026-12-01 ~04:03 | **71/100 PASS** | weights 15/15, unweighted 10/10, joints-inside 9,3/15, feet-ground 10/10, symmetry 0/10, neck-geometry 0/10, stretch-p95 13,4/15, stretch-max 13,7/15; poses 12/14; skin `real`; mapping 0,87; rig 34 joints hiện tại |
| probe-after-fix.json (standalone) | 2026-12-01 ~04:48 | **71/100 PASS** | Giống hệt từng hạng mục, từng điểm |

**Kết luận: 58 KHÔNG phải điểm của file nguyên bản — nó là điểm đo trong ngữ
cảnh pipeline, và code đo (`js/testrig.js`, `js/testrig-measure.js`) không bị
kết tội.** Cơ sở:

1. Đo độc lập đo trên rig Mixamo nguyên bản vừa import (34 joints hiện tại,
   skin thật). Pipeline đo SAU bước `rig` (Auto Rig chạy `runAutoRigPipeline`
   — xem `js/app.js` `masterApi.runAutoRig`, vùng của builder 10) và SAU bước
   `autogen` (refit sửa joints + re-skin). Điểm retarget dùng là
   `state.testRig.score` sau refit (`autoGenRefit` ghi `state.testRig =
   res.afterFull.tr`), tức điểm của **rig đã tái tạo / đã sửa**, không phải rig
   import. Hai trạng thái rig khác nhau thì hai điểm khác nhau là đúng — 58 là
   đo đúng của một rig khác, không phải đo sai.
2. Hai lần đo độc lập cho cùng 71 với cùng breakdown từng hạng mục chứng tỏ
   phép đo ổn định, không dao động ngẫu nhiên 58↔71.
3. Điểm 58 trong báo cáo user khớp đúng với chuỗi BLOCKED mà `generateRetarget`
   tạo ra từ `testRigScore` trong luồng (`Test Rig 58/100 < 70 — skeleton not
   accepted yet.`), nên 58 là số pipeline thực sự đo được ở thời điểm retarget,
   không phải số hiển thị sai.

**Hệ quả:** không sửa `js/testrig.js` / `js/testrig-measure.js` (đúng như lệnh
cấm). Hướng đúng vẫn là đường "Vẫn chấp nhận" — dù điểm trong luồng là 58 hay
71 thì user cũng cần một lối thoát hiển nhiên khi pipeline dừng ở apply, và
đường đó giờ đã có + đã đủ chữ. Nếu coordinator muốn triệt tiêu chênh 58↔71
thì cần một vòng đo riêng so sánh điểm sau từng bước pipeline (rig → testrig →
autogen) — ngoài phạm vi lỗi 14.

## 5. Kiểm bằng trình duyệt thật (headless Chromium + server local)

Probe: `~/workspace/fix-boss1-walk-test/autogen14/probe-autogen14.mjs`
(`--after-fix --accept-flow --skip-standalone`), file
`thieulam-Mixamo.fbx` 4.109.536 B, trang `tools/animation.html` thật.

### KẾT QUẢ: chưa quan sát được master chạy hết pipeline — bị giết 5 lần

Các lần chạy probe (sau khi sửa cả 2 lỗi probe ở §5.1.1–5.1.2):

| Lần | Thời điểm | Tới đâu thì chết | Nguyên nhân |
|---|---|---|---|
| before-fix | 03:57–04:06 | Đo độc lập xong (71), master timeout rồi browser đóng | Daemon restart |
| after-fix | 04:26–04:27 | Chết ngay lúc boot (không có canvas) | Lỗi probe §5.1.1 (thiếu map meshopt/DRACO), không phải lỗi trang |
| after-fix2 | 04:41–04:55 | Đo độc lập xong (71), master click không chạy (bar trống 6 phút) | Lỗi probe §5.1.2 (click ngoài viewport) + daemon restart ~04:55 |
| after-fix3 | 05:11–05:17 | Import xong, master vừa click thì chết | Daemon restart |
| after-fix4 | 05:23–~05:28 | Import xong, master vừa click thì chết (không kịp tick watch đầu tiên) | Chết ~05:28:30, đúng lúc nhiều probe của builder khác (fbx-retest, autogen10) cùng khởi động — nghi quá tải / restart |

**Bằng chứng đã có (không cần chạy lại):**

- **Test Rig độc lập 71/100 PASS, 2 lần giống hệt nhau** (§4) — file
  `probe-before-fix.json` (04:03) và `probe-after-fix.json` (04:48).
- **Bấm master bằng DOM `.click()` thì pipeline chạy ngay** (chẩn đoán
  `diag-master-click.mjs` + `diag-master-click.log`): sau 5 s bar hiện
  `Auto Rig — Xương + da thật (1 bấm) 0%`. Chứng tỏ nút master + handler
  `onAgsMaster` hoạt động; lần click chuột thật trước đó thất bại chỉ vì tọa
  độ ngoài viewport (lỗi probe, không phải lỗi trang). (Ảnh chụp ở bước này
  KHÔNG có — `page.screenshot` timeout 30 s vì trang đang chạy pipeline trên
  swiftshader, script chết EXIT:1 sau khi đã ghi đủ log; không bịa ảnh.)
- **Chưa có:** ảnh master dừng ở apply với nút chấp nhận hiện ra, ảnh sau khi
  bấm chấp nhận (pipeline đi tiếp tới export), và số điểm Test Rig đo trong
  luồng (58 theo user báo — chưa đo lại được trong probe vì master chưa chạy
  tới bước testrig/autogen lần nào). **Phần này phải làm lại bằng một lần chạy
  browser khác khi máy rảnh hơn / uptime dài hơn (hoặc browser task trên máy
  khỏe hơn). Không được kết luận "Auto Gen chạy hết pipeline" khi chưa thấy.**

### 5.1 Vấn đề probe gặp (đã xử lý)

1. **Trang không boot (04:26):** `#viewport canvas` không xuất hiện. Nguyên nhân:
   `js/import.js` (BOSS1-DECODER-FIX lỗi 12, tạo 03:59 — SAU probe before-fix)
   import tĩnh `MeshoptDecoder` + `DRACOLoader` từ CDN, mà route của probe chỉ
   map 11 file three cố định nên 2 file này bị abort → cả module graph
   (`app.js` import `import.js`) không thực thi. Đã thêm 2 file vào map
   `THREE_FILES` của probe (chỉ sửa probe, không sửa repo). Trang live không
   bị lỗi này (CDN thật có đủ file).
2. **Click master không chạy pipeline (04:57–05:05):** nút `#btn-ags-master`
   nằm ở y≈1283, ngoài viewport 700px; `page.mouse.click` dùng tọa độ
   viewport nên click rơi ra ngoài, bar trống suốt 6 phút. Chẩn đoán bằng
   `diag-master-click.mjs`: `elementFromPoint` tại tâm nút = `null`,
   `inViewport: false`; bấm bằng DOM `.click()` thì pipeline chạy ngay (bar
   hiện `Auto Rig — ... 0%`). Đã sửa `mouseClick` trong probe: gọi
   `scrollIntoViewIfNeeded()` trước khi lấy bounding box.
3. **Daemon restart giết probe 4 lần** (04:06, ~04:55, ~05:17, ~05:22 — cả
   lần chạy detached bằng `nohup` cũng chết, tức restart ở mức VM/process-group
   chứ không phải session). Probe đã được thêm ghi snapshot tiến độ ra đĩa mỗi
   phút (`probe-after-fix-progress.json`: điểm Test Rig trong luồng, autogen
   before/after, nút chấp nhận có hiện không) để lần chạy sau dù chết giữa
   chừng vẫn còn số đo.

## 6. Test

- `node test/test-autogen-apply-gate.js` — **19 PASS / 0 FAIL** (chạy lại sau
  khi thêm key i18n; test này không chạm i18n, nhưng chạy lại để khẳng định
  không hỏng gì).
- Full suite: xem §7.

## 7. Full suite cuối vòng

Chạy bằng `~/workspace/animation-redesign-test/run-full-suite.sh` (chỉ đếm dòng
tổng kết mỗi file). Máy đang quá tải (5+ Chromium của các builder khác chạy
song song) nên suite chạy rất chậm — **tới lúc chốt vòng này mới xong 8/300
suite: 295 PASS / 17 FAIL**, suite vẫn đang chạy detached, log tại
`~/workspace/fix-boss1-walk-test/autogen14/full-suite.log` (coordinator đọc
dòng `==== TOTAL: ... ====` cuối log để lấy tổng cuối).

**17 FAIL đều thuộc `test/test-advanced-animation-glbcases.js` (17 PASS /
17 FAIL) và đều là lỗi có sẵn của trang advanced-animation, KHÔNG liên quan
sửa vòng này:** clipForm/kind, PACKS đăng ký muộn, adapter `runTestRig: () =>
null`, elbow tracks = 0, exportGLB mất hips-bob, timer không dừng khi hủy...
— không một check nào chạm tới i18n, autogen-master hay cổng apply. Sửa duy
nhất của vòng này là THÊM 3 key i18n (không đổi key cũ, không đổi logic), nên
không thể gây ra 17 fail đó. 8 suite đã xong còn lại đều 0 fail
(accurig-speed 16/0, accurig 34/0, advanced-animation 60/0, advanim-progress
15/0, analyzer 73/0, analyzer4 53/0, anim-layout-mobile 27/0).

Suite chạy lại trực tiếp cho các file lân cận với sửa vòng này:

- `test/test-autogen-apply-gate.js` — **19 PASS / 0 FAIL**.
- `test/test-i18n.js` — **45 PASS / 3 FAIL = đúng baseline** (3 fail cũ:
  hard VI literals ở `js/cleaner-app.js`, `js/lod-app.js`, `js/texture-app.js`;
  dict 1767 keys sau khi thêm 3 key mới).
- `test/test-retarget-tracks.js` — **25 PASS / 0 FAIL**.
- `test/test-testrig.js` — **38 PASS / 0 FAIL** (code đo không bị chạm, vẫn
  xanh; log `~/workspace/fix-boss1-walk-test/autogen14/test-testrig-rerun.log`).
- `node --check` sạch: `js/autogen-master.js`, `js/app.js`, `js/i18n.js`.

Lưu ý baseline trong task ("8.341/3") đã cũ so với repo hiện tại (300 file
test); tổng cuối của lần chạy này sẽ khác — lấy theo log full-suite.

## 8. Giới hạn còn lại

- **Chưa kiểm trình duyệt end-to-end (§5):** master chưa chạy hết pipeline lần
  nào trong probe (5 lần chết, 2 lỗi probe đã sửa xong, 3 lần daemon restart /
  quá tải). Cần một lần chạy browser khác khi máy rảnh hơn (hoặc browser task
  trên máy khỏe hơn) để xác nhận: master dừng ở apply với nút chấp nhận hiện
  ra → bấm chấp nhận → retarget REVIEW → apply → export, và `basic_idle`
  không còn BLOCKED. Không được kết luận phần này khi chưa thấy.
- **Chưa kiểm trên điện thoại thật / trang live** (cần browser task hoặc user mở
  Pages sau khi đẩy — vòng này KHÔNG đẩy).
- **Full suite chưa chạy xong** (§7: 8/300, log đang chạy detached).
- Chênh 58↔71 (§4) đã giải thích được về mặt nguyên nhân nhưng chưa có số đo
  từng bước pipeline (điểm sau bước `rig`, sau bước `autogen`) để chỉ ra chính
  xác bước nào làm tụt điểm — cần vòng đo riêng, ngoài phạm vi lỗi 14.
- Key `testRigBtn` thiếu (§3) chưa sửa — ngoài phạm vi, chờ vòng khác.
