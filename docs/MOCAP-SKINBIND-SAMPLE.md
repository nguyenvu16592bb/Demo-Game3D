# Mocap Skinbind — Nhân vật mẫu + Skeleton preview BVH

Ngày: 2026-12-01. Sửa "trang bị chặn": khi chưa nhập file nhân vật, toàn bộ
quy trình (Auto-Rig, Bind, Phát, Audit, Đo tay vung, Xuất) đều khóa và
viewport chỉ là lưới trống — user không làm được gì nếu không có sẵn file.

## 1. Nút "Dùng nhân vật mẫu" (mục 1, cạnh "Chọn tệp")

`js/mocap-skinbind-sample.js` — `buildSampleCharacter(THREE)` dựng mesh
humanoid procedural trong trình duyệt, KHÔNG tải GLB từ GitHub (quy tắc
repo: không đẩy file nhị phân).

- Thân hình: cao 1,80 m, Y-up, chân chạm y = 0, mặt hướng +Z, tư thế A nhẹ.
  Thân capsule r=0,155 (y 0,98–1,44), chậu sphere r=0,15, cổ capsule
  r=0,055, đầu sphere r=0,115 ở y=1,68. Tay: vai (±0,21, 1,42) →
  khuỷu (±0,30, 1,16) → cổ tay (±0,335, 0,90) → bàn tay sphere ở
  (±0,34, 0,83). Chân: hông (±0,13, 0,95) → gối (±0,13, 0,52) →
  cổ chân (±0,13, 0,10) → bàn chân box ở (±0,13, 0,03, 0,07).
  Hai chân tách nhau (mép trong đùi ở |x|=0,045, ngoài khe |x|<0,03)
  để Auto-Rig đo được điểm tách chân.
- Stats trả về đúng shape `analyzeCharacter()` (js/import.js): meshes,
  skinnedMeshes=0, tris, verts, bones=0, jointCount=0, height, feetMinY,
  positions (mẫu ~4000), positionsFull, rigUsable=false — mesh-only nên
  Auto-Rig chạy được ngay.
- Merge hình học bằng `mergeGeometriesSimple` viết tay (không phụ thuộc
  BufferGeometryUtils — module chỉ import 'three').

Sau khi bấm: nhân vật hiện trong viewport, Auto-Rig mở khóa, dòng trạng
thái ghi "bấm Auto-Rig để tạo xương rồi Bind".

## 2. Skeleton preview từ clip BVH

`js/mocap-skinbind-preview.js` — khi đã nạp clip CMU (hoặc BVH bất kỳ)
mà chưa có nhân vật, viewport vẽ skeleton 31 khớp dạng stick-figure
(đoạn thẳng + chấm khớp) theo đúng tư thế từng frame.

- `parseBvhHierarchy(text)`: chỉ đọc HIERARCHY (tên khớp, cha, OFFSET,
  End Site → `<tên>_End`); phần MOTION tái dùng `parseBVH()` có sẵn.
- Đơn vị BVH không cố định: CMU 02_01 cao ~25 đơn vị (chân ~16,3, cột
  sống ~7,2) nên tự đo chiều cao tư thế nghỉ rồi scale nhóm về ~1,7 m
  (`previewScaleForHeight` ≈ 0,068 với CMU) + dời gốc frame đầu về tâm
  viewport. Clip FBX/GLB không có text BVH nên không vẽ preview.
- **Đi tại chỗ:** clip Walk có root motion +Z ~4 m nên skeleton đi ra
  khỏi khung hình giữa clip (tự xem ảnh 2026-12-01). `buildPreviewClip`
  đóng băng X/Z của track vị trí gốc ở giá trị frame đầu, chỉ giữ Y
  (nhịp nhún dọc) — tư thế từng frame giữ nguyên, nhân vật luôn ở giữa
  khung hình. Hệ quả: số đo tay vung trên preview là vung tay quanh
  thân, không cộng quãng đường đi về trước (khác đường nhân vật, vốn
  giữ nguyên root motion nên nhân vật đi về phía camera).
- Kéo timeline / Phát / scrub đổi tư thế thật (samplePreviewPose dùng
  pattern play(); paused=false; setTime(t) — như fix samplepose).
- Audit từng frame + Đo tay vung đo được trên skeleton này; UI ghi rõ
  "(đo trên skeleton clip — chưa có nhân vật)". Khi đã có nhân vật,
  preview ẩn đi (nhân vật đã rig là đối tượng chính).

## 3. Nút bị khóa phải nhìn ra bị khóa

CSS của chính trang (tools/mocap-skinbind.html, inline `<style>`):
`button:disabled { background:#2a2f3a !important; color:#6b7280 !important;
border-color:#2a2f3a !important; opacity:1; cursor:not-allowed; }` +
`button.ghost:disabled` xám nhạt trên nền trong suốt. Trước đây chỉ
`opacity:.45` nên nút chính vẫn giữ màu xanh dương, nhìn tưởng bấm được.

## 4. Nút bấm được mà không làm gì phải báo rõ

- `doRemap()` khi chưa có nhân vật: ghi đậm đỏ vào #msb-map-summary +
  showError: "Chưa có nhân vật — nhập nhân vật hoặc dùng nhân vật mẫu
  trước (mapping cần xương đích)."
- Nút Rigbiendang (do engine mount): `refreshButtons()` khóa nó khi chưa
  có nhân vật (`rb.disabled = !hasChar`) thay vì để bấm được rồi im lặng.

## 5. Trạng thái nút — 1 chỗ duy nhất

`refreshButtons()` trong js/mocap-skinbind-page.js quyết định mọi nút:
- Phát: có clip VÀ (có nhân vật HOẶC có preview).
- Audit / Đo tay vung: có clip VÀ ((có nhân vật + mapping) HOẶC preview).
- Xuất GLB / BVH: có clip VÀ có nhân vật. Manifest: chỉ cần clip.
- Cổng kiểm + Rigbiendang: cần nhân vật.

## 6. File đổi

- `tools/mocap-skinbind.html` — nút mẫu, ô #msb-preview-info, CSS disabled.
- `js/mocap-skinbind-page.js` — import 2 module mới, state
  `preview`/`isSampleCharacter`, `refreshButtons()`,
  `afterCharacterLoaded()` (dùng chung cho file upload + nhân vật mẫu),
  `buildPreviewForClip()`/`clearPreview()`/`previewRolePos()`/
  `previewPoseInfo()`, clip BVH gắn `bvhText`, Play/Stop/timeline/
  samplePoseAt/audit/wrist chạy được trên preview, getState thêm
  `isSampleCharacter` + `preview` (active, joints, duration, t, scale,
  wristL/R, elbowL/R, kneeL/R).
- `js/mocap-skinbind-sample.js` (mới), `js/mocap-skinbind-preview.js` (mới).
- `test/test-mocap-skinbind-sample.js` (mới) — 60 kiểm tra.
- Không sửa js/i18n.js (không cần key mới — text mới là tiếng Việt inline
  như các nút khác trên trang). Không sửa index.html (không có card mới).

## 7. Kiểm tra

- `node test/test-mocap-skinbind-sample.js` — xem file .json cùng tên.
- Test cũ của trang: samplepose 38/0, core 66/0, bones 77/0.
- Browser probe: ~/workspace/mocap-skinbind-sample-test/probe-msb-sample.mjs
  (flow A: mẫu → Auto-Rig → Bind → Phát → Audit → Xuất GLB parse độc
  lập; flow B: CMU Walk không nhân vật → preview + scrub + đo tay vung;
  4 cỡ 390/768/1280/1919; 0 console/page error).

## Giới hạn còn lại

- Preview chỉ vẽ được clip BVH (có text hierarchy). Clip FBX/GLB không
  có preview — phải có nhân vật mới xem được.
- Nhân vật mẫu là khối/capsule đơn giản — đủ để chạy Auto-Rig/Bind/xuất
  GLB thử nghiệm, không phải nhân vật đẹp để dùng thật.
- Auto-Rig trên nhân vật mẫu vẫn cần đo hình học thật (vai/hông/khuỷu/
  gối) — chất lượng rig phụ thuộc vào thuật toán auto-rig hiện có.
