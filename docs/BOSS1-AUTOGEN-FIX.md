# BOSS1-AUTOGEN-FIX — Lỗi 8 + Lỗi 9 (tools/animation.html, tripo_convert_nhanvat1.glb)

> Builder 8+9 lần 6 (2026-12-01). TUYỆT ĐỐI KHÔNG đẩy GitHub.
> Hoàn thiện vòng 6 (lỗi 9 đã sửa + test 17/17; lỗi 8: mọi đường chạy
> được trong Node đều minh oan — xem "Kết luận lỗi 8" bên dưới).

## Bối cảnh gốc (ảnh PC thật của user, 09:34)

- File `tripo_convert_nhanvat1.glb` (mesh-only, 35.111 verts, 64 joints sau khi tạo rig).
- **Lỗi 8:** hộp đỏ `Auto Gen lỗi: Cannot read properties...`, thanh đỏ 67%,
  `Dừng sau 23 ms`, message bị cắt.
- **Lỗi 9:** luồng `Mocap từ video (MediaPipe)` chạy xong 9/9 (100%, 10 s) nhưng
  nhân vật trong viewport vẫn đứng yên tư thế nghỉ, không cử động.

## Lỗi 8 — chẩn đoán

### Giả thuyết builder lần 3: SAI (đã bác bằng repro)

Giả thuyết: `autoGenRig` ném `Cannot read properties of null (reading 'map')`
trên input `skinJoints=null / skinWeights=null` (rig sinh ra chưa bind).

Repro Node `~/workspace/fix-boss1-walk-test/autogen89/node-autogen89-standalone.mjs`
(chạy lại lần 4, log `node-autogen89-standalone-run4.log`):

- Input: `verts=35111 joints=64 segments=63 skin=null` (rig `standard64` sinh ra).
- Kết quả: `round 1: before=69/12 after=73/14 improved=true
  fixes=["joint-fit","mirror","destack","reskin"] (125.7s)`, `CHUNKED-DONE`, exit 0.
- **Kết luận: `autoGenRig` xử lý được skin=null, không ném lỗi.**
  Baseline skin=null (69/12 → 73/14) khác baseline skin thật (61/8 → 82/14)
  nhưng vẫn chạy và cải thiện.

### 67% là bước nào — đã xác định bằng code

- `Dừng sau 23 ms` khớp chính xác i18n `pbStopped: 'Dừng sau {dur}'`
  (`js/i18n.js:1243`) → thanh lỗi là một `ProgressBar` (`js/progress-bar.js`,
  `fail()`), class `failed` → thanh đỏ (`css/main.css:254`; label FAIL wrap
  nhiều dòng từ vòng 6, `css/main.css:258`).
- Message bị cắt: `.apb-label` có `overflow:hidden; text-overflow:ellipsis;
  white-space:nowrap` (`css/main.css:245`) — label lỗi dài bị cắt bằng dấu `…`
  (chính `progress-bar.js` cũng ghi chú vấn đề này, chỉ giữ full text ở `title`).
- 67% = đúng 2/3 vòng của bar `bar.start(3, ...)`:
  `onAutoGen` (`js/app.js:3033`, `onRound(done,3)` → 2/3 = 66,67% → 67%),
  hoặc `onAgsWeights` (`js/app.js:4474`, cùng total=3).
  Thanh videomocap riêng (`#videomocap-autogen-bar`, fill xanh `#2e9e5b`,
  không có trạng thái đỏ/`Dừng sau`) KHÔNG thể là thanh này; các bước của nó
  chỉ phát progress 0/2/50/58/64/72/80/88/95/100%, không có 67%.
- `Auto Gen lỗi: {reason}` là i18n `videomocapAutogen.failed`
  (`js/i18n.js:358`) — status/toast của luồng Video→Animation
  (`js/app.js:1861-1869`).

### Kết luận lỗi 8 (builder lần 6 — run6 + run6b)

- **Run6 — pipeline videomocap đầy đủ: PIPELINE-OK, KHÔNG ném lỗi.**
  `node-videomocap-pipeline-run6.mjs` (893,7 s, exit 0): check → extract
  (reused 240 frames) → clean → rig (64 joints) → cleanup → trim-loop
  (seam 158,8→0) → deform: `measureDeformation` 12,4 s → p95 3,206
  FAIL → `autoGenFix` 850,4 s, 3 iterations, Test Rig 75→76→76/14 →
  re-measure p95 3,206 → similarity FAIL/0 (meanErr 0,2328) → save clip
  239 frames / 9,92 s / 22 tracks. Closure `state.mapping.map`
  (`js/app.js:1612`) gọi 3 lần trong fix loop, không ném.
  Chi tiết: `~/workspace/fix-boss1-walk-test/autogen89/run6-pipeline-result.md`.
- **Run6b — vòng 2/3 của `autoGenRigChunked`: KHÔNG ném lỗi, cả 2 shape.**
  Số cổ/head thật (`neckMax=40`, `headMax=2508`) cho Test Rig **79/12**
  (run4 dùng 0/0 nên chỉ 69/12 — thấp giả 10 điểm; vẫn chưa phải 50/100
  trong ảnh user). Ép đủ 3 vòng: variant A (virtual, skin=null) round 1
  79/12→83/14, round 2 83/14→83/14 (rounds=[]) → `onRound(2,3)` đạt
  **67% ở 190,4 s** rồi break sạch; variant B (bound, skin thật từ
  regionSkin, segments=null) tương tự, 67% ở 246,6 s. Không ném.
  Chi tiết: `.../autogen89/run6b-chunked-result.md`.
- **Hệ quả:** "Dừng sau 23 ms" + 67% mâu thuẫn nhau theo ngữ nghĩa
  `ProgressBar` — 67% là `onRound(2,3)` ở đầu vòng 3 (tới đó mất
  190–247 s), còn 23 ms chỉ khớp lỗi ném đồng bộ ở khâu setup
  (`collectTestRigInput`, ~10–50 ms) mà khâu đó để thanh ở 0%. Khả
  năng còn lại: ảnh gộp 2 phần tử (status/toast "Auto Gen lỗi: ..."
  của luồng videomocap + thanh đỏ 67% của một lần chạy Auto Gen khác),
  double-click/race, hoặc đường extract từ VIDEO FILE thật (MediaPipe,
  chỉ chạy trong trình duyệt). Mọi đường chạy được trong Node + live
  probe trước đây (Auto Gen 61→84) đều không ném.
- **Đã sửa UI để lần sau chẩn đoán được (BOSS1-AUTOGEN89):**
  `js/app.js` ghi bước đang chạy khi lỗi (`videomocapAutogen.failedStep`:
  "Auto Gen lỗi ở bước Kiểm tra biến dạng: Cannot read properties of
  null (reading 'map')", key mới trong `js/i18n.js` vi+en);
  `css/main.css`: label thanh FAIL wrap nhiều dòng thay vì ellipsis
  (lúc chạy vẫn 1 dòng). Test: `test/test-autogen-mocap-fix.js`
  (đường lỗi giữ nguyên message + đúng bước setup-rig vs deform).
- **Còn lại:** cần browser task chạy lại đúng thao tác user (videomocap
  Auto Gen với VIDEO FILE đã stage, không phải reused landmarks), ghi
  console/pageerror + thanh nào đỏ + label đầy đủ của nó.

## Lỗi 9 — chẩn đoán (đã xác định bằng code + đã sửa, xem bên dưới)

- Clip mocap (`landmarksToClip`, `js/mediapipe-map.js:310`) có track với
  `bone` = TÊN ROLE (`hips/spine/armL/armR/legL/legR/head`), không phải tên xương.
- Phát clip đi qua `previewClip` → `viewer.play(pc, boneMapForPlayback(), ...)`
  (`js/app.js:400`) → `Viewer.applyClipPose` skip mọi track có bone null
  (`js/viewer.js:441`, `if (!bone) continue`).
- `boneMapForPlayback()` (`js/app.js:232`) trả `{}` khi không có mapping,
  và chỉ tìm xương trong THREE skeleton thật (`SkinnedMesh.skeleton`,
  `o.isBone`). **Rig sinh ra bởi "Tạo bộ xương & Skin" là rig ẢO, không có
  THREE bones** — `onGenerateRig` ghi rõ: "The old button's rig is virtual
  (no THREE bones)" (`js/app.js:2496`); `applyRigToViewer` với generatedRig
  chỉ cập nhật state, không chạm THREE (`js/app.js:2961`).
- **Kết luận: trên file mesh-only chỉ có rig ảo (chưa Bind), mọi role trong
  `boneMapForPlayback` đều null → mọi track mocap bị skip → nhân vật đứng yên
  tư thế nghỉ dù timeline vẫn chạy.** Đây là lỗi RIÊNG đường mocap/phát,
  KHÔNG phải lỗi 3 (lỗi 3 = `tick()` kẹp `min(dt, 0.1)` làm timeline bò chậm,
  đã sửa ở `js/playback.js`; ở đây thời gian vẫn chạy đúng, chỉ không có
  xương nào để pose).
- **Số đo (builder lần 6, clip monkform thật): coverage trên rig ảo = 0/22
  trước sửa** (`diagnosePlayback`, `node-clip-motion.log` + test mới);
  clip có chuyển động thật (track span tới 358°), không phải clip rỗng.

### Sửa lỗi 9 (builder lần 6 — BOSS1-AUTOGEN89, KHÔNG chạm js/viewer.js)

- Module thuần mới `js/virtual-playback.js`: `virtualBoneMap` (role →
  joint ảo, cùng 15 key + fallback tên như `boneMapForPlayback`) +
  `poseVirtualJoints` (FK `poseJointsAtTime` của `js/video-similarity.js`,
  đúng quy ước Test Rig/M6) + `virtualPlaybackDiag`.
- `js/app.js` nối đường phát ảo vào `previewClip` (chỉ khi bone map THREE
  toàn null + rig ảo + coverage ảo > 0; clip lạ như quadruped giữ đường
  THREE cũ), `viewer.onTick` (tiến thời gian wall-clock + pose overlay,
  throttle ~15 fps vì `setRigOverlay` rebuild InstancedMesh mỗi lần gọi),
  Stop / Phát lại / tua timeline / tốc độ / lặp / dòng chẩn đoán
  (`pbDiag` đọc diag ảo). Khi phát ảo: overlay bật (nếu user đã tắt),
  toast ghi rõ giới hạn thật — "bộ xương cử động, mesh chưa đi theo —
  bấm Bind để mesh cử động theo xương" (`virtualPlaybackMeshNote`,
  `js/i18n.js` vi+en). Mesh mesh-only không có skin nên không thể biến
  dạng — đó là giới hạn thật, không phải lỗi còn sót.
- **Số đo sau sửa** (`node-virtual-playback-measure.mjs`,
  `virtual-playback-measure.json`): coverage **22/22 (1,0)**; travel
  cổ tay 0,591 m (L) / 0,613 m (R), bàn chân 0,907 m (L) / 0,716 m (R)
  trong 10 s; khuỷu/gối KHÔNG đổi góc qua các pha (9,0°/2,6° — đúng
  giới hạn clip 7-key MediaPipe: không có track cẳng tay/cẳng chân,
  cả cánh tay xoay cứng theo vai, cổ tay vẫn di chuyển theo).
  Ảnh tự xem 6 pha: `.../autogen89/virtual-playback-phases.png`
  (stick figure: t=0–2 s nghỉ, t=4 s tay giơ + chân bắt chéo, t=6 s một
  tay giơ cao, t=8–9,9 s đổi tư thế tay) — xương cử động rõ qua các pha.

## Test

- `test/test-autogen-mocap-fix.js` (mới): **17 passed, 0 failed** —
  đường lỗi Auto Gen giữ nguyên message + đúng bước (setup-rig vs
  deform); `failedStep` vi+en có bước + reason đầy đủ; clip monkform
  thật build 240f/22 tracks; `virtualBoneMap` resolve đủ key;
  coverage 0 → 1 trên rig ảo; cổ tay/bàn chân posed di chuyển qua
  các pha; `poseVirtualJoints` không mutate input + chịu input rỗng.
- Hồi quy: `test-playback-loop.js` 34 PASS / 0 FAIL,
  `test-videomocap-autogen.js` 52 passed / 0 failed
  (không sửa `js/playback.js` / `js/viewer.js`).
- Toàn bộ suite cuối vòng: **XONG — 157/157 suite, 11.002 PASS / 17 FAIL**
  (log `.../autogen89/run-full-suite-run6.log`; chạy resume được vì
  daemon restart giết 3 lần giữa chừng — script resume
  `.../autogen89/run-suite-resume.sh`, timeout 420 s/file, 2 file nặng
  `test-autogen-suite.js` (107/0) + `test-autogen.js` (33/0) chạy riêng
  khi tải VM xuống thấp; baseline 8.341/3 của task đã lỗi thời — cây
  test nay có 157 file thay vì ~50 suite). 17 fail đều ở suite CŨ, đã
  xác minh không liên quan tới sửa lần này (không import file nào mình
  chạm): `test-advanced-animation-glbcases.js` 21/13 (flaky theo tải —
  chạy riêng ra 34/1; check fail là `importAndRig` trong
  `js/advanced-animation.js`, file mình không sửa);
  `test-fullsite-silent-refusals.js` 57/1 (check optimizer guard);
  `test-i18n.js` 45/3 (3 fail là hard-coded VI literal trong
  `js/cleaner-app.js` / `js/lod-app.js` / `js/texture-app.js` — dict
  parity 1769 vs 1769 PASS, 0 thiếu, 0 rỗng; key mới cân vi/en).
  2 suite ghi 0/0 không phải fail: `test-multiform.js` không chạy được
  (`Cannot find package 'three'` từ `js/auto-rig.js` — môi trường,
  có sẵn) và `test-round5-schema.js` exit 0 nhưng không in summary.
  Suite chạm vùng sửa đều 0 fail: autogen-suite 107/0, autogen 33/0,
  autogen-progress 52/0, autogen-rig-gate 35/0, posrot 25/0 + 60/0,
  basicaccurig-deform 172/0, videomocap-autogen 52/0 + batch 43/0 +
  studio 48/0, playback-loop 34/0.

## Giới hạn còn lại

- Chưa chạy probe trình duyệt (headless Chromium + video MediaPipe) — cần
  browser task; subagent này không có live browser. Cần kiểm live:
  (a) lỗi 8 — videomocap Auto Gen với VIDEO FILE đã stage (không phải
  reused landmarks), ghi console/pageerror + thanh đỏ nào + label đầy đủ;
  (b) lỗi 9 — Phát clip mocap trên rig ảo, xem overlay xương có cử động
  không + dòng chẩn đoán có đọc 22/22 không + toast mesh-note có hiện không.
- Số Test Rig 50/100 trong ảnh user chưa tái hiện được trong Node
  (standalone 69/12 với neck 0/0, 79/12 với neck thật, probe-live 61/100
  sau Bind) — đó là vùng lỗi 6 (cách đo), không thuộc 2 lỗi này.

## Builder lần 6 (2026-12-01, XONG — nhật ký chạy)

- **Run6** (`node-videomocap-pipeline-run6.mjs`, log
  `node-videomocap-pipeline-run6.log`, tóm tắt
  `run6-pipeline-result.md`): lần 1 bị daemon restart giết ở
  `autoGenFix ENTER`; lần 2 chạy tới cùng — **PIPELINE-OK 893,7 s**,
  không ném lỗi. Ghi log đồng bộ (`appendFileSync`) + đo thời gian
  vào/ra `measureDeformation`/`autoGenFix`/từng `scoreSimilarity`.
- **Run6b** (`node-chunked-run6b.mjs`, log `node-chunked-run6b.log`,
  tóm tắt `run6b-chunked-result.md`): ép đủ 3 vòng chunked trên 2 shape
  (virtual skin=null + bound skin thật/segments=null), **không ném**;
  `onRound(2,3)` đạt 67% ở 190,4 s (A) / 246,6 s (B).
- **Lỗi 9**: đo bằng `node-virtual-playback-measure.mjs` (kết quả
  `virtual-playback-measure.json`, ảnh 6 pha
  `virtual-playback-phases.png` + `.svg` + `.json`).
- **Test mới**: `test/test-autogen-mocap-fix.js` (17/17) + kết quả
  `test/test-autogen-mocap-fix.json`.
- **Full suite**: resume script chạy xong 157/157 suite — 11.002 PASS /
  17 FAIL (17 fail đều suite cũ, không liên quan — xem mục Test);
  3 lần bị daemon restart giết giữa chừng (lần cuối chạy 36 phút liên
  tục mới xong; tải VM lúc cao 48, lúc thấp 3,75).
- Ghi chú chẩn đoán (đọc code): `weightForFromSegments`
  (`js/rig-autogen.js:129`, `segments.map`) ném đúng message này khi
  `segments === null`; `autoGenRig` tự guard bằng `best.segments || []`,
  3 chỗ gọi trong `js/app.js` cũng đã guard `|| []`. `autoRigBound`
  chỉ được set `true` trong `js/auto-rig.js` (677/973/1091/1183).
