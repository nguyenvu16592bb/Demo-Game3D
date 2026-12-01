# Advanced Animation — Kiểm thử + sửa lỗi (vòng 2026-12-01)

Trang: `tools/advanced-animation.html` + `js/advanced-animation.js` + `js/advanim-progress.js`.
Repo: nguyenvu16592bb/Demo-Game3D. **KHÔNG đẩy GitHub trong vòng này.**

## 1. Kiểm thử (trước sửa)

Bằng chứng: `~/workspace/advanced-animation-test/audit/AUDIT.md`,
`~/workspace/advanced-animation-test/FINDINGS.md`,
`~/workspace/advanced-animation-test/layout/LAYOUT.md`.

### Nhập GLB — 5/5 OK (trình duyệt thật, headless Chromium + SwiftShader)

| File | Kết quả |
|---|---|
| `nhanvat2_1.glb` (mesh-only) | `50,000 tris · 37,613 verts · cao 1.00 m` |
| `nhanvat2_Rigged.glb` (21 xương) | `Đã rig: 21 xương · mapping 19/23 · MM DB 4714 frames` |
| `boss1_rigged_14clips_17_fz18.glb` (14 clip) | `50,000 tris · 38,764 verts · cao 1.00 m` |
| `nhanvat3_NeckFix.glb` | `55,184 tris · 46,807 verts · cao 1.00 m` |
| `nhanvat3_1.glb` (mesh-only) | `50,000 tris · 38,170 verts · cao 1.00 m` |

Lỗi console duy nhất: 1× 404 `/favicon.ico`.

### Nút — 27/27 đã kiểm, 0 lỗi

18 nút bấm được (DOM click — `locator.click` timeout giả trong headless-shell, không phải lỗi nút);
9 nút disabled đúng logic (chỉ bật sau bước trước).

### Timeline

Phát được + lặp được (`basic_walk` 1.20 s trên boss1). Tốc độ KHÔNG kết luận được trên VM
(rAF ~1 fps; `js/playback.js` đã tiến theo đúng dt wall-clock không clamp).

### Layout — sạch 4 cỡ

390/768/1280/1919, cả trống lẫn sau nhập: tràn ngang 0, nút chồng 0, chữ cắt 0, bị che 0.
Quan sát nhỏ: tiêu đề mục + hộp ghi chú đầu trang chữ rất nhạt trong ảnh chụp — cần xem trên
trình duyệt thật trước khi kết luận.

### Audit — 17 lỗi (test đỏ `test/test-advanced-animation-glbcases.js`, 17/17)

HIGH: select thiếu 13 clip (83 thay vì 94); 4 đường phát live bypass form guard; Rigbiendang
chưa nối Test Rig + Neck Check; clip của file nhập bị bỏ. MEDIUM: adaptClipToRig chỉ đọc `kind`
top-level; DB đếm 96 gồm 4 clip 0-frame; UniRig `bone_N` map 0/23; `clipForm` không nhất quán;
`exportGLB` bỏ track hips-bob `unit:'m'`. LOW: progress `finish('Lỗi…')` vẫn 100%, nhãn elapsed cũ,
Cancel không dừng timer; `importAndRig` không poll hủy trong Bone Heat. + Scrub: handler chỉ gán
`viewer.playing.time` nên tua khi dừng không làm gì.

## 2. Sửa (đã xong + parent kiểm lại)

Bằng chứng: `~/workspace/advanced-animation-test/fix/FIX-REPORT.md` + JSON từng bước + GLB xuất ra.

### Test Node (parent chạy lại — xanh hết)

| File test | Kết quả |
|---|---|
| test-advanced-animation-glbcases.js | **35 PASS / 0 FAIL** (trước 17/17) |
| test-advanced-animation-fix.js (mới) | **31 PASS / 0 FAIL** |
| test-advanced-animation.js | **60 PASS / 0 FAIL** |
| test-advanim-progress.js | **15 PASS / 0 FAIL** |
| test-quadruped-clips.js | **319 PASS / 0 FAIL** |
| Full suite (157 suite) | **11.013 PASS / 4 FAIL** — 4 fail đều ngoài vòng này: test-i18n 45/3 (baseline) + test-fullsite-silent-refusals 57/1 (guard `#opt-results` của nhóm export-optimizer) |

### Kiểm trình duyệt thật sau sửa (bản sao `.test-advanim.html`, three.js vendored)

- Select **96 clip** (có `quad_walk`, `ghost_hover`).
- Boss1: **110 options, +14 clip từ file**; Walk nhập lái pose thật
  (seekTo 0.2→0.8: đùi trái 2,81→3,42 rad, tay trái −1,21→−0,51 rad).
- Gate: boss1 (monster-biped, ratio 0,87) quad bị chặn / human được;
  soidown (quadruped, ratio 1,23) quad được / human bị chặn.
- UniRig xamtro (34 bone): **mapping 23/23 (topology)**.
- Rigbiendang chạy thật trên boss1: **Test Rig 76 PASS · Mapping 91% · Neck PASS · Poses 11/14**
  (Poses fail là lỗi khớp thật của rig boss1 — UpperLeg 176°, Shoulder 140°…).
- Export GLB `basic_walk`: **2.955.844 B, glTF 2.0, 1 anim, 6 channel**;
  parse độc lập: Hips translation Y **0,39–0,45 m (bob 0,06 m)** — hips-bob còn nguyên.
- Scrub khi dừng: timeLabel **0,60/1,20 s**, tay trái xoay 0→−0,897 rad (pose đổi ngay).
- Cancel trong Bone Heat: **"Đã hủy." sau 2 s**, elapsed đóng băng 3,4 s.
- 2 lỗi tìm thêm lúc kiểm (đã sửa): import trùng `buildAdvanimRigbiendangAdapter`
  (pageerror, đã xoá 1 dòng); `threeClipToProcClip` dùng `Array.isArray` bỏ Float32Array
  của THREE → boss1 0/14 clip (đã sửa chấp nhận array-like).

### File sửa / thêm

- Sửa: `tools/advanced-animation.html` (pack đăng ký TRƯỚC module; adapter Rigbiendang thật;
  guard qua `adaptClipForPage`), `js/advanced-animation.js` (1.134 dòng),
  `js/advanim-progress.js`, `js/advanim-motionmatch.js` (stats `clipsWithFrames`=92),
  `js/advanim-text2motion.js` (gaitKind), `test/test-advanced-animation-glbcases.js` (35 case),
  `test/test-quadruped-clips.js` (1 dòng: chấp nhận wrapper adapter).
- Mới: 7 module `js/advanced-animation-{form,adapt,mapping,testrig,imported,export,rigbiendang}.js`
  + `test/test-advanced-animation-fix.js`.
- Không đụng: `js/packs.js`, `js/mapping.js`, `js/ba-real.js`, `js/viewer.js`, `js/import.js`,
  `js/app.js`, `tools/animation.html`, `css/main.css` (wrapper trong file của trang gánh thay).

## 3. Giới hạn còn lại (nói thật)

- **Phát thường trên VM đứng yên** (`playing.time` 0,00 trong 6 s, `poseChanges: false`) do rAF stall
  (SwiftShader + tải VM) — seekTo vẫn lái pose ngay. **Cần kiểm tốc độ phát trên máy thật/điện thoại.**
- Ảnh chụp trình duyệt không lấy được (screenshot headless-shell treo ở `document.fonts.ready`) —
  bằng chứng là JSON từng bước + file GLB xuất ra (parse độc lập được).
- Rigbiendang boss1 Poses 11/14 FAIL là lỗi rig thật, cần vòng sửa rig riêng (không phải lỗi trang).
- Clip nhập phát thô (`adapted=false`) là by-design — mocap thật không adapt procedural;
  elbow-bend injection chỉ áp cho clip procedural.
- KTX2 vẫn chưa hỗ trợ (`js/import.js`, ngoài phạm vi).
- `packs.js` clipForm / `mapping.js` autoMap / `ba-real.js` adaptClipToRig KHÔNG sửa gốc —
  wrapper trong file của trang gánh thay; parent quyết định có sửa gốc ở vòng sau không.
- 4 clip 0-frame là by-design (planted locomotion thay thế) — giờ đã ghi rõ số lượng, không giấu.

## 4. Ghi chú môi trường (cho vòng sau)

- CDN jsdelivr/unpkg: curl 200 nhưng Chromium headless `ERR_TUNNEL_CONNECTION_FAILED` → phải vendor
  three.js r160 để kiểm (`tools/.test-vendor/`). Trang thật trên điện thoại/PC dùng CDN bình thường.
- `page.screenshot` treo ở `document.fonts.ready` — bọc timeout ngắn trong try/catch, đừng để lỗi chụp
  ảnh ghi đè kết quả đo. `locator.click` timeout giả trong headless-shell — dùng DOM click.
- Server nền `python http.server` chết giữa chừng — script kiểm tự spawn server con.
  KHÔNG `pkill -f "http.server <port>"` (tự kill chính mình) — kill theo PID.
- GLTFLoader (three r160) tự bỏ dấu chấm trong tên xương lúc load (`Hand.L` → `HandL` trong scene).
- Bản sao kiểm thử `tools/.test-advanim.html` + `tools/.test-vendor` đã dọn cuối vòng này.
