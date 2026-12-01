# ARP Video Mocap — nhập video làm motion capture trên tools/blender-addons.html

> Mục 1.11 "Video Mocap — nhập video làm motion capture" trong trụ ARP (pillar 1) của
> trang Blender Addons. Chạy hoàn toàn trong trình duyệt theo luật đo được —
> KHÔNG API key, KHÔNG model cloud.

## Luồng (1 bấm)

Nút **"Video → Mocap ARP (1 bấm)"** chạy 8 bước, hiển thị % + tên bước + ETA
(thời gian còn lại ước tính từ tốc độ khung/s; khi chưa ước tính được thì hiện
thời gian đã chạy) + nút **Hủy thật**:

1. Kiểm tra video (chỉ nhận MP4/WebM, file thật của người).
2. Tải model pose (.task, MediaPipe Tasks Vision Pose Landmarker).
3. Trích landmark 3D từng frame (fps 10, model auto).
4. Làm mượt (one-euro) + dựng clip (7 key: hips/spine/armL/armR/legL/legR/head,
   22 track = 7 key × 3 trục + hips bob đơn vị m).
5. Kiểm khớp (khuỷu/gối/cổ tay/cổ chân từng frame).
6. Solve BVH (31 khớp CMU).
7. Retarget lên rig ARP (mapping/playBoneMap/armAxes của trang) + kiểm biến dạng.
8. Hoàn tất — clip vào danh sách, phát được, xuất được.

Bấm **Hủy** dừng ngay: AbortController đưa signal vào bước trích xuất, các bước
sau kiểm signal trước khi chạy, không chạy ngầm tiếp. Thông báo hủy là
"Đã hủy theo yêu cầu của bạn" — KHÔNG ghi là lỗi.

## Clip video trong trang

- Hiện trong dropdown `#ba-clip` dạng `video:<id>`, nhãn
  `[video] tên — tin cậy x% — n cờ`, và trong danh sách riêng mục 1.11 (bấm chọn,
  bấm đúp để phát).
- Phát trên rig ARP bằng `playClipOnRig` (clip đã retarget; fallback clip gốc
  chưa retarget nếu module retarget chưa có trên máy chủ).
- Ghi nguồn `video` + cờ kiểm khớp + độ tin cậy trong nhãn và trong kết quả kiểm.
- **Xuất BVH** (tên file theo `videoFileNames`) và **Xuất GLB nhân vật + clip**
  (qua `exportGLBWithClip` sẵn có). Trình duyệt **không xuất FBX trực tiếp** —
  xuất GLB rồi import vào Blender để xuất FBX.
- **Cổng real-person:** clip bị chấm `not-real` (video vẽ/AI, ví dụ chibi) thì
  **chặn xuất BVH/GLB** và hiện rõ lý do; vẫn phát thử được để xem.

## Đo biến dạng (mục 7)

- Cờ khớp: từ `auditAngles`/`LIMITS` (video-to-bvh-solve.js); **nặng** khi vượt
  biên giới hạn > 10°.
- Giãn chi: lệch % độ dài chi so với median của chính nó qua các frame
  (8 đoạn tay/chân) — fail > 10%, review > 5%.
- Trượt chân: fail > 150 mm, review > 50 mm. Đo từ quỹ đạo cổ chân landmark
  (track leg là góc xoay, không ra mét); nếu trang truyền quỹ đạo bàn chân trên
  rig thật (`clip.footTrajL/R`) thì ưu tiên dùng quỹ đạo đó.
- `motionRangeDeg` chỉ là biên độ chuyển động, **không bao giờ gây fail/review
  một mình**.
- `fail` = cờ nặng, hoặc giãn chi > 10%, hoặc trượt chân > 150 mm.
  `review` = cờ nhẹ, giãn chi > 5%, trượt chân > 50 mm, hoặc không đủ dữ liệu.
  Còn lại `ok`.
- **Đo cử động thật:** sau khi phát clip đã retarget, lấy mẫu vị trí xương
  cổ tay/cổ chân trên rig thật trong tối đa 3 s đầu (bài học boss1 Walk: clip
  có chuyển động trong file nhưng trang không phát ra).

## File

| File | Vai trò |
| --- | --- |
| `tools/blender-addons.html` | Mục 1.11 trong `#ba-p1` (khu vực ARP), sau 1.10 |
| `js/blender-addons.js` | Nối luồng 1 bấm, dropdown `video:`, Phát/BVH/GLB, cổng chặn xuất |
| `js/ba-arp-videomocap.js` | (mới) Cầu nối pipeline video có sẵn: trích → clip → audit → BVH → tóm tắt → cổng chặn |
| `js/ba-arp-videomocap-retarget.js` | (mới) Retarget lên rig ARP + đo biên độ khớp + đo quỹ đạo xương + kiểm biến dạng |
| `js/i18n.js` | Thêm 9 key trong khối `ARP-VIDEOMOCAP` (VI + EN) |
| `test/test-ba-arp-videomocap.js` | Test module cầu nối — **31 PASS / 0 FAIL** |
| `test/test-ba-arp-videomocap-retarget.js` | Test module retarget — **37 PASS / 0 FAIL** |

Tái dùng bằng import, KHÔNG viết lại trích xuất tư thế: `js/mediapipe-map.js`
(`landmarksToClip`), `js/mediapipe-capture.js` (`extractFromVideoFile`),
`js/video-to-bvh-solve.js` (`solveClip`, `solvedToBVH`, `auditAngles`),
`js/video-to-bvh-core.js` (`videoFileNames`), `js/videomocap-utils.js`
(`estimateEta`, `classifyVideoError`), `js/rigbiendang.js`
(`detectDeformation`, chỉ import). Module retarget được lazy-load
(`arpvmRetargetModule`) để file 404 không giết cả module trang — bài học
2026-12-01 (js/quadruped-rig.js).

## Giới hạn trung thực (ghi trong UI mục 1.11)

- File model pose (.task) cần mạng lần đầu tải về (đã tải thì dùng cache).
- Quay nghiêng làm hông nghiêng theo — đó là tư thế thật trong video, không
  phải lỗi rig.
- Cờ cổ tay khi đấm nhanh không đáng tin (MediaPipe mất tay ở tốc độ cao) —
  chỉ ghi lại, không "sửa" bừa.
- Video vẽ/AI (chibi) bị chặn xuất.
- Trình duyệt không xuất FBX trực tiếp.
- BVH solve dùng fps mặc định 24 (khác fps trích xuất 10) — ngưỡng spike tính
  theo deg/s chịu ảnh hưởng (ghi rõ ở kết quả, không tự thêm tham số vào module).
- Clip tổng hợp (T-pose) bị gate `not-real` đúng luật (hip-line 0,18 m
  < 0,185 m) — test Node không kỳ vọng `real` trên frame tổng hợp.

## Kết quả kiểm

### Test Node (chạy lại 2026-12-01)

| Suite | Kết quả |
| --- | --- |
| test-ba-arp-videomocap.js | 31 PASS / 0 FAIL |
| test-ba-arp-videomocap-retarget.js | 37 PASS / 0 FAIL |
| test-blender-addons-real.js (hồi quy, ba-real.js không sửa) | 57 PASS / 0 FAIL |

### Kiểm trình duyệt với video thật

**CHƯA LÀM ĐƯỢC trong vòng này.** Builder kiểm trình duyệt chết do daemon
restart 3 lần liên tiếp (builder 3, 3b, 4 — runtime mất ổn định 2026-12-01
04:1x–04:5x). Cần kiểm bằng browser-task / trình duyệt thật:

- Mở live `tools/blender-addons.html`: 0 console error lúc tải, mục 1.11 hiện
  đúng ở 390/768/1280/1919 (không tràn, không nút chồng).
- Nhập nv2_Rigged.glb + boss1, chạy 1 bấm với video thật
  (`~/workspace/user/media_library/video/`): ba13 monk form 10 s, a707 walk
  6 s, 5a42 attack 6 s, 6d61 idle 6 s — đo frame trích được/mất, presence,
  cao ước tính, cờ khớp, foot slide, clip retarget có làm mesh cử động thật
  không (cổ tay/chân qua các pha), BVH/GLB xuất ra đọc lại được.
- Video gậy 4e8b CHỈ kiểm trích/kiểm biến dạng, KHÔNG làm clip Staff FBX
  (user đã nói để sau).
- Video chibi AI 0d09 phải báo lỗi rõ ràng / chặn xuất, KHÔNG ra clip biến dạng.
- Kiểm nút Hủy giữa lúc trích xuất dừng thật, không chạy ngầm tiếp.
- Kiểm Xuất GLB khi chưa chọn clip nào (S.clip null, dropdown rỗng) không crash
  — `exportGLBWithClip` gọi `adaptClipToRig(selectedClipFromDropdown())`;
  nếu `adaptClipToRig(null)` throw thì đó là code cũ ngoài phạm vi vòng này,
  cần ghi lại riêng.

Bằng chứng: `~/workspace/arp-videomocap-test/` (test .json + full-suite.log).
