# BOSS1 — Lỗi 12: Nhập GLB nén meshopt thất bại

- **Ngày:** 2026-12-01
- **Người báo:** user, 09:45 +07, kèm ảnh toast lỗi
- **File sửa duy nhất:** `js/import.js` (dòng 1–32 thêm import + hàm `getConfiguredGLTFLoader`, dòng parse GLB đổi sang loader đã cấu hình). **Không** chạm vùng FBX (builder 7 đang sửa cùng file), không chạm `js/mapping.js`, `js/packs.js`, `js/retarget.js`, `js/testrig.js`, `js/testrig-measure.js`, `js/auto-rig.js`, `js/viewer.js`, `js/playback.js`, `js/mocap-import.js`, không chạm file mocap-skinbind / fbx-mocap.
- **Bằng chứng:** `~/workspace/fix-boss1-walk-test/glb-decoder12/` (2 file GLB nén mẫu + 6 ảnh + log Node + log full-suite).

## 1. Lỗi user gặp

Toast trên trang `tools/animation.html` khi nhập file GLB nén:

> Nhập thất bại: THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files

## 2. Nguyên nhân gốc (đã kiểm bằng đọc code + tái hiện, không tin mù)

`js/import.js:11` (trước sửa):

```js
const res = await new GLTFLoader().parseAsync(buf, '');
```

`GLTFLoader` trần, không cấu hình decoder nào. Grep toàn repo trước sửa:
`setMeshoptDecoder` = 0 kết quả, `setDRACOLoader` / `DRACOLoader` = 0 kết quả.
Comment trong code ghi "không có encoder Draco/meshopt trong trình duyệt" — đó là
**ENCODER lúc xuất**, khác với **DECODER lúc nhập**. Hậu quả: mọi file GLB nén
meshopt (Tripo, gltfpack, Blender xuất meshopt…) đều nhập thất bại với đúng lỗi
trên; file nén Draco cũng lỗi tương tự.

## 3. Tái hiện (trước sửa) — trình duyệt thật, Chromium headless + server local

Mẫu nén thật: `nhanvat2_Rigged.glb` (3,2 MB) nén bằng glTF-Transform 4.5.1
(`optimize --compress meshopt`, tắt hết flatten/simplify/join/prune/…) →
`nhanvat2_Rigged-meshopt.glb` 1.407.700 B, `extensionsRequired` chứa
`EXT_meshopt_compression` (+ `KHR_mesh_quantization`), 1 mesh, 1 skin.
Mẫu Draco tương tự: `nhanvat2_Rigged-draco.glb` 1.198.528 B,
`extensionsRequired` = `KHR_draco_mesh_compression`.

Nhập mẫu meshopt lên `tools/animation.html` **trước sửa**: toast đúng y hệt user
chụp — `Nhập thất bại: THREE.GLTFLoader: setMeshoptDecoder must be called
before loading compressed files` (ảnh `before-meshopt-fail.png`).

## 4. Sửa — `js/import.js`

```js
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

let _gltfLoader = null;
export function getConfiguredGLTFLoader() {
  if (_gltfLoader) return _gltfLoader;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
  loader.setDRACOLoader(draco);
  _gltfLoader = loader;
  return loader;
}
// … trong loadCharacterFile:
const res = await getConfiguredGLTFLoader().parseAsync(buf, '');
```

- `MeshoptDecoder` là module JS cùng bundle three 0.160.0 (theo import map
  `three/addons/` → `jsdelivr/.../examples/jsm/` của các trang).
- `DRACOLoader` tải wasm/js từ CDN three **0.160.0** — cùng version với import
  map, không lệch version.
- Loader là singleton module-level: `DRACOLoader` tạo worker pool riêng nên
  không tạo loader mới mỗi lần nhập. `getConfiguredGLTFLoader` được export để
  các trang khác tái dùng thay vì tự `new GLTFLoader()` trần.
- Vùng parse FBX (`new FBXLoader().parse(buf, '')`) **không đổi**.

## 5. Kiểm lại — trình duyệt thật (Chromium headless, server local)

| File nhập | Trang | Kết quả |
|---|---|---|
| `nhanvat2_Rigged-meshopt.glb` (meshopt) | animation.html | ✅ `nhanvat2_Rigged-meshopt.glb · 21 joints · 1 skinned mesh`, không toast lỗi, nhân vật hiện trong viewport (ảnh `after-meshopt-ok.png`: Meshes 1, Skinned 1, Tris 50.000, Verts 37.637, Height 1,00 m, Joints 21, RIGGED_NEEDS_MAPPING) |
| `nhanvat2_Rigged-draco.glb` (Draco) | animation.html | ✅ `21 joints · 1 skinned mesh`, không toast lỗi (ảnh `after-draco-ok.png`) |
| `nhanvat2_Rigged.glb` (thường) | animation.html | ✅ `21 joints · 1 skinned mesh` (ảnh `after-plain-ok.png`) |
| `nhanvat2_Rigged.fbx` (FBX) | animation.html | ✅ `21 joints · 1 skinned mesh` (ảnh `after-fbx-ok.png`) |
| `nhanvat2_Rigged-meshopt.glb` (meshopt) | blender-addons.html (`#ba-file`) | ✅ `50.000 tris · 37.637 verts · cao 1.00 m · 21 khớp sẵn có`, "Nhập xong trong 40.9 s — dùng xương sẵn có 21 khớp · mapping 19/23" (ảnh `after-blender-addons-meshopt.png`) |
| — (chỉ kiểm boot, không nhập file, không sửa gì) | mocap-skinbind.html | ✅ tải được, 0 pageerror/console.error (trang của coordinator song song) |

Test Node hồi quy (`node-regression.log`): **10 PASS / 0 FAIL** — gồm check tĩnh
(`setMeshoptDecoder(MeshoptDecoder)`, `setDRACOLoader(draco)`, decoder path đúng
three 0.160.0, không còn `new GLTFLoader().parseAsync`, vùng FBX nguyên vẹn) +
parse thật bằng loader đã cấu hình (meshopt: 1 mesh / 1 skinned / 21 bones;
thường: tương tự) + loader trần vẫn reject file meshopt (chứng minh mẫu nén
thật, không phải file thường đội lốt).

Full suite cuối vòng (`full-suite.log` + `full-suite-backhalf.log` trong thư
mục bằng chứng; cùng quy tắc đếm với `run-full-suite.sh` — chỉ dòng tổng kết
cuối mỗi file; chạy bằng 2 worker nối tiếp/khôi phục được vì VM reboot 2 lần
và exec bị gián đoạn giết process nền nhiều lần): **10.825 PASS / 26 FAIL,
156 suite + 1 TIMEOUT** (`test-mocap-video.js`, không có dòng tổng kết — đã
kill sau 960 s theo tiền lệ các coordinator khác cap 600 s; test này không
import `js/import.js`). 157 file test tồn tại lúc chạy (3 file mới xuất hiện
do các vòng song song thêm vào giữa lúc chạy).

26 FAIL thuộc 5 suite, **không suite nào do sửa này gây ra** (đã chạy lẻ lại
từng suite để xác nhận):
- `test-advanced-animation-glbcases.js` 17 FAIL (a/b/c/e/f/g, h2/h3 — packs,
  progress bar, rigbiendang adapter, advanced-animation.js): có từ trước,
  thuộc các vòng khác. Riêng check h1 (decoder) **đã FAIL trước sửa**
  (import.js không chứa chuỗi decoder nào — grep 0 kết quả) và **PASS sau
  sửa**.
- `test-basicaccurig-deform.js` 2 FAIL (wrist |dot| = 1,0 thay vì pin 0,5145;
  2 thay vì 4 hinge-dot-low): do `js/autorig-armaxis.js` bị builder khác sửa
  lúc 06:25 UTC trong lúc suite đang chạy; test này không import `js/import.js`.
- `test-meshy-pipeline.js` 3 FAIL trong suite nhưng **453/0 khi chạy lẻ lại**
  (cùng 453 check) — flaky do tải VM; test này không import `js/import.js`.
- `test-fullsite-silent-refusals.js` 1 FAIL ("optimizer: browser app guarded
  by #opt-results presence"): guard của trang optimizer, thuộc builder khác.
- `test-i18n.js` 3 FAIL (chuỗi VI cứng trong cleaner/lod/texture-app.js):
  khớp đúng ghi chú 01:15 trong MEMORY.md ("test-i18n 45/3 — chỉ còn
  cleaner/lod/texture-app.js"), có từ trước.

## 6. Giới hạn còn lại — nói thật

- **KTX2 texture: CHƯA hỗ trợ.** Không gắn `KTX2Loader` (cần thêm transcoder
  wasm + `setKTX2Loader`); file GLB dùng texture KTX2 vẫn lỗi khi nhập. Ghi rõ
  ở đây, không bịa là đã hỗ trợ.
- **Các `new GLTFLoader()` trần khác trong repo CHƯA sửa** (ngoài phạm vi lỗi
  12, chỉ liệt kê để coordinator quyết định vòng sau): `js/viewer-exact.js:422`,
  `js/glb-converter-app.js:350`, `js/model-optimizer-app.js:166`,
  `js/gltf-viewer-app.js:177`, `js/glb-inspector-app.js:244`,
  `js/converter-app.js:278`, `js/model-statistics-app.js:157`,
  `js/material-inspector-app.js:218`, `js/texture-inspector-app.js:247`,
  `js/fbx-converter-app.js:656`. Các trang này vẫn fail khi nhập GLB nén
  meshopt/Draco cho tới khi chuyển sang dùng `getConfiguredGLTFLoader()`
  export từ `js/import.js`.
- **Kiểm live trên điện thoại user chưa làm** (cần user mở Pages sau khi đẩy):
  decoder Draco tải wasm từ jsdelivr lúc nhập file Draco — trên máy user cần
  mạng tới jsdelivr (trang vốn đã tải three từ jsdelivr nên không thêm yêu cầu
  mạng mới, trừ file wasm Draco).
- **Môi trường kiểm VM:** Chromium trên VM không CONNECT trực tiếp qua egress
  proxy (`ERR_TUNNEL_CONNECTION_FAILED`, cả với auth; curl/node-fetch qua cùng
  proxy vẫn OK; direct thì `ERR_SSL_PROTOCOL_ERROR`). Probe dùng Playwright
  route interception để phục vụ đúng byte thật từ jsdelivr (node fetch qua
  proxy, `NODE_USE_ENV_PROXY=1`) cho các request `cdn.jsdelivr.net` — code
  trang + repo được kiểm là code thật, chỉ đường tải three.js là qua trung
  gian. Ngoài ra VM hay giết process Chromium khi thiếu RAM (nhiều builder
  chạy song song) — probe có retry 3 lần.
- Nhỏ, có sẵn từ trước, không thuộc lỗi 12: thanh tiến trình lúc nhập GLB vẫn
  ghi "Đang đọc file FBX …" (nhãn của builder 7, sai tên định dạng với GLB);
  neck-check trên nhân vật test báo FAIL hình học (không liên quan decoder).
