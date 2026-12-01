# Fix: sample pose luôn đọc frame 0 — trang Motion Capture + Skin Bind Studio

Ngày: 2026-12-01 (vòng 1 + vòng 2). Repo: `~/workspace/Demo-Game3D`. KHÔNG đẩy GitHub.
Chỉ sửa `js/mocap-skinbind-page.js` + thêm `test/test-mocap-skinbind-samplepose.js`.

## Nguyên nhân thật

`samplePoseAt(t)` và handler scrub timeline dùng pattern:

```js
state.mixerAction.play(); state.mixerAction.paused = true; state.mixer.setTime(t);
```

Nhưng three r160: action đang `paused` thì `_updateTimeScale()` trả 0,
nên `mixer.setTime(t)` luôn đánh giá ở t=0 bất kể `t` nào (`play()` không
xóa `paused`; chỉ `reset()`/`stop()` mới xóa). Hậu quả: `auditClip` đọc tư
thế frame 0 cho mọi mẫu, scrub timeline không đổi tư thế.

## Cách sửa

Cùng cách `js/ik-studio-app.js` đã làm — `play(); paused = false; setTime(t)`,
KHÔNG pause lại sau `setTime`, vì vòng render của trang chỉ gọi
`mixer.update` khi `state.playing` (viewer.onTick), mà đường sample đặt
`playing = false` nên tư thế giữ đúng.

1. **Handler scrub timeline** (`$('msb-timeline').addEventListener('input')`):
   `paused = true` → `paused = false` trước `setTime(t)`.
2. **`samplePoseAt(t)`**: như trên, thêm `state.playing = false` + nhãn nút
   `▶ Phát` (đường click dòng audit gọi `samplePoseAt` trực tiếp nên cần
   dừng phát lại tại đây; `auditClip` / nút đo tay vung đã có `playing=false`
   từ `buildPlaybackClip`).
3. **Cạnh biên wrap (vòng 2)** — `clampSampleTime(t)` mới, dùng ở cả 2 chỗ:
   LoopRepeat (mặc định của trang) wrap `t=duration` về frame 0 (three r160:
   `_updateTime` lấy `time % duration`, kể cả khi `clampWhenFinished=true`),
   nên mẫu audit cuối và scrub kéo hết cỡ vẫn đọc frame 0. Kẹp
   `t = min(t, dur - 1/60)` — 1 khung hình render trước cuối clip, nhỏ hơn
   nhiều so với khoảng keyframe (≥1/30 s) nên tư thế cuối sai ≤ ~1,5°.
   Kẹp này cũng tránh chạm đúng cuối clip khi LoopOnce+clamp (three tự đặt
   `paused=true` ở cuối, làm nút Phát kẹt — bug riêng, xem dưới).

Không đổi: nút Phát/Tạm dừng vẫn giữ `paused = true` khi tạm dừng (toàn file
chỉ còn đúng 1 chỗ `paused = true`).

## Số đo trước / sau

Node, three r160 thật, clip khuỷu 0→90°/1 s (test
`test/test-mocap-skinbind-samplepose.js`):

| Đo | Trước | Sau |
| --- | --- | --- |
| Sample t=0,5 s (pattern cũ) | 0,00° | **45,00°** |
| Sample t=1 s, LoopOnce+clamp | 0,00° (wrap) | **90,00°** |
| Sample t=dur, LoopRepeat đã kẹp | 0,00° | **88,50°** (kẹp về 0,9833 s) |
| Audit khuỷu t=0 / 0,5 / 1 s | 180° / 180° / 180° | **180° / 135° / 90°** |
| Scrub 0,2 s / 0,8 s | cùng tư thế | **162° / 108°** |
| Giữ tư thế sau 30 frame render | — | **45° → 45°** (playing=false) |

Trình duyệt thật (Playwright headless, server local, three route về vendor
local, bản local đã sửa — không phải bản live cũ): boss1 GLB
(`boss1_rigged_14clips_11_ttih.glb`, 3.707.512 B, 22 xương, 1 skinned mesh)
+ clip CMU Walk `02_01.bvh` (2,86 s, map 23/23 role, 100%) và Wave
`111_37.bvh` (2,70 s):

- Scrub 0 / 500 / 1000 → nhãn giờ `0.00 / 1.43 / 2.84 s` (Walk) và
  `0.00 / 1.35 / 2.68 s` (Wave) — số cuối là `dur − 1/60`, tức kẹp đã chạy
  trên trang thật. Ảnh viewport 3 thời điểm (xem
  `~/workspace/mocap-skinbind-samplepose-fix/shots-v2/`): Wave cho 3 tư thế
  khác nhau rõ ràng — nghỉ (tay xuôi) → giữa (tay giơ cao vẫy, người xoay)
  → cuối (tay giơ ở góc khác, tay kia dang ngang).
- Đo tay vung qua `samplePoseAt` toàn clip: Walk cổ tay trái 5,45 m /
  phải 5,98 m; Wave trái 1,46 m / phải 1,91 m — tư thế đổi thật theo t,
  không còn đông cứng ở frame 0.
- **0 console error, 0 page error, 0 failed request** (3 lần chạy probe).
- 4 cỡ 390 / 768 / 1280 / 1919: `scrollWidth == innerWidth` (không tràn
  ngang), 10 nút chính hiện đủ, **0 cặp nút chồng nhau**.

Test chạy lại: samplepose **38/0** (vòng 1: 30/0, vòng 2: +8 check kẹp),
core **66/0**, bones **77/0**; `node --check` sạch cho cả 2 file.

## Giới hạn còn lại (đo bằng số, chưa sửa — ngoài phạm vi vòng này)

1. **Nút Phát không resume sau Tạm dừng** (three r160, có sẵn): `play()`
   không xóa `paused`. Cần vòng riêng; không đụng handler nút này.
2. **Clip Walk bay khỏi khung hình**: track hông Y của `02_01.bvh` tăng
   0 → +0,78 m giữa clip (đo thật qua `importMocap`: `min −0,20 / max
   +1,09 m`; gốc là kênh Y của BVH tăng 16,70 → 17,50 đơn vị, trang cộng
   thẳng vào Y theo đơn vị mét). Scrub 500/1000 của Walk đều ngoài khung
   (chỉ còn mép đầu) nên ảnh Walk không dùng để so 3 tư thế — đã kiểm lại
   bằng clip Wave (`111_37`, dY=0,01, đứng yên trong khung). Sửa thuộc
   vòng retarget/import riêng.
3. **Khuỷu/gối hằng số trên clip BVH**: định dạng proc clip chỉ map 1 xương
   mỗi chi (cánh tay trên / đùi) + chuỗi cột sống + đầu — clip 22 track
   không có track cẳng tay/cẳng chân nào, nên góc khuỷu/gối luôn bằng tư
   thế nghỉ (boss1: khuỷu 159,9°, gối 171,5° trên cả 85 mẫu audit Walk và
   81 mẫu Wave). Vì vậy audit báo "85/85 mẫu có cờ" là do tư thế nghỉ
   vượt ngưỡng (khuỷu >155°, gối >150°), không phải do sample. Muốn audit
   khuỷu/gối đổi theo t thì retarget phải map thêm cẳng tay/cẳng chân —
   vòng riêng.
