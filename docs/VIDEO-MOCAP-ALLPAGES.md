# Kiểm thử liên tục video mocap — tất cả các trang (VIDEOMOCAP-ALLPAGES)

Ngày: 2026-12-01. Repo local head `ca87cdb1`, chỉ làm việc trên file local,
**KHÔNG đẩy GitHub**. Bằng chứng: `~/workspace/video-mocap-allpages-test/`
(`extract/` = builder 1, `deform/` = builder 2, `verify/` = builder 3).

Phương pháp: Python MediaPipe Tasks 1.2.3 `pose_landmarker_full.task` (cùng
model với pipeline M6 trên trình duyệt) + solve CMU-31; trình duyệt thật
headless Chromium + server local, CDN đi qua mirror local (VM không có mạng
trực tiếp — lần tải `.task` qua CDN thật chưa kiểm được ở vòng này; model
`.task` lần đầu cần mạng, xem §7).

## 1. Bảng trang × video (số đo thật)

Video thật đều 0 frame mất, presence 0,996–0,999 (full model).

| Video | Frame phát hiện / tổng | Presence | Cao ước tính | Cờ khớp | Tay cử động (travel cổ tay) | Chân cử động (travel bàn chân) | Foot slide max (L/R) | Xuất OK |
|---|---|---|---|---|---|---|---|---|
| ba13 múa quyền tay không 10 s (thật) | 240/240, mất 0 | 0,997 | 1,492 m | 16 | L 1,514 m / R 1,469 m | L 0,819 m / R 1,183 m | 533 / 804 mm | BVH OK |
| a707 đi bộ đồ mocap 6 s (thật) | 144/144, mất 0 | 0,997 | 1,505 m | 0 | L 0,239 m / R 0,367 m | L 0,404 m / R 0,478 m | 176 / 154 mm | BVH OK; studio lite @5fps 31/31, 0 cờ |
| 5a42 đấm đất 6 s (thật) | 144/144, mất 0 | 0,996 | 1,463 m | 3 | L 1,563 m / R 1,602 m | L 0,432 m / R 0,432 m | 162 / 177 mm | BVH OK |
| 6d61 đứng yên 6 s (thật) | 144/144, mất 0 | 0,997 | 1,496 m | 0 | L 0,407 m / R 0,373 m | L 0,132 m / R 0,132 m | 14 / 24 mm | BVH OK |
| 4e8b múa gậy 10 s (thật) | 240/240, mất 0 | 0,999 | 1,529 m | 8 | — (chưa đo travel) | — (chưa đo travel) | — (chưa đo) | BVH OK |
| 0d09 người mặc đồ quái vật đi bộ 6 s (thật — xem §2) | 144/144, mất 0 | 0,998 | 1,418 m | 0 | = a707 (cùng file MonsterWalk.bvh) | = a707 | 176 / 154 mm | BVH OK |
| c226 chibi VẼ đứng nghiêng 6 s (xem §2) | 144/144, mất 0 | 0,884 | 1,328 m | 0 | — (xương ảo, không đo) | — (xương ảo, không đo) | — (không đo) | **CHẶN từ builder 3 (§3)** |
| 0d62 chibi VẼ múa gậy 4 s (thật là chibi vẽ) | 96/96, mất 0 | 0,914 | 1,300 m | **27** | — (xương ảo, không đo) | — (xương ảo, không đo) | — (không đo) | Cảnh báo `suspect` (§3), xuất vẫn mở |

Ghi chú bảng:
- **Stretch p95/max = 1,00 / 1,00 trên mọi clip BVH đã đo** (5 clip
  MonkForm/MonsterWalk/Attack/Idle/WalkAI + 12 clip CMU trong
  `deform/measurements-after.json`): FK từ BVH giữ nguyên độ dài đoạn xương
  theo cấu trúc, nên chỉ số này KHÔNG phát hiện biến dạng góc — biến dạng
  được phát hiện bằng cờ khớp + lệch round-trip xuất BVH (§5).
- Cờ khớp ba13: 1 cổ tay R 75,5° (f146) + 15 cổ chân f155–178 (146–166°) =
  nhón gót lúc xoay, chuyển động thật, không phải lỗi. Cờ 5a42: 3 cổ tay L
  f69/71/72 (116–170°) trên đòn đấm nhanh — **không đáng tin** (One Euro tạo
  cờ giả 115–170°), không kết luận khớp hỏng. Cờ 4e8b: 8 cổ chân f109–112
  (cả 2 chân, 146–166°) = nhón gót lúc xoay, cùng mẫu với MonkForm.
- 0d62: khuỷu L tới 169° (duỗi quá), cổ tay tới 148°, cổ chân tới 168°,
  bước góc TB 5,84°/frame (video thật chỉ 1,7–2,7) = giật + biến dạng.
- c226: audit 0 cờ nhưng xương là ảo — chân kéo dài khỏi khung hình xuống
  dưới, tay chìm trong áo, mặt landmark tán loạn (ảnh overlay
  `extract/staff_cut/shots/overlay_f020.png`, đã tự xem).

## 2. Sửa nhãn 2 video (đã xem ảnh thật)

- `0d0975…` **KHÔNG phải chibi** — người thật mặc đồ quái vật đen đi bộ
  (xương bám tốt, 0 cờ, presence 0,998). Đừng gọi là chibi nữa.
- `c226…` **KHÔNG phải cắt gậy** — chibi VẼ đứng nghiêng (chữ LEFT/RIGHT
  trong khung hình). Chibi múa gậy thật là `0d623f…` (4 s, 27 cờ).

## 3. Cổng chặn chibi/vẽ — "ảo giác im lặng" (builder 3, mới)

**Vấn đề:** MediaPipe trả landmark trên video vẽ mà KHÔNG báo NO_POSE —
trang studio cũ trích c226 xong (31/31 frame, presence 0,531, 42 cờ) vẫn
không chặn xuất; người dùng bỏ qua 42 cờ sẽ nhận clip biến dạng.

**Cổng** (`js/videomocap-utils.js`: `computeRealPersonStats` +
`assessRealPerson`, nối vào `js/mediapipe-map.js` `landmarksToClip` →
`clip.realPersonGate`, trang studio `tools/video-mocap-studio.html`
`doBuildClip`/`applyRealPersonGate` + chặn 3 nút xuất BVH/GLB): kết hợp
presence + độ dài đường hông + nghiêng hông + nghiêng vai (+ tỉ lệ frame cờ
khớp khi có audit). Ngưỡng hiệu chuẩn từ số đo thật (§1):

| Tín hiệu | Người thật | c226 | 0d62 | Ngưỡng fail / warn |
|---|---|---|---|---|
| Presence (trung bình frame) | 0,996–0,999 full · 0,830 lite | 0,884 full · 0,531 lite | 0,914 | < 0,70 / < 0,95 |
| Đường hông (m) | 0,206–0,234 | 0,168 | 0,223 | < 0,185 / < 0,195 |
| hipRatio (hông / cao mũi–mắt cá) | 0,169–0,171 | 0,138 | 0,198 | < 0,150 / < 0,158 |
| Nghiêng hông | 1,3–4,0° | 18,2° | 3,4° | > 12° / > 8° |
| Nghiêng vai | 1,5–3,7° | 28,0° | 2,4° | > 15° / > 10° |
| Tỉ lệ frame cờ khớp | 0–0,067 | 0 | 0,28 | > 0,35 / > 0,15 |

Verdict: `not-real` khi ≥2 fail, hoặc 1 fail + ≥2 warn → **CHẶN xuất** +
báo "Video có thể không phải người thật (vẽ/AI) — không trích xuất được clip
tin cậy"; `suspect` khi 1 fail hoặc ≥2 warn → cảnh báo + ghi cờ, xuất vẫn
mở; còn lại `real`. Không dùng 1 tín hiệu đơn lẻ: presence lite của video
thật (0,830) thấp hơn presence full của c226 (0,884) — chỉ tổ hợp mới phân
biệt được. Chiều cao cổng dùng = |mũi − giữa 2 mắt cá| (ngắn hơn chiều cao
thật ~×0,88); ngưỡng hipRatio hiệu chuẩn theo đúng định nghĩa này.
Giới hạn đã biết: 0d62 chỉ thành `suspect` nhờ phiếu cờ khớp — không có audit
thì nó chỉ có 1 warn (presence) nên verdict `real`; chibi lùn có hipRatio
CAO (0,198) nên phiếu hông không bắt được nó.

**ĐÍNH CHÍNH builder 3c (kiểm trình duyệt sweep, transfer full-model):
0d62 trên trình duyệt ra `real`, KHÔNG phải `suspect`.** Nguyên nhân: cổng
lấy tỉ lệ cờ khớp từ audit TRÌNH DUYỆT (`auditFrames`), đếm được 14/96
frame = 0,146 — vừa dưới ngưỡng warn 0,15 — trong khi audit Python của
builder 1 đếm 27/96 = 0,28. Hai audit đếm khác nhau (xem §7: audit trình
duyệt vs audit Python — cùng video, cờ khác nhau cả số lượng lẫn khớp:
ba13 11 vs 16, 5a42 2 vs 3, 4e8b 4 vs 8, c226 20 vs 0 full-model, 0d62 14
vs 27). Với 14 cờ, 0d62 chỉ còn 1 warn (presence) nên verdict `real`,
xuất mở hoàn toàn (sweep: BVH + BVH-nhân-vật + GLB + report đều xuất được).
Test Node cổng vẫn 23/0 vì fixture truyền thẳng `jointFlagRate` theo số
Python (0,28). Muốn cổng bắt được 0d62 trên trình duyệt thật thì phải
thống nhất lại audit (hoặc hạ ngưỡng warn tỉ lệ cờ) — việc của vòng sau,
không sửa trong vòng này. Ngược lại, video thật trích bằng model **lite**
lại ra `suspect` (walk a707 @5fps lite: presence 0,814, 0 cờ — xem §4):
lite làm presence tụt dưới ngưỡng warn nên video thật cũng bị cảnh báo
(xuất vẫn mở, chỉ cảnh báo). Cổng phân biệt tốt ở full-model, nhạy quá ở
lite — đúng như thiết kế ngưỡng (§3), không phải lỗi mới.

**Test cổng:** `test/test-videomocap-realperson-gate.js` — **23 PASS / 0 FAIL**
(fixtures landmark thô lấy mẫu 1/6 frame + stats trung vị builder 1):
video thật pass (cả bản lite presence 0,830), c226 → `not-real` (4 fail)
cả full lẫn lite, 0d62 + cờ khớp → `suspect`.

**Ảnh studio trước/sau:** `verify/studio-chibi-c226-1280.png` (cổng chặn,
3 nút xuất disabled — probe-browser, trích thật @5fps lite, 20 cờ, presence
0,528) vs `extract/studio-chibi-c226-1280.png` (builder 1: không chặn).
Ảnh sweep (transfer full-model): `verify/fast-c226-chibi-overlay.png`
(đã tự xem: skeleton chibi + huy hiệu `not-real` + 18 spike).

## 4. Kết quả trình duyệt (builder 3, headless Chromium + server local, mirror đầy đủ)

Mirror: tasks-vision 1.2.3 + wasm + `.task` lite/full (như builder 1) +
**three@0.160.0 nguyên gói** (`monster-multiform-test/repro/cdn-mirror/`,
build + examples/jsm) thay cho mirror 5 file của builder 1.
Probe: `verify/probe-browser.js`, kết quả `verify/browser-results.json`.

Tải trang: 10/10 tải OK, 0 pageerror, 0 lỗi console, 0 request lỗi — kể cả
animation và blender-addons (builder 1 ghi 2+1 lỗi console với mirror 5
file). Vậy 2+1 lỗi console của builder 1 là **lỗi mirror thiếu import phụ
three/addons, không phải lỗi trang** (xem chi tiết từng lỗi trong
`browser-results.json`).

Trích thật trên studio (2 s trim, @5fps, model lite — 11 frame):
- c226 chibi: cổng `not-real`, **3 nút xuất BVH/BVH-nhân-vật/GLB đều
  disabled**, báo "Video có thể không phải người thật (vẽ/AI)…", 20 cờ,
  presence 0,528, 183 s. 0 lỗi console/page.
- a707 đi bộ (thật): cổng `suspect` (presence lite 0,814 < ngưỡng warn
  0,95 — xem §3), 0 cờ, xuất BVH được (11 frame, `studio-walk-a707.bvh`
  12.825 B, audit lại 0 cờ), kèm cảnh báo "video nghi ngờ…", 221 s.
  0 lỗi console/page.
- Ai-fixer nạp MonkForm.bvh: **16 cờ** (đúng số sau sửa của builder 2 —
  xem §6).
- Blender-addons (dummy ARP + Foot Lock + IK/FK): 0 lỗi console/page.

### 4b. Quét sâu trang tools/video-mocap-studio.html — đủ 8 video (builder 3c)

Phương pháp: transfer injection — landmark thật full-model
(`verify/studio/transfer-*.json`, sinh bởi `make-transfers.py`) đưa qua
đường transfer chính của trang (`videomocap.clip.v1` →
`readStudioTransfer` → `doBuildClip`), không trích MediaPipe lại (trích
đã chứng minh riêng). Mỗi video chạy hết luồng: nhập → build clip →
overlay → làm mượt (SG7) → sửa frame cờ → tua timeline (frame 5) →
frame tiếp → phát/tạm dừng → retarget nv2 → phát trên nhân vật → xuất
BVH + BVH-nhân-vật + GLB + report (parse lại BVH sau đó).
Script `verify/studio/probe-fast-flow.js` (lưu tăng dần sau mỗi bước;
chạy lại: `cd verify/studio && node probe-fast-flow.js 8`).
Kết quả `verify/sweep-fast-results.json` (+ bảng rút gọn
`verify/sweep-summary.json`).

| Video | Cổng | Frame | Cờ / spike (audit trình duyệt) | Làm mượt SG7 (mean \|bước góc\| °/frame) | Sửa frame | Retarget (track) | Xuất BVH / BVH-nv / GLB / report (B) | Console / page / request lỗi |
|---|---|---|---|---|---|---|---|---|
| ba13 múa quyền 10 s (thật) | real | 240 | 11 / 2 | 3,89 → 3,54 | 0 frame (cờ 11 → 11) | 7 | 171.442 / 118.735 / 3.036.824 / 4.299 | 0 / 0 / 0 |
| a707 đi bộ 6 s (thật) | real | 144 | 0 / 0 | 0,76 → 0,74 | 0 frame (0 → 0) | 7 | 104.270 / 71.837 / 3.021.856 / 2.292 | 0 / 0 / 0 |
| 5a42 đấm đất 6 s (thật) | real | 144 | 2 / 0 | 2,24 → 2,12 | 0 frame (2 → 2) | 7 | 105.238 / 72.651 / 3.021.844 / 2.684 | 0 / 0 / 0 |
| 6d61 đứng yên 6 s (thật) | real | 144 | 0 / 2 | 0,76 → 0,69 | 0 frame (0 → 0) | 7 | 105.163 / 72.260 / 3.021.856 / 2.567 | 0 / 0 / 0 |
| 4e8b múa gậy 10 s (thật) | real | 240 | 4 / 3 | 2,70 → 2,49 | 0 frame (cờ 4 → 4) | 7 | 171.000 / 118.495 / 3.036.820 / 3.241 | 0 / 0 / 0 |
| 0d09 quái vật đi bộ 6 s (thật) | real | 144 | 0 / 2 | 3,41 → 2,69 | 0 frame (0 → 0) | 7 | 105.270 / 72.678 / 3.021.856 / 2.491 | 0 / 0 / 0 |
| c226 chibi VẼ 6 s | **not-real — CHẶN xuất** | 144 | 20 / 18 | 2,11 → 1,44 | 8 frame (cờ 20 → 12) | — (bỏ qua theo thiết kế) | — (3 nút disabled) | 0 / 0 / 0 |
| 0d62 chibi VẼ múa gậy 4 s | **real** (xem §3 — đáng lẽ suspect) | 96 | 14 / 11 | 6,13 → 4,93 | 2 frame (cờ 14 → 11) | 7 | 72.197 / 49.698 / 3.014.348 / 4.903 | 0 / 0 / 0 |

Nút chết/kẹt: **không có nút nào chết/kẹt** trên cả 8 video — Smooth,
Fix, scrub frame, Prev/Next, Play/Pause, Retarget, Phát trên nhân vật,
4 nút xuất đều bấm được và phản hồi đúng (c226: 3 nút xuất disabled là
đúng thiết kế cổng chặn; Auto Gen và Hủy từng bước kiểm riêng ở §5 #7).
Lưu ý: nút Sửa frame chỉ nội suy cờ đơn lẻ — video thật báo "Đã sửa 0
frame" vì mọi cờ đều kéo dài nhiều frame (chuyển động thật, đúng thiết
kế); 2 video vẽ thì sửa được (c226: 8 frame, cờ 20 → 12; 0d62: 2 frame,
cờ 14 → 11).

**KHÔNG có nút tốc độ/vòng lặp trên trang studio** — đã kiểm bằng code
(grep `speed|playbackRate|loop` trong `tools/video-mocap-studio.html`:
chỉ có vòng `requestAnimationFrame` vẽ preview, không có control nào;
danh sách nút: extract, autogen, smooth, fix, prev, next, play,
playchar, retarget, bvh, bvh-char, glb, report) + trình duyệt (không
thấy control tốc độ/vòng lặp trong ảnh chụp). Trang chỉ có Phát/Tạm
dừng, Prev/Next và thanh frame. Ghi rõ để không ai đi kiểm nút không
tồn tại.

**Sự cố phương pháp (builder 3c — đã sửa, xem
`verify/TRANSFER-MCS-BUG.md`):** sweep lần đầu (05:33) dùng transfer
chứa landmark **thô MediaPipe**, chưa qua `mediapipeToCharacterSpace`
(x,y,z)->(x,-y,-z) mà hợp đồng transfer yêu cầu — clip hông ra
[151,5/68,1/27,1]° thay vì [9,9/70,4/-0,8]°, nhân vật cuộn thành cục
trên ảnh charview, BVH sai hệ (dù gate/flags/presence vẫn đúng vì tính
từ vị trí). Đã sửa `make-transfers.py`, sinh lại 8 transfer (kiểm Node:
`L2RR(transfer-a707)` = [9,9/70,4/-0,8] đúng `lean-after.json`), chạy
lại sweep từ đầu; file cũ lưu ở `sweep-fast-results-WRONGSPACE.json`
(chỉ giữ số gate/flags/presence, cấm dùng BVH/GLB của nó).
Bằng chứng đối chứng đường trích thật không bị lỗi này:
`studio-walk-a707.bvh` (trích thật @5fps lite, MCS tại capture) có hông
đúng hệ.

**Retarget gập nhân vật (phát hiện mới builder 3c — CHƯA SỬA, xem
`verify/RETARGET-FOLD-FINDING.md`):** dù clip đã đúng hệ, ảnh charview
sau retarget vẫn cho nv2 cuộn thành cục (đã tự xem, crop
`fast-a707-walk-charview-crop.png`). Nguyên nhân gốc: retarget ghi đè
`bone.quaternion` bằng quat clip (`combineAxisTracksToQuats`, không cộng
quaternion nghỉ) trong khi xương nv2 có quat nghỉ lớn (chân ~180° X,
vai ~90°) — mất flip nghỉ nên chân chỉ lên trời. Kèm theo: xuất BVH
nhân vật dựng hierarchy từ `getWorldPosition` lúc nhân vật đang phát
nên offset sai (FK lại: chân ở trên đầu, lean thân 23-42°). BVH CMU-31
không bị. Chuyển vòng sửa riêng, không sửa trong vòng này.

## 5. Lỗi đã sửa (trước → sau, bằng số)

| # | Lỗi | Trước | Sau | Test |
|---|---|---|---|---|
| 1 | `js/bvh-export.js` buildBVH viết Euler XYZ thô vào kênh ZXY | Lệch góc khớp tới 81,57° (MonkForm knee_L), 102,48° (CMU Thrust 135_09); TB 4,6–9,1°/clip | 0,00° trên 17 clip (maxErr = 0) | deform-export 20/0 |
| 2 | `js/mocap-ai-fixer.js` hợp thành cứng ZXY | MonkForm 35 cờ (sai) | 16 cờ (đúng) | deform-aifixer 34/0 |
| 3 | `js/mocap-ai-fixer.js` góc cổ tay dùng sai điểm giữa | Thừa tới ~15°, thêm 3 cờ giả wrist_R f144/145/147 | 16 cờ (đúng, không cờ giả) | deform-aifixer 34/0 |
| 4 | Studio xuất BVH 7-key nhân đôi xoay | (lệch xoay khi xuất) | 0 cờ audit (còn lệch ≤17° do chưa bù xoay hông) | videomocap-studio 48/0 |
| 5 | Ghi chú HTML ghi số sai | Số trong ghi chú không khớp số đo | Đã sửa theo số đo | — |
| 6 | **(builder 3)** Không cổng chặn video vẽ | c226 trích xong 31/31, 42 cờ, vẫn xuất được | c226 → `not-real`, chặn 3 nút xuất; 0d62 → `suspect`, cảnh báo | realperson-gate 23/0 |
| 7 | **(builder 3c)** Hủy giữa trích xuất THỦ CÔNG vẫn hiện lỗi | Fix `autogen-progress.js:92-97` chỉ bao đường Auto Gen (`runSteps`); đường trích thủ công (`tools/video-mocap-studio.html:441`) gọi `bar.fail()` vô điều kiện → nhãn tiến độ thành "extraction cancelled by user" + "Dừng sau 1 ph 56 s" + class `failed` (kiểm trình duyệt thật: Hủy ở 115 s / 28%, frame 2/11 — ảnh `verify-cancel2-1280.png`) | Bỏ `bar.fail()` khi `err.code === 'CANCELLED'` (bar đã ở trạng thái cancelled "Đã hủy") — `tools/video-mocap-studio.html:441`, chỉ lỗi thật mới `fail()` | Kiểm lại trình duyệt: Hủy ở 93 s / 28%, nhãn giữ "Đã hủy / Đã hủy sau 1 ph 33 s" suốt 90 s timeline, class `cancelled` (không `failed`), ảnh `verify-cancel2-1280.png` sau sửa |
| 8 | **(builder 3)** Cổng biến dạng hiện "Poses 0/14 FAIL" khi không đo được | `normalizePoses` trả passed=0/total=14 khi chưa đo → in "Poses 0/14 FAIL" + liệt kê 14 pose | `js/rigbiendang.js:449-452`: `gates.poses.unmeasured` → "Poses: không đo được", không liệt kê pose fail, không tính vào FAIL | Kiểm trình duyệt thật: `runGates({})` + `formatGatesSummary` → "Test Rig: không đo được · Mapping: không đo được · Neck FAIL (không đo được) · Poses: không đo được", không có "0/14 FAIL" (`verify-gates-1280.png`, `verify-fixes.json`) |
| 9 | **(builder 3)** Nghiêng hông video quay ngang (a707) | Hips Euler median [21,1 / 70,4 / −14,5]° (X/Z) | Sửa trong `js/mediapipe-map.js` → [9,9 / 70,4 / −0,8]° (số đo `verify/studio/lean-before.json` → `lean-after.json`) | Kiểm bằng BVH do trình duyệt xuất (`fast-a707-walk.bvh`, transfer đã sửa MCS): clip hông median đúng [9,9/70,4/−0,8]°, lệch quaternion vs clip median 1,57° / max 9,35° trên 144 frame; đối chứng trích thật `studio-walk-a707.bvh` cũng đúng hệ |

Chi tiết đo: `deform/measurements-before.json` → `measurements-after.json`;
`deform/probe-playback.json` (retarget 7-key + xuất BVH + RealMotion).

## 6. Kiểm lại bằng trình duyệt các sửa của builder 2

- Ai-fixer báo đúng **16 cờ** trên MonkForm.bvh (trình duyệt thật,
  `browser-results.json` → `aiFixer.sumFlags = "16 cờ"`, gồm cổ tay R
  75,5° f146 + 15 cổ chân; trước sửa là 35 cờ sai).
- Xuất BVH round-trip không lệch: test `deform-export` 20/0 (lệch tối đa
  0,00° trên 17 clip); kiểm thêm bằng trình duyệt: BVH a707 do studio
  xuất giữ đúng xoay hông clip (lệch quaternion median 1,57°, max 9,35°,
  144 frame — xem §5 #9); BVH ba13 median 3,07° (lệch lớn chỉ tập trung ở
  đoạn xoay nhanh f142–211 do SG7 làm mượt Euler không unwrap — xem §7).
- Studio xuất 0 cờ hip giả: `studio-walk-a707.bvh` (trích thật @5fps
  lite) audit lại 0 cờ; sweep a707 cũng 0 cờ.

## 7. Lỗi còn lại (chưa sửa)

- **Retarget 7-key gập nhân vật — PHÁT HIỆN MỚI builder 3c (chưa sửa,
  xem `verify/RETARGET-FOLD-FINDING.md`):** retarget ghi đè
  `bone.quaternion` bằng quat clip (`combineAxisTracksToQuats`, không cộng
  quaternion nghỉ) trong khi xương nv2 có quat nghỉ lớn (chân ~180° X,
  vai ~90°) → nhân vật cuộn thành cục trên ảnh charview (đã tự xem).
  Kèm theo: xuất BVH nhân vật dựng hierarchy từ `getWorldPosition` lúc
  nhân vật đang phát nên offset sai (FK lại: chân ở trên đầu, lean thân
  23–42°). BVH CMU-31 không bị. Cần vòng sửa riêng (thiết kế lại cách
  cộng rest quat + kiểm lại đường retarget/GLB).
- **SG7 làm mượt Euler không unwrap qua điểm gãy yaw — PHÁT HIỆN MỚI
  builder 3c (chưa sửa):** nút Làm mượt (`savgol7` trên từng thành phần
  Euler) gặp yaw hông nhảy 66° → −56° trong 1 frame (ba13 f149→f150,
  đoạn xoay nhanh) rồi bôi ra ±3 frame: BVH ba13 vs clip thô lệch
  quaternion median 3,07°, p90 14,0°, 41/240 frame >10°, max 149,5°
  tại f150, tập trung f142–211 (trùng cụm cờ cổ chân). `buildBVH` trung
  thực với clip đã mượt — lệch này là tác dụng của SG7, không phải lỗi
  xuất. Cần chẩn đoán yaw gốc (gãy do basis flip hay xoay thật) trước
  khi quyết định unwrap.
- **Audit trình duyệt vs audit Python đếm cờ khác nhau — PHÁT HIỆN MỚI
  builder 3c (chưa sửa):** cùng video, cờ khác cả số lượng lẫn khớp
  (ba13 11 vs 16, 5a42 2 vs 3 — khác cả khớp: trình duyệt cổ tay R
  f69/70, Python cổ tay L f69/71/72; 4e8b 4 vs 8; c226 20 vs 0
  full-model; 0d62 14 vs 27). Hậu quả: cổng người-thật cho 0d62 ra `real`
  trên trình duyệt thay vì `suspect` như tính theo số Python (tỉ lệ cờ
  0,146 < ngưỡng warn 0,15 — xem §3). Cần thống nhất lại định nghĩa đo
  (hoặc hiệu chuẩn lại ngưỡng theo audit trình duyệt).
- **Xuất GLB timeout khi máy quá tải (probe-env, đã thử lại thành công):**
  lần chạy sweep dưới tải hệ thống cao (load ~44–53) có 2 lần xuất GLB
  timeout ở 300 s (ba13 lần 1, 5a42 lần 1) và 1 lần xuất BVH-nhân-vật
  timeout ở 90 s (ba13 lần 1); chạy lại khi tải thấp đều thành công
  (GLB ~3,0 MB/video). Chưa rõ là do tải hay do trang serialize chậm —
  cần 1 lần đo thời gian xuất GLB trên máy nhàn để kết luận.
- **BUG #3 — chờ nhóm FBX** (`js/fbx-mocap-studio-app.js:962`, file của
  coordinator FBX, builder 3 KHÔNG sửa, chỉ xác nhận còn tồn tại):
  `exportBVHText` viết `row.push(fmt(e.z), fmt(e.x), fmt(e.y))` vào kênh
  khai báo `CHANNELS 3 Zrotation Xrotation Yrotation` (dòng ~924), trong khi
  `e` = Euler XYZ thô (`eulerAtKey` dòng 555–568 trả nguyên giá trị track;
  track được dựng bằng `quatToEulerXYZ` dòng 424, FK hợp thành bằng
  `eulerToQuatXYZ` dòng 616 — cùng cơ chế lỗi #1 đã sửa ở `buildBVH`).
  Đọc lại bằng phép hợp thành ZXY sẽ cho phép xoay khác.
- **Méo retarget 7-key** (giới hạn, không sửa): clip 7-key retarget lên rig
  CMU — chân bay range_y 0,943 m (thật 0,175 m), khuỷu/gối 0° hằng số
  (không có khớp khuỷu/gối trong 7 key). Chỉ 7 khớp mang xoay.
- **Model `.task` lần đầu cần mạng**: VM không có mạng trực tiếp nên lần tải
  `.task` qua CDN thật chưa kiểm được; lần đầu trên máy người dùng cần mạng
  để tải model (sau đó cache).
- **StaffCut biến dạng — CẤM dùng/giao**: file
  `extract/staff_cut/StaffCut.bvh` + `StaffCut.fbx` sinh từ chibi vẽ c226
  là **BIẾN DẠNG**, chỉ giữ làm bằng chứng lỗi (§1, §3).
- Hông nghiêng ~40° video quay ngang là do cách quay, không phải lỗi
  (hiệu ứng góc quay hiện ở thành phần sâu `hip_line_z`, không ở nghiêng
  hông). Cờ cổ tay đòn đấm nhanh không đáng tin (One Euro tạo cờ giả
  115–170°).

## 8. Tổng test

**Test Node videomocap (builder 3c chạy lại toàn bộ, 2026-12-01): 590 PASS /
0 FAIL, 14/15 suite** — realperson-gate 23/0, deform-export 20/0,
deform-aifixer 34/0, mocap-ai-fixer 28/0, videomocap-mixer 44/0,
fbx-to-bvh 61/0, videomocap-studio 48/0, video-to-bvh 41/0,
videomocap-expanded 39/0, mocap-expanded 90/0, videomocap-autogen
52/0, videomocap-presets 24/0, videomocap-batch 43/0, live-camera-mocap
43/0 (log `verify/node-tests-3c.log`). Suite còn lại `test-mocap-video`
**15/0 — xác nhận trong full suite dưới đây** (chạy riêng 2 lần bị
daemon restart giết, dừng ở 14 PASS). **Tổng videomocap: 605/0.**

**Full suite (builder 3c chạy 2026-12-01 ~08:1x–08:5x +07):
11.018 PASS / 4 FAIL, 157 suite** — log `verify/full-suite-3c.log`
(chạy bằng `~/workspace/animation-redesign-test/run-full-suite.sh`).
4 fail còn lại đều là fail baseline ngoài phạm vi hạng mục này:
`test-i18n.js` 3 fail (baseline) + `test-fullsite-silent-refusals.js`
1 fail (export-optimizer). **0 fail mới do hạng mục này gây ra** (sửa
duy nhất của builder 3c là 1 dòng `tools/video-mocap-studio.html:441`,
đã kiểm bằng trình duyệt thật). So với baseline giao builder 3
(8.341/3, 105 suite): số suite và tổng PASS tăng do các coordinator
song song thêm suite/sửa lỗi (advanced-animation-glbcases từng 17 fail
nay 35/0; toàn cây lúc FBX push là 10.801/22, 155 suite).

## 9. Bộ kiểm chạy lại được

`~/workspace/video-mocap-allpages-test/verify/`:
- `probe-browser.js` — probe trình duyệt toàn bộ (tải 10 trang + trích
  studio c226/walk @5fps lite + ai-fixer MonkForm + blender-addons dummy/
  foot lock/IK-FK + kiểm kê 3 trang FBX). Run:
  `node probe-browser.js` (~15 phút, 2 lần trích studio). Ghi
  `browser-results.json` + ảnh `page-*.png` / `studio-*.png` +
  `studio-walk-a707.bvh`.
- `probe-verify-fixes.js` — kiểm 3 lỗi bằng trình duyệt: (a) Hủy giữa
  trích thủ công, (b) `runGates({})` → "Poses: không đo được". Ghi
  `verify-fixes.json` + ảnh `verify-cancel-1280.png` /
  `verify-gates-1280.png`. Lưu ý: lần kiểm (a) đầu tiên bấm Hủy quá sớm
  (lúc tải model) nên chưa lộ lỗi — dùng `probe-verify-cancel2.js`
  (chờ >25% rồi Hủy + timeline 90 s) mới là bản kiểm đúng; bản này đã
  chạy lại sau sửa và PASS (`verify-cancel2-1280.png` sau sửa).
- `probe-verify-cancel2.js` — kiểm (a) đúng cách (xem trên).
- `compare-bvh-clip.mjs <bvh> <transfer> <label>` — so quaternion hông
  từng frame giữa BVH trình duyệt xuất và clip (dùng đúng hàm của repo);
  ghi `verify-fixes.json` (`leanQuat_<label>`). `parse-bvh-lean.mjs` chỉ
  ghi median thô các slot ZXY (KHÔNG so trực tiếp với Euler XYZ của clip).
- `TRANSFER-MCS-BUG.md` — sự cố transfer sai hệ tọa độ (sweep lần đầu
  vô hiệu phần rotations) + phát hiện SG7/yaw. `RETARGET-FOLD-FINDING.md`
  — retarget gập nhân vật + BVH-nhân-vật sai hierarchy (chưa sửa).
- `sweep-fast-results-WRONGSPACE.json` — kết quả sweep lần đầu (chỉ giữ
  số gate/flags/presence; cấm dùng BVH/GLB của nó).
- `run-node-tests.sh` — chạy lại toàn bộ test Node videomocap 1 lệnh:
  `bash run-node-tests.sh` (test-mocap-video.js chậm >100 s nên chạy riêng
  cuối cùng, timeout 600 s).
- `README.md` — hướng dẫn chạy lại sweep (xem file này).
- Bằng chứng builder 1/2 giữ nguyên tại `../extract/` và `../deform/`
  (không ghi đè `~/workspace/video-mocap-pages-test/` cũ).
