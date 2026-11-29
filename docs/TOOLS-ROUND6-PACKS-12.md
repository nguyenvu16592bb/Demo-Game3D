# Ba gói animation 12 clip — trang Animation (2026-11-29)

Thêm 3 gói mới vào `data/packs.json`, mỗi gói đúng 12 clip. Toàn trang từ
2 gói / 45 clip thành **5 gói / 81 clip**.

## Ba gói mới

| Gói | Tên hiển thị | Loại | Clip |
|---|---|---|---|
| `basic-states-12` | Basic States 12 Animation Pack | Basic | Idle, Walk, Run, Jump, Wave, Bow, Attack, Slash, Thrust, Jab, Cross, Combo (Hook + Uppercut nối tiếp) |
| `combat-12` | Combat 12 Animation Pack | Combat | Block, Parry, Dodge Roll, Kick, Uppercut, Hook, Spin Attack, Power Slam, Lunge Thrust, Double Slash, Counter, Finisher |
| `wuxia-12` | Wuxia 12 Animation Pack | Wuxia | Staff Spin, Staff Sweep, Sword Draw, Flying Kick, Palm Strike, Qigong Stance, Drunken Step, Crane Stance, Tiger Claw, Whip Kick, Meditation, Salute |

Clip id có tiền tố `basic_` / `combat_` / `wuxia_` nên không trùng với 45
clip cũ. Tên gói và tên clip để tiếng Anh như 2 gói cũ (UI hiển thị tên
gốc từ `packs.json`, không qua i18n). Duration: clip đánh 0,9–2,4s; tư thế
giữ (Qigong, Crane, Meditation) 3–4s; Combo 2,4s.

## Clip là procedural — không phải mocap, không có file nguồn

- 3 gói mới là **gói gốc của clone, không có trên 3DLabTools** (không quan
  sát được ở trang thật). Clip do `generateProceduralClip` trong
  `js/packs.js` sinh tại chỗ bằng keyframe sine (vòng lặp liền mạch).
- `sourceSkeletonJoints = 0` cho cả 3 gói — **không bịa số khớp nguồn**.
  UI hiển thị "0 joints" ở danh sách gói và tiêu đề gói; đó là cách hiển
  thị trung thực "không có skeleton nguồn". Thẻ clip nào cũng có nhãn
  `procedural` như 2 gói cũ (dòng `clipProcedural` trong `js/app.js`
  `renderClips`), và trang Animation đã ghi rõ "Clip trong bản clone này
  là procedural (tự sinh), không phải file FBX gốc của 3DLabTools".
- 2 gói cũ không đổi: Attack Melee 5 clip / 161 joints, Motifect 40 clip /
  76 joints (số liệu quan sát thật trên trang thật).

## Kind mới trong `js/packs.js` (28 kind, tổng cộng 44 kind)

Tái dùng kind cũ khi chuyển động thực sự giống (`idle`, `walk`, `run`,
`jump`, `wave`, `bow`, `attack`). Kind mới: `slash`, `thrust`, `jab`,
`cross`, `combo`, `block`, `parry`, `dodge`, `kick`, `uppercut`, `hook`,
`spin`, `slam`, `lunge`, `counter`, `finisher`, `staff-spin`,
`staff-sweep`, `sword-draw`, `flying-kick`, `palm`, `qigong`, `drunken`,
`crane`, `tiger`, `whip`, `meditate`, `salute`. Mỗi kind là một tổ hợp
xương/trục/biên độ riêng (không copy y hệt rồi đổi tên); track sine dùng
số chu kỳ nguyên nên vòng lặp liền mạch tự nhiên, track `ease` là bump
0 → amp → 0. `KIND_TRACKS` giờ được export để test kiểm tra trực tiếp.

## Kiểm chứng (`test/test-packs-12.js`, 69 PASS / 0 FAIL ×2)

- Cấu trúc: 5 gói, 81 clip, id duy nhất, duration > 0, trường
  `animations` khớp số clip, mọi kind đều có trong `KIND_TRACKS`, không
  có 2 kind nào trùng track, track sine nào cũng dùng chu kỳ nguyên.
- Sinh procedural cho cả 36 clip mới: seam error = 0, frames ≥ 2 (thấp
  nhất 22 khung, clip `basic_jab` 0,9s), cờ `procedural` bật, mọi giá trị
  hữu hạn.
- Retarget khói trên file thật `nhanvat2_NeckFix.glb` (chỉ đọc, không copy
  vào repo): cổ usable (306 verts), Standard 64 = 64 khớp, mapping 23/23
  (coverage 1,0). Kết quả generate: basic-states-12 **11 Ready + 1
  REVIEW** (`basic_attack` — đúng luật kind `attack` luôn REVIEW),
  combat-12 **12 Ready**, wuxia-12 **12 Ready**; 0 FAIL / 0 BLOCKED.
  Apply với xác nhận review: **36/36 clip**.

## File đổi

- `data/packs.json` — thêm 3 gói + ghi chú (gói cũ nguyên vẹn).
- `js/packs.js` — export `KIND_TRACKS`, thêm 28 kind mới.
- `test/test-packs-12.js` (+ `.json`) — test mới 69 PASS.
- 4 test cũ cập nhật assertion "2 gói / 45 clip" → "5 gói / 81 clip":
  `test-phases.js`, `test-animation-recheck.js`, `test-round2.js`,
  `test-round3.js` (chỉ đổi con số, không đổi logic).
- `js/app.js` **không sửa** — `renderPacks`/`renderClips` đã lặp qua
  `PACKS` nên 3 gói mới tự hiện, kèm nhãn `procedural`.

## Giới hạn trung thực

- Clip procedural sine-based: chuyển động mượt nhưng đơn giản, không có
  chi tiết như mocap thật (không ngón tay, không trọng lượng cơ thể thật,
  không tiếp xúc chân chính xác). Dùng để xem trước / thử retarget, không
  phải mocap.
- "0 joints" ở danh sách gói có thể gây hiểu lầm là lỗi — thực ra là "gói
  này không có skeleton nguồn". Nếu user muốn hiển thị khác (ví dụ chữ
  "procedural" thay cho "0 joints") thì cần sửa nhỏ `js/app.js`
  `renderPacks` — lần này chưa sửa theo yêu cầu giữ nguyên `app.js`.
- Chưa thử trên trình duyệt/điện thoại thật — mới kiểm tra bằng Node
  (sinh clip + retarget khói). Mở trang Animation sau khi đẩy là thấy
  3 gói mới trong cột GÓI HOẠT ẢNH.
