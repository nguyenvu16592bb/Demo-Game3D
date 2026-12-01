# BOSS1-REVIEW-SCRUB — Xem trước clip REVIEW + tua timeline (lỗi 7 + 9)

Trạng thái: **XONG, đã kiểm bằng trình duyệt thật** (builder 8 tiếp nối,
2026-12-01). Không đẩy GitHub (làm local, chờ duyệt).

## Lỗi gốc (code live cũ, head 237fba8c)

1. **Lỗi 7 — hộp thoại REVIEW không xem được clip đã retarget.** Hộp thoại
   Accept & Apply yêu cầu user "xem thực tế toàn bộ clip trên mesh đích
   rồi mới Accept" nhưng chỉ có nút "Đã xem — Accept & Apply" và "Hủy" —
   không có cách nào xem clip từ hộp thoại; nút ▶ Phát lại phát
   `state.previewClipId` (clip đã phát TRƯỚC khi Generate, độ lệch 0,0°).
2. **Lỗi 9 — timeline không tua được.** Kéo thanh trượt chỉ đổi giá trị
   slider: chữ thời gian kẹt "0.75 / 1.33s", bấm Phát thì phát tiếp từ
   0,75s chứ không từ vị trí kéo; núm trượt đứng yên 11,25 s; thẻ Walk
   luôn "Chưa chạy" dù đang phát.

## Luồng hiện tại (đã sửa)

### (A) Xem trước clip REVIEW — phát đúng clip đã retarget

`generateRetarget()` (`js/retarget.js`, builder 7) chỉ trả STATUS
(Ready / REVIEW / FAIL / BLOCKED) — **không có object "clip đã retarget"**
để phát. Clip đã retarget CHÍNH LÀ clip gốc phát qua bone map đích hiện
tại — đúng thứ `previewClip()` làm (`js/app.js` → `boneMapForPlayback()`
→ `viewer.play()`, cơ chế phát lỗi 3: wall-clock tick + `sampleTrackAt`).

- Hộp thoại REVIEW (`tools/animation.html` `#review-dialog`) có nút
  **"▶ Xem trước clip REVIEW"** (`#btn-preview-review` →
  `js/app.js onPreviewReview()` ~:330): đóng dialog trước (dialog modal
  che viewport, không đóng thì không thấy mesh), phát clip REVIEW đầu
  tiên (`firstReviewClipId`) qua `previewClip()`; quay lại Accept bằng
  Apply Selected (mở lại dialog khi `reviewConfirmed` là false).
- Nút ▶ của từng thẻ clip cũng đi qua `previewClip()` nên một clip đang
  ở trạng thái REVIEW phát qua nút ▶ cũng là phát retarget (ghi
  `state.lastPreview = { clipId, review: isReviewClip(...), at }` để
  phân biệt với phát clip thường).
- Nút "Xem trước" chỉ phát **một** clip REVIEW đầu tiên, không phát lần
  lượt tất cả các clip REVIEW (user bấm ▶ từng thẻ để xem các clip còn
  lại).

### (B) Tua timeline — seek thật

- `js/viewer.js seekTo(time)` (:419, marker `BOSS1-REVIEW-SCRUB`):
  đang phát thì đặt `p.time` + pose mesh ngay; đã dừng thì pose mesh
  theo `lastPlayed` (clip + bone map của lần `play()` gần nhất) và nhớ
  `_pendingSeek` làm điểm phát tiếp theo. Không viết lại cơ chế phát —
  `seekTo()` tái dùng `applyClipPose()` đã tách ra từ `tick()`.
- `js/app.js scrubToTimeline(frac)` (:393): MỘT điểm vào duy nhất cho
  slider input/change và phím Home/End — gọi `viewer.seekTo(t)`, cập
  nhật label + `pendingSeek` ngay, cả khi đang phát lẫn đã dừng.
- Phát tiếp tục từ vị trí kéo: `previewClip()` → `resolvePlayStartTime`
  (`js/review-scrub.js`): pending seek của ĐÚNG clip này thắng, không có
  thì phát từ 0; `viewer.play()` cũng tự resume từ `_pendingSeek` trong
  viewer. Nút Dừng / Phát lại xóa `pendingSeek` (phát lại = từ 0).
- Đồng bộ label + núm: `syncTimelineUI()` chạy MỖI rAF tick (nối sau
  `viewer.onTick` của deform guard, không thay thế) + interval 100 ms
  dự phòng; lúc kéo slider thì không ghi đè giá trị slider từ `p.time`
  (khỏi "giật" núm giữa chừng).
- Trạng thái thẻ: `syncClipCardStatus()` (interval 100 ms) + gọi trực
  tiếp trong handler Dừng (xem dưới) — clip đang phát đọc "Đang chạy",
  các thẻ khác giữ status retarget / "Chưa chạy".

### (C) Thẻ clip sau Dừng — sửa thêm ở vòng tiếp nối

Probe run4 đọc thẻ vẫn "Đang chạy" 500 ms sau khi bấm Dừng. Đo lại run5
cho thấy 2 nguyên nhân khác nhau:

1. **Đồng bộ chậm, không phải kẹt:** interval 100 ms bị throttle ~19x
   trên headless nên 500 ms chưa kịp chạy; ở +2000 ms thẻ đã về REVIEW,
   và không có lần phát nào tự sống lại trong 20 s.
2. **Nguy cơ sống lại thật:** `repairPlaybackWithEngine()` (deform
   guard, `js/app.js` ~4030) phát LẠI clip sau khi sửa bằng engine, và
   cổng phát lại chỉ kiểm tra `viewer._rbdPlayGen` không đổi kể từ lúc
   sửa bắt đầu — code tự ghi chú là không phân biệt được "engine tự
   `viewer.stop()`" với "user bấm Dừng". Nếu user bấm Dừng đúng lúc
   engine đang sửa, clip sẽ tự phát lại và thẻ quay về "Đang chạy".

Sửa tối thiểu trong handler Dừng (`js/app.js` `$('btn-stop').onclick`,
vùng timeline đã chạm từ trước):

- gọi `syncClipCardStatus()` ngay sau `viewer.stop()` — thẻ đổi trạng
  thái tức thì, không chờ interval;
- `viewer._rbdPlayGen = bumpPlayGeneration(viewer._rbdPlayGen)` (hàm
  thuần mới trong `js/review-scrub.js`) — user Dừng làm đổi thế hệ phát
  nên cổng phát lại của engine từ chối phát lại clip đó. Các lần
  `viewer.stop()` nội bộ của engine không qua nút Dừng nên không tăng.

## File sửa

| File | Đổi (builder 8 cũ) | Đổi (vòng tiếp nối này) |
|---|---|---|
| `js/viewer.js` | `seekTo()` :419 + marker :397, `lastPlayed`/`_pendingSeek`, `applyClipPose()` tách từ `tick()` | — |
| `js/app.js` | `previewClip()` ghi `lastPreview` + resume `pendingSeek` :284–315; `onPreviewReview()` :323–341; `syncTimelineUI()` :351 / `syncClipCardStatus()` :374; `scrubToTimeline()` :393–412; wiring nút Dừng/Phát lại :5643–5656, rAF sync :5681+, slider Home/End :5716+ | import `bumpPlayGeneration` :10; handler Dừng :5643–5655 (+9 dòng: `syncClipCardStatus()` + bump `_rbdPlayGen`) |
| `js/review-scrub.js` | module thuần mới: `seekTimeFromFrac`, `sliderValueFromTime`, `formatTimeLabel`, `firstReviewClipId`, `reviewClipIds`, `isReviewClip`, `clipCardStatus`, `resolvePlayStartTime` | `bumpPlayGeneration()` :125–133 (+9 dòng) |
| `test/test-review-scrub.js` | 25 check | +3 check `bumpPlayGeneration` → **28 check** |
| `tools/animation.html` | `#btn-preview-review` trong `#review-dialog` :481, slider `#timeline` :187 (đã có) | — |

Không chạm: `js/mapping.js`, `js/mocap-import.js`, `js/playback.js`,
`js/auto-rig.js`, `js/packs.js`, `js/retarget.js`, mọi file
mocap-skinbind / fbx-mocap / BOSS1-WALK-FIX. Không viết lại cơ chế phát.

## Số đo trình duyệt thật (boss1 SMOOTHED, 22 joints, Walk 1,20 s)

Probe: `~/workspace/fix-boss1-walk-test/review-scrub/probe-review-scrub-run6.mjs`
→ `review-scrub-report-run6.json` — **21/21 check PASS, 0 console error**.
Run5 (`review-scrub-report-run5.json`) đo cùng luồng trước khi sửa Dừng:
19/21 (rớt `knobMovesWhilePlaying` do lệch 1 khung + `cardRestoresAfterStop`
do đồng bộ chậm — cả hai đã giải thích/xử lý ở dưới).

### Xem trước REVIEW (clip basic_walk, status REVIEW)

| Đo | Số |
|---|---|
| Nút "Xem trước clip REVIEW": đang phát, `lastPreview.review=true`, dialog đóng | đúng clip REVIEW |
| Độ lệch khớp lúc đang phát (live, t=0,66 s) | **8,4°**, cổ tay R dịch 0,063 m |
| Đóng băng u=0,25 | **27,88°** (tay 27,88° / chân 27,88°), cổ tay R [-0,216, 0,230, 0,043], label 0,30 / 1,20s |
| Đóng băng u=0,75 | **27,88°**, cổ tay R [-0,431, 0,371, 0,253], label 0,90 / 1,20s |
| Tư thế u=0,25 ↔ u=0,75 | khác nhau rõ (tay/chân ngược pha — đã tự xem ảnh) |
| Nút ▶ thẻ clip REVIEW | đang phát, `review=true`, độ lệch **14,9°**, cổ tay R dịch 0,087 m |

Lưu ý đo: probe run4 cũ đo đóng băng u=0,5 chỉ **1,06°** — đó KHÔNG phải
lỗi: walk procedural dạng sin đi qua tư thế trung tính ở nửa chu kỳ
(chân/tay ≈ 0°, chỉ cẳng chân/cẳng tay ~1°). Đo lại ở 2 đỉnh u=0,25/0,75
mới là số thật (27,88° cả hai).

### Tua timeline (dừng + đang phát)

| Đo | Số |
|---|---|
| Tua dừng 25% (click chuột thật) | label **0,19 / 1,20s**, slider 16, tư thế đổi ngay (lệch khớp 23,52°, bàn chân R dịch 0,115 m so với rest), không phát |
| Tua dừng 75% | label **1,01 / 1,20s**, slider 84, lệch khớp 23,52° |
| Phím Home | label **0,00 / 1,20s**, slider 0, tư thế về rest (cổ tay R = rest) |
| Phát tiếp tục từ vị trí kéo | bấm Phát ở 75%: `p.time` lúc bấm **1,008 s** (không về 0), sau 1,5 s = 0,309 s (đã loop qua 1,2 s) |
| Núm trượt lúc đang phát | di chuyển, bám `p.time` trong ±8% (6 mẫu: 75/34/34/85/83/94) |
| Thẻ lúc đang phát | **"Đang chạy"**; thẻ khác giữ status retarget |

### Thẻ sau Dừng (sau sửa vòng này)

| Đo | Số |
|---|---|
| +300 ms sau Dừng | playing=false, thẻ **REVIEW** (run4/run5: "Đang chạy") |
| +2 s / +5 s sau Dừng | vẫn REVIEW, không phát lại |
| `_rbdPlayGen` | 6 → **7** sau Dừng (tăng đúng 1) |

### Layout

390 / 768 / 1280 / 1919: `overflowX=false`, nút dialog không chồng nhau.
Ảnh đã tự xem: `run6-review-preview-u25/u75` (tư thế ngược pha rõ),
`run6-scrub-stopped-25/75` (label 0,19 / 1,01 + núm đúng vị trí),
`run6-resumed-playing.png`, `run6-card-after-stop.png`,
`run6-layout-390/768/1280/1919.png` (toàn viewport, không clip phần tử —
bản sửa lỗi chụp của probe cũ).

## Test

- `node test/test-review-scrub.js`: **28 PASS / 0 FAIL** (trước vòng này:
  25/0; +3 check `bumpPlayGeneration`).
- `node --check` sạch: `js/app.js`, `js/viewer.js`,
  `js/review-scrub.js`, `test/test-review-scrub.js`.
- Test cũ liên quan chạy lại sau sửa: `test-playback-loop` 34/0,
  `test-viewer-scroll-autofit` 47/0, `test-idle` 16/0,
  `test-retarget-tracks` 25/0, `test-fbx-viewer` 86/0 — không đổi.

## Giới hạn còn lại

1. **Núm/label lệch đúng 1 khung hình** khi render chậm: `tick()`
   (`js/viewer.js` :496) gọi `onTick` (đồng bộ timeline) TRƯỚC khi
   `advancePlaybackTime` cập nhật `p.time` — deform guard cố tình cần
   thứ tự này (đo tư thế và `p.time` cùng một khung). Ở 60 fps trên điện
   thoại lệch 16 ms, không thấy được; trên headless SwiftShader ~1 fps
   mới đo ra (knob run5 lệch tới 1 mẫu). Không đổi thứ tự `tick()` vì đó
   là cơ chế phát lỗi 3 + vùng của guard; probe chấp nhận lệch 1 khung.
2. **Chỉ phát clip REVIEW đầu tiên** từ hộp thoại — các clip REVIEW còn
   lại xem bằng nút ▶ từng thẻ (cùng đường phát retarget).
3. **Engine repair chưa từng kích hoạt trong probe** (guard đo
   `maxDev 0`, attempt 1, không sửa): cổng chống phát-lại-sau-Dừng được
   kiểm bằng unit test + đo gen, chưa có lần chạy engine thật nào chứng
   minh đầu-cuối. Nếu user bấm Dừng đúng lúc engine đang sửa trên máy
   thật và clip vẫn phát lại thì báo lại — đó sẽ là lỗi của guard, ngoài
   vùng này.
4. Probe chạy trên headless SwiftShader (~0,4–2 fps, timer throttle
   ~19x): số "lệch 1 khung" và "đồng bộ chậm" là đặc thù headless; trên
   điện thoại 60 fps các độ trễ này nhỏ hơn nhiều. Chưa kiểm trên điện
   thoại thật.
