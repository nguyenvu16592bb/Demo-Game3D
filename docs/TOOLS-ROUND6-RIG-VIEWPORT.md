# Viewport hiện xương rig (overlay) — trang Animation

## Vấn đề

Nút "Bộ xương" (`#tb-skeleton`) trước đây chỉ gọi `viewer.setSkeletonVisible()`,
tức `THREE.SkeletonHelper` — nó chỉ vẽ được xương THREE thật của file rigged
import vào (SkinnedMesh). Rig do trang tự tạo (Basic 35 / Standard 64 /
Advanced 133, từ `js/rig.js` `generateRig()`) chỉ là danh sách khớp tính toán
(`{name, parent, position}`), không có xương THREE nào trong scene, nên bấm
nút Bộ xương cũng không thấy gì.

## Cách làm

- **`js/rig-overlay.js` (mới, pure, không THREE/DOM):** `buildRigOverlayData(joints)`
  → một điểm cho mỗi khớp + một đoạn cho mỗi cặp cha → con (chỉ khi khớp cha
  cũng có trong tập khớp). `checkOverlayInBBox(data, bbox, eps)` kiểm tra mọi
  điểm nằm trong bbox của mesh. Màu: khớp cam `#ffa500`, khớp gốc vàng
  `#ffd23f` (to hơn 1,8×), xương cyan `#00e5ff`. Bán kính chấm/xương tỉ lệ
  theo chiều cao nhân vật (1,0 m → chấm 12 mm, xương 3,5 mm).
- **`js/viewer.js`:** `setRigOverlay(joints, height)` vẽ overlay bằng 2
  InstancedMesh (1 draw call cho chấm tròn + 1 cho các đoạn trụ), material
  không đổ bóng + `depthTest: false` + `renderOrder: 999` nên xương đọc xuyên
  qua mesh (kiểu X-ray, như Blender "In Front") — phần lớn khớp tạo nằm bên
  trong mesh, không làm vậy sẽ không thấy. Chỉ dựng lại khi danh sách khớp
  đổi (cache theo nội dung); `setRigOverlayVisible(v)` bật/tắt;
  `clearRigOverlay()` dọn khi đổi model (`setObject` gọi luôn).
- **`js/app.js` + `js/state.js`:** một cờ `state.rigOverlayOn` điều khiển CẢ
  overlay (rig tự tạo) VÀ SkeletonHelper (file rigged import). `syncRigOverlay()`
  chạy trong `renderAll()` nên mọi lần đổi rig đều cập nhật: tạo rig
  (`onGenerateRig`), Rig AI (cả 2 chế độ tạo mới/refit), Auto Gen, khôi phục
  rig cũ, import model mới (dọn overlay + tắt nút). Sau khi tạo rig xong,
  overlay TỰ HIỆN (cờ bật + nút Bộ xương sáng) — không bắt user bấm lại.
  Nút Bộ xương vẫn bật/tắt được bằng tay. `window.__demo3dViewer` là hook
  debug/test (đọc trạng thái overlay từ CDP).
- **Tab Rig (inspector):** khi có rig tự tạo, hiện thêm dòng ghi chú
  `rigOverlayStaticNote` (VI + EN, `js/i18n.js`).

## Kiểm chứng

- Test mới `test/test-rig-viewport.js`: **33 PASS / 0 FAIL** — cả 3 profile
  (35/64/133 khớp, số đoạn = số khớp có cha, đúng 1 khớp gốc, đầu đoạn đúng
  vị trí khớp, mọi điểm hữu hạn; chỉ đoạn Root → Pelvis dài 0 vì 2 khớp này
  trùng điểm trong placement theo tỉ lệ chiều cao — tính chất có sẵn của rig,
  không phải lỗi overlay); trên file thật `nhanvat2_NeckFix.glb`: 64/64 khớp
  nằm trong bbox mesh (cả eps 0), chân mesh ở y = 0 nên hệ tọa độ overlay
  khớp mesh.
- Trình duyệt thật (headless Chromium + CDP, bản copy repo + mirror three
  r160 local, file `nhanvat2_NeckFix.glb`): sau "Tạo bộ xương & Skin"
  (Standard 64) viewport thấy rõ chấm khớp + đường xương trên nhân vật
  (ảnh `/tmp/rigviewport-full.png`); overlay có 64 chấm + 63 đoạn, nút Bộ
  xương sáng; bấm nút tắt/bật được (visible false/true). Import
  `nhanvat2_Rigged.glb`: overlay bị dọn, SkeletonHelper cũ vẫn hiện như
  trước (state `skelHelper: true, visible: true`). 0 lỗi console.
- Toàn bộ suite: **2.805 PASS / 0 FAIL** (baseline 2.706 + 33 test mới +
  69 test gói 12 clip của builder song song − 3 check export round-trip của
  test-neck-autofix bị skip vì mirror three ở `/tmp/neckfix-test` đã mất do
  dọn `/tmp` trước đó; đã khôi phục bằng `npm install three@0.160.0` và chạy
  lại: 19/19 — chạy lại toàn bộ sẽ là 2.808).

## Giới hạn trung thực

- **Overlay tĩnh ở tư thế T-pose khi phát clip:** rig tự tạo không có xương
  THREE thật nên `boneMapForPlayback()` không tìm được xương nào — mesh cũng
  đứng yên khi phát clip với rig tự tạo (giới hạn có sẵn, không phải do
  overlay). Overlay đứng yên là đúng với mesh; đã ghi rõ trong tab Rig và
  docs này, không bịa là nó theo chuyển động được.
- **File rigged import vẫn dùng SkeletonHelper** (đường mảnh 1px của three.js),
  không dùng overlay — overlay chỉ cho rig tự tạo. SkeletonHelper theo chuyển
  động khi phát clip vì nó đọc ma trận xương thật.
- **Đoạn Root → Pelvis dài 0** (Standard 64 / Advanced 133): 2 khớp trùng
  điểm trong placement theo tỉ lệ chiều cao; overlay vẽ đoạn này thành chấm
  cực nhỏ, không thấy được — tính chất có sẵn của `generateRig`, không sửa
  trong vòng này.
- Thẻ workflow ghim đáy che phần dưới viewport khi cuộn (đánh đổi có sẵn từ
  layout v1) — chân nhân vật có thể bị che một phần sau thẻ này.
- Chưa thử trên điện thoại thật — mới kiểm chứng bằng Chromium headless trên
  máy này.
