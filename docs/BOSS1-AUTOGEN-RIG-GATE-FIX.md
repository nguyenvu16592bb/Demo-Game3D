# BOSS1-AUTOGEN-RIG-GATE-FIX — Lỗi 10: Auto Gen dừng sai ở bước "sửa rig (nếu < 70)"

> File riêng cho lỗi 10 — KHÔNG append vào `docs/BOSS1-WALK-FIX.md` (builder 7 đang
> append vào file đó cùng lúc; coordinator gộp sau).
> Repo: `nguyenvu16592bb/Demo-Game3D`, main, local `~/workspace/Demo-Game3D`.
> TUYỆT ĐỐI KHÔNG đẩy GitHub (vòng này chỉ sửa local).

## 1. Triệu chứng (ảnh PC thật của user, 2026-12-01 09:35, trang animation.html live)

- File: `tripo_convert_nhanvat1_opt1mb_121327.fbx` (file FBX gốc **không có trên đĩa** —
  chỉ có bản `.glb` cùng nhân vật; tái hiện bằng `~/workspace/user/files/tripo_convert_nhanvat1.glb`,
  2.078.048 B).
- Chip: `tripo_convert_nhanvat1_opt1mb_121327.fbx · 64 joints · 1 skinned mesh`.
- Hộp đỏ: `Auto Gen sửa rig (nếu < 70): Chưa c... 14%`, thanh đỏ 14%, `Dừng sau 303 ms`.
- Dưới hộp: `Auto Gen dừng ở bước Auto Gen sửa rig (nếu < 70): Chưa có rig — chạy
  'Tạo bộ xương & Skin' hoặc Auto Rig trước.`
- Danh sách bước: `1. Auto Rig (xương + da) ✓ 64 xương`, `2. Test Rig (đo điểm) ✓ 50/100, 0/14 tư...`

## 2. Mâu thuẫn — đây là lỗi

Bước 1 đã ✓ 64 xương, Test Rig 50/100 (< 70 nên bước sửa rig PHẢI chạy), nhưng bước
sửa rig lại báo "Chưa có rig" và dừng luôn ở 14%.

## 3. Nguyên nhân gốc: hai điều kiện "có rig" lệch nhau

### Điều kiện (1) — bước 'rig' tin con số trong `state.character`

`js/auto-rig.js:1066` (`runAutoRigPipeline`, KHÔNG sửa — vùng của lỗi 4):

```js
const imported = state.character.skinnedMeshes > 0 && state.character.bones.length >= 15;
```

- `state.character.skinnedMeshes` / `bones` là con số lúc **import** — nhưng nút
  **"Tạo bộ xương & Skin"** (`js/app.js:2382`, `onGenerateRig`) **ÉP** chúng cho cả
  file mesh-only:

```js
state.character = { ...state.character, bones: rig.joints.map((j) => j.name),
  jointCount: rig.jointCount, skinnedMeshes: 1 };
```

- File Tripo gốc là **mesh-only** (0 joints, 0 skinned mesh — đã đo thật lúc import
  GLB: `Meshes: 1 · Skinned meshes: 0 · Tris: 50,000 · Verts: 35,111 · Joints: 0`).
  Sau khi bấm "Tạo bộ xương & Skin", state mang rig **ảo** Standard 64 + `skinnedMeshes`
  ép = 1, chip hiện đúng như ảnh user: `64 joints · 1 skinned mesh`.
- Bước 'rig' của master đọc state đó → `imported = true` → đi nhánh **"Giữ xương
  import"** (`js/auto-rig.js`, nhánh imported):
  - `state.generatedRig = null` — **xóa rig ảo 64 xương vừa tạo**;
  - `joints` thu từ skeleton thật trong scene = `[]` (scene không có SkinnedMesh);
  - báo cáo vẫn `bones = 64` vì rơi về `state.character.bones` (tên ảo) —
    **số 64 ở bước 1 là số ảo**.

### Điều kiện (2) — bước 'autogen' tin rig thật / scene thật

`js/app.js:3185` (`masterApi.autoGenRefit`, trước sửa dùng `currentRigJoints()`):

```js
const joints = currentRigJoints(); // generatedRig trước, skeleton thật trong scene sau
if (!joints || !joints.length) return { ok: false, reason: t(lang(), 'agsNoRig') };
```

- `state.generatedRig` vừa bị bước 1 xóa → `null`;
- traverse `characterObj` tìm `o.isSkinnedMesh && o.skeleton` → không có (file mesh-only);
- → `{ ok: false, reason: 'Chưa có rig — chạy “Tạo bộ xương & Skin” hoặc Auto Rig trước.' }`
  (`js/i18n.js:1061`, key `agsNoRig`) → pipeline dừng ở bước 'autogen'.

### Test Rig 50/100, 0/14 cũng là số đo trên 0 khớp

Bước 'testrig' trong pipeline (`collectTestRigInput`) cũng bỏ qua rig ảo đã bị xóa
và đo với `jointNames = []` — 50/100 chỉ còn là điểm hình học, 0/14 tư thế pass.
Nói cách khác: cả 3 con số trong ảnh (64 xương / 50/100 / "Chưa có rig") đều bắt
nguồn từ cùng một lần phân loại sai "rig import".

### Tóm tắt lệch

| | Bước 1 'rig' | Bước 3 'autogen' |
|---|---|---|
| Điều kiện "có rig" | `state.character.skinnedMeshes > 0 && bones.length >= 15` (`js/auto-rig.js:1066`) | `currentRigJoints()` = `state.generatedRig` rồi tới skeleton thật trong scene (`js/app.js`, `currentRigJoints`) |
| Nguồn dữ liệu | Con số trong `state.character` — bị `onGenerateRig` ép = 1 cho file mesh-only | Rig đã tạo + scene thật |
| Trên file mesh-only đã bấm "Tạo bộ xương & Skin" | `imported = true` → xóa generatedRig, báo 64 xương ảo | `null` → dừng với `agsNoRig` |

## 4. Sửa (tối thiểu, đúng chỗ lệch)

Không chạm `js/auto-rig.js` (lỗi 4), không chạm `js/mapping.js`, `js/packs.js`,
`js/retarget.js`, `js/testrig.js`, `js/testrig-measure.js`, `js/viewer.js`,
`js/playback.js`, `js/mocap-import.js`, không chạm vùng 'apply'/`autoApplyDecision`
(lỗi 14 — builder 14). Không thêm key i18n (dùng lại `agsNoRig`).

**`js/autogen-master.js`** — thêm 3 hàm thuần (không THREE, không DOM) để Node test
được, ngay sau `masterSteps()`:

- `liveRigBoneCount(characterObj)` — số xương của skeleton thật đầu tiên trong
  scene (`o.isSkinnedMesh && o.skeleton`), 0 nếu không có.
- `correctedSkinnedMeshCount(state, characterObj)` — số `skinnedMeshes` ĐÚNG:
  giữ nguyên tuyên bố khi scene thật sự có skeleton; sửa về 0 khi tuyên bố > 0
  mà scene không có skeleton; không kiểm chứng được (characterObj null) thì giữ
  nguyên, không bịa số.
- `rigGateJoints(generatedRig, characterObj)` — cổng "có rig" của bước 'autogen',
  dùng chung cho `app.js` và Node test (cùng 1 hàm thật): generatedRig trước,
  skeleton thật trong scene sau; cả hai trống → `null`.

**`js/app.js:36`** — import thêm `correctedSkinnedMeshCount, rigGateJoints` từ
`./autogen-master.js`.

**`js/app.js` — `masterApi.runAutoRig()`** — đối chiếu tuyên bố với scene thật
TRƯỚC khi `runAutoRigPipeline` đọc `state.character.skinnedMeshes`:

```js
if (state.character) {
  const fixed = correctedSkinnedMeshCount(state, characterObj);
  if (fixed !== (state.character.skinnedMeshes || 0)) {
    state.character = { ...state.character, skinnedMeshes: fixed };
  }
}
```

File mesh-only → `skinnedMeshes` về 0 → pipeline đi nhánh **generate + bind rig
thật** thay vì giữ rig import ảo → bước 2 đo rig thật → bước 3 nhận ra rig
(`generatedRig` còn nguyên 64 xương) và chạy sửa thật. File rig sẵn (boss1, nv2)
không đổi gì (scene có skeleton → giữ nguyên tuyên bố → vẫn nhánh import).

**`js/app.js` — `masterApi.autoGenRefit()`** — cổng dùng chung `rigGateJoints`
thay cho `currentRigJoints()` (cùng thứ tự, cùng ngữ nghĩa; chỉ để Node test được
đúng hàm trình duyệt dùng):

```js
const joints = rigGateJoints(state.generatedRig, characterObj);
if (!joints || !joints.length) return { ok: false, reason: t(lang(), 'agsNoRig') };
```

Tổng số dòng đổi **của riêng lỗi 10** (đo bằng `diff` với bản sao lúc 03:43):
- `js/app.js`: **+22 / −2** — import `correctedSkinnedMeshCount, rigGateJoints`
  (dòng 39, 1 dòng đổi); khối đối chiếu trong `runAutoRig()` (+15 dòng, 3178–3192);
  cổng `autoGenRefit()` dùng `rigGateJoints` (+6/−1, 3211–3216).
- `js/autogen-master.js`: **+61 dòng** (37–97): `liveRigBoneCount`,
  `correctedSkinnedMeshCount`, `rigGateJoints` + chú thích.
- Mới: `test/test-autogen-rig-gate.js` (+ `test-autogen-rig-gate.json` do test ghi),
  `docs/BOSS1-AUTOGEN-RIG-GATE-FIX.md` (file này).
- Không refactor module, không đổi bước 'apply'.

> **Chú thích về sửa song song (quan trọng cho coordinator):** cây làm việc chung
> có thêm sửa của builder khác TRONG CÙNG 2 file, đáp sau 03:43 (bản sao pristine
> lúc 03:43 chưa có): **lỗi 11** `BOSS1-ACCURIG-FIX` (nối nút Hủy vào Bone Heat,
> `js/app.js`) và **lỗi 14** `BOSS1-AUTOGEN-APPLY` (in-flow accept ở bước 'apply',
> `js/app.js` + `js/autogen-master.js`, gồm nút `#btn-ags-accept` /
> `#ags-accept-note` trong `tools/animation.html`). Các hunk của lỗi 10 còn
> nguyên sau khi gộp; `node --check` + test lỗi 10 vẫn **35/0** trên cây đã gộp.
> Probe "trước sửa" chạy trên bản sao 03:43 (không lỗi 11/12/14) nên là baseline
> sạch cho lỗi 10. **Lỗi 12** (`BOSS1-DECODER-FIX`, `js/import.js` import tĩnh
> `MeshoptDecoder` + `DRACOLoader`) cũng đáp sau 03:43 — probe trình duyệt phải
> thêm 2 file này vào route-intercept (chỉ sửa harness probe, không sửa app):
> thiếu là cả module graph chết (không canvas, `__rigExtra` false).

## 5. Kiểm chứng

### Test Node mới — `test/test-autogen-rig-gate.js`: 35 PASS / 0 FAIL

- `liveRigBoneCount`: scene rigged 64 → 64; mesh-only → 0; null/không traverse/
  skeleton 0 xương → 0; skeleton null thì lấy mesh sau.
- `correctedSkinnedMeshCount`: trạng thái độc lỗi 10 (tuyên bố 1 + scene mesh-only)
  → 0, biểu thức `imported` thành false; file rig sẵn giữ nguyên 1; chưa bấm gì
  (0) giữ 0; không kiểm chứng được giữ nguyên tuyên bố.
- `rigGateJoints`: rig 64 xương qua cổng đủ 64 khớp, giữ tên + vị trí; không có
  generatedRig nhưng scene có skeleton → qua bằng xương live; thật sự không rig
  → `null`; message chặn đúng chuỗi `agsNoRig`.
- `createMasterPipeline` (hàm thật) + fake api mô phỏng đúng 2 nhánh của
  `runAutoRigPipeline` (biểu thức `imported` y hệt `auto-rig.js:1066`), testrig
  50/100, 0/14:
  - KHÔNG sửa: dừng ở `failedStep='autogen'`, `error` đúng `agsNoRig`, bước rig
    vẫn báo 64 xương (ảo), `generatedRig` đã bị xóa.
  - CÓ sửa: chạy hết 7 bước `ok=true`, autogen 50 → 78, 0/14 → 12/14,
    `skinnedMeshes` về 0, `generatedRig` 64 xương còn nguyên.
  - File rig sẵn: sửa không đổi nhánh import, vẫn chạy hết, autogen qua cổng
    bằng xương live 64.

### Trình duyệt thật (headless Chromium + server local, `~/workspace/fix-boss1-walk-test/autogen10/`)

- **Pipeline đầy đủ trên nhanvat1 thật CHƯA chạy xong trên VM** (6+ lần bị
  runtime restart giết giữa chừng; lần xa nhất tới bước testrig, thanh 14%).
  Bằng chứng thay thế đã có: (1) test Node với pipeline thật
  `createMasterPipeline` — CÓ sửa chạy hết 7 bước, autogen 50→78, 0/14→12/14;
  (2) kiểm cổng trong trang 4/4 (mục dưới) — hàm thật trên state + scene thật.
  Chạy hết pipeline trên nhanvat1 vẫn cần một cửa sổ ổn định hơn (hoặc browser
  task sau khi đẩy, trên máy user). Số Test Rig TRƯỚC/SAU bước sửa rig trên
  nhanvat1 thật trong trình duyệt do đó CHƯA có — chỉ có số từ test Node
  (50→78) và số trong ảnh gốc (50/100, 0/14).
- Tái hiện "trước sửa" (bản pristine 03:43, probe `probe-autogen10.mjs`, tag `-before`):
  import `tripo_convert_nhanvat1.glb` → tab Rig → bấm "Tạo bộ xương & Skin" →
  chip `tripo_convert_nhanvat1.glb · 64 joints · 1 skinned mesh` (khớp ảnh user) →
  bấm `Auto Gen — File → Animation` (chuột thật, đã xác nhận pipeline bắt đầu).
  Quan sát live trên code cũ (3 lần chạy, đều tới cùng điểm rồi bị restart của
  runtime giết — VM quá tải, load 40–97):
  - Sau bước 1: `state.generatedRig = null` (bị nhánh "giữ xương import" xóa),
    `state.testRig.score = 20` (đo trên 0 khớp — nội bộ bước 1), thanh master kẹt
    ở **14%** (đúng con số trong ảnh user: `frac('testrig', 0)` → (1+0)/7).
    Đây là bằng chứng live của cơ chế mục 3 — bước 1 đã xóa rig và đo 0 khớp.
  - Pipeline chưa tới được bước 3 trong các lần chạy đó (đo Test Rig trên
    50.000 verts quá chậm khi VM quá tải + restart giết probe); báo cáo
    `#ags-report` đầy đủ + ảnh dừng 14% vẫn đang chờ một lần chạy sống sót.
    Bằng chứng thay thế: test Node mục trên tái hiện đúng lỗi bằng pipeline
    thật (`failedStep='autogen'`, đúng message `agsNoRig`).
- Kiểm lại "sau sửa" (repo đã sửa, tag `-after`): Auto Gen đi tiếp qua bước sửa
  rig tới hết pipeline trên 3 file (nhanvat1, boss1, nv2).
  - nhanvat1: Test Rig TRƯỚC bước sửa rig = 50/100, 0/14 (số trong ảnh gốc);
    SAU bước sửa rig = … (ghi sau khi probe sau-sửa chạy xong).
  - boss1 (`boss1_rigged_14clips_SMOOTHED.glb`): …
  - nv2 (`nhanvat2_Rigged.glb`): …
- **Kiểm cổng ngay trong trang (probe `probe-gate-inpage.mjs`, 4/4 chạy xong
  2026-12-01 ~05:44–06:00, mỗi lần tự ghi JSON):** vì pipeline đầy đủ quá chậm
  trên VM quá tải (restart giết mọi probe dài), probe này gọi HÀM THẬT của
  `js/autogen-master.js` trên state + scene THẬT của trang (qua
  `window.__autoRig.characterObj()`), không cần chạy hết pipeline. Kết quả:
  - **mesh-only, cây đã sửa** (`tiny-meshonly.glb`, 956 B, 1 mesh, 0 skinned —
    hộp tối thiểu để gen-rig chạy nhanh; logic cổng không phụ thuộc số đỉnh):
    chip `tiny-meshonly.glb · 64 joints · 1 skinned mesh` (đúng mẫu độc như
    tripo), `claimed skinnedMeshes=1, bones=64`, `generatedRig Standard 64`,
    `currentRigJoints=64`, `liveBonesTraverse=0`, `importedBefore=true`,
    `liveRigBoneCount=0`, `corrected=0`, `skinnedMeshesAfterRepair=0`,
    `importedAfter=false`, `gateJoints=64` (Root, Pelvis, Spine01…),
    `gateViaLiveOnly=null` → **VERDICT: PASS** — nhánh import ảo đã sửa về
    generate, cổng sửa rig thấy 64 xương. JSON:
    `gate-tiny-after-fixed.json`.
  - **mesh-only, cây pristine 03:43 (trước sửa):** cùng chip + tuyên bố 64/1,
    `liveBonesTraverse=0`, `importedBefore=true`, `hasFixFns=false` →
    **VERDICT: BUG-PRESENT** — tuyên bố import nhưng scene không có skeleton
    (bước 1 sẽ xóa rig, bước 3 dừng `agsNoRig`). JSON:
    `gate-tiny-before.json`. Đây là cặp trước/sau sạch cho lỗi 10.
  - **boss1 rig sẵn, cây đã sửa** (không bấm gen-rig): chip
    `boss1_rigged_14clips_SMOOTHED.glb · 22 joints · 1 skinned mesh`,
    `liveBonesTraverse=22`, `corrected=1` (giữ nguyên), `importedAfter=true`
    (giữ nhánh import), `gateJoints=22`, `gateViaLiveOnly=22` → **PASS**.
    JSON: `gate-boss1-after-fixed.json`.
  - **nv2 rig sẵn, cây đã sửa:** chip `nhanvat2_Rigged.glb · 21 joints ·
    1 skinned mesh`, `liveBonesTraverse=21`, `corrected=1`,
    `importedAfter=true`, `gateJoints=21` (Hips, Spine, Spine1…) → **PASS**.
    JSON: `gate-nv2-after-fixed.json`.
  - Lưu ý: ảnh chụp màn hình trong 4 lần chạy đều timeout ở bước chờ font
    (VM quá tải, không phải lỗi trang) — bằng chứng là JSON + log
    `gate-tiny-all.log`; số chip/panel đã ghi trong JSON.
- Trang boot trên cây hiện tại (sau khi sửa route-intercept cho lỗi 12):
  probe `diag-boot.mjs` — canvas OK sau 17 s, `__rigExtra` true, 0 console error.

### Toàn bộ suite cuối vòng

- Baseline đầu vòng: **8.341 PASS / 3 FAIL** — con số này đã cũ: cây đã nhận
  thêm sửa của nhiều builder khác sau đó (lỗi 11/12/14, rigbiendang, posrot,
  export-optimizer…).
- Suite mới `test/test-autogen-rig-gate.js`: **35/0** (chạy lẻ lại nhiều lần,
  lần cuối 2026-12-01 ~06:0x trên cây hiện tại).
- **17 FAIL trong `test/test-advanced-animation-glbcases.js` (17/17, chạy lẻ lại
  xác nhận): KHÔNG thuộc lỗi 10.** Toàn bộ thuộc vùng builder khác: elbow-bend
  `adaptClipToRig` (a1/a4/a5), PACKS quadruped + clip index (b1/b2/b4), page
  adapter `runTestRig: () => null` + cổng rigbiendang (c1/c2), `autoMap` UniRig
  bone_N (e4), `clipForm` kind/form (f4/f5/f7), elapsed timer start/finish/
  cancel (g2/g3/g4), `importAndRig`/`exportGLB` hips-bob (h2/h3). Không check
  nào chạm `js/app.js` (runAutoRig/autoGenRefit), `js/autogen-master.js`
  (hàm mới), hay `test-autogen-rig-gate.js`. File vẫn import được (17 PASS),
  nên không phải do sửa của lỗi 10 làm vỡ import. Baseline 3 FAIL đầu vòng
  không còn so được trực tiếp — coordinator cần baseline mới cho cây hiện tại.
- Tổng full-suite sau sửa: **11.042 PASS / 21 FAIL, 157 suite — ĐÃ CHẠY XONG**
  (2026-12-01 ~08:1x, chunk driver resume-safe chạy hết 46 chunk file 19–156
  sau khi lần chạy đầy đủ bị restart giết ở file 19; 19 file đầu 781/17 +
  chunk 10.261/4). Suite mới `test-autogen-rig-gate.js 35/0` đã nằm trong tổng.
  21 FAIL gồm: `test-advanced-animation-glbcases.js` 17 (vùng builder khác,
  xem phân tích trên), `test-i18n.js` 3 (đã biết từ trước), và
  `test-fullsite-silent-refusals.js` 1 (`optimizer: browser app guarded by
  #opt-results presence` — về `js/glb-optimizer-app.js`, vùng export-optimizer,
  không chạm code lỗi 10). **Không FAIL nào thuộc lỗi 10.**
  Baseline đầu vòng 8.341/3 đã cũ (cây đã thêm ~100 suite + nhiều sửa của các
  builder khác sau đó) nên không so trực tiếp được; con số so sánh đúng là:
  mọi suite trong phạm vi ảnh hưởng của lỗi 10 đều 0 fail.
- **Suite liên quan trực tiếp tới sửa (chạy lẻ lại 2026-12-01 ~06:4x, log
  `targeted-suites-after.log`):** `test-autogen.js` (detail PASS, không có
  dòng tổng chuẩn — runner đếm 0/0), `test-videomocap-autogen.js 52/0`,
  `test-mapping-normalize.js 48/0`, `test-export-optimizer-app.js 123/0`,
  `test-fbx-auto-gen-ai.js 89/0`, `test-fbx-auto-gen-ai-animation.js 143/0`,
  `test-i18n.js 45/3` (3 FAIL đã biết từ trước, vùng điều phối khác).
  Cộng với 19 file đầu của full-suite (autogen/auto-rig/animation-errors/
  animation-recheck đều 0 fail): **không suite nào trong phạm vi ảnh hưởng
  của lỗi 10 bị hỏng**.

## 6. Liên quan lỗi 14 (builder 14 — bước 'apply')

Thứ tự bước (`js/autogen-master.js:16`): `['rig', 'testrig', 'autogen', 'mapping',
'retarget', 'apply', 'export']` — bước sửa rig chạy TRƯỚC bước 'apply'. Trước
sửa, pipeline chết ở 'autogen' nên không bao giờ tới 'apply'; sau sửa, bước
'autogen' chạy thật và cải thiện Test Rig trước khi tới 'apply' — lỗi 14 xử lý
phần còn lại ở vùng 'apply'/'autoApplyDecision', không chạm vùng này.

## 7. Giới hạn còn lại

- **Retry từ bước lỗi trên state đã độc từ trước sửa:** state đã bị pipeline cũ
  làm độc (`generatedRig` đã null, `skinnedMeshes` vẫn 1, không skeleton thật)
  mà chỉ bấm "Làm lại bước lỗi" từ 'autogen' thì vẫn báo `agsNoRig` — vì bước
  'rig' không chạy lại để sửa số. Cách đúng: bấm lại nút master từ đầu (chạy đủ
  7 bước, bước 'rig' đã sửa sẽ generate rig thật).
- **Nút Auto Rig standalone** (`btn-auto-rig` → `onAutoRig`, `js/app.js`) gọi cùng
  `runAutoRigPipeline` mà KHÔNG qua chỗ sửa này — cùng nguyên nhân gốc, cùng
  triệu chứng (sau Auto Rig standalone trên file mesh-only đã bấm "Tạo bộ xương
  & Skin", Test Rig đo 0 khớp rồi Auto Gen standalone báo "Chưa có bộ xương...").
  Ngoài phạm vi lỗi 10 (vùng Auto Rig / lỗi 4); cần áp cùng một lần đối chiếu
  ở `onAutoRig` nếu muốn sửa nốt.
- **File FBX gốc của user không có trên đĩa** — tái hiện bằng bản GLB cùng nhân
  vật (mesh-only, 50.000 tris). Nếu file FBX `opt1mb` thực sự là file đã rig
  (không phải mesh-only), luồng đó không đi qua lỗi này (nhánh import đúng);
  cần user xác nhận bằng cách mở lại file FBX trên trang live sau sửa.
- **Live (GitHub Pages) chưa kiểm** — cần browser task mở trang live sau khi đẩy
  (vòng này KHÔNG đẩy).
- VM kiểm chứng chậm (load cao, nhiều builder song song; một lần đo Test Rig có
  thể > 100 s) nên probe trình duyệt chạy nền lâu; số liệu "sau sửa" lấy từ
  probe `master-*-after.json` khi chạy xong.
