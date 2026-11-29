# Nhập mocap thật — Animation Tool (vòng 6)

Tính năng nhập clip mocap thật (FBX/GLB) vào tool Animation, thay vì chỉ dùng
clip procedural có sẵn. Clip nhập hiện trong mục **"Mocap của tôi"** ở panel
gói hoạt ảnh (aside trái), phát thử / retarget / Apply / xuất GLB bằng đúng
flow hiện có của tool.

## Cách dùng

1. Mở `tools/animation.html`, panel **Gói hoạt ảnh** → mục **Mocap của tôi** →
   bấm **Nhập mocap (FBX/GLB)**, chọn một hoặc nhiều file `.fbx` / `.glb`.
2. Mỗi animation trong file thành một clip trong thư viện, ghi: tên, thời lượng,
   số track, số khớp nguồn, fps, số frame, map được bao nhiêu / 23 role,
   có root motion không, cảnh báo (nếu có).
3. Tick chọn clip → **Generate Retarget** → **Apply Selected** →
   **Tải GLB đã áp dụng hoạt ảnh**, giống hệt clip có sẵn trong gói.
   Phát thử bằng nút ▶ trên từng clip, dùng chung Play/Stop, timeline, Loop,
   tốc độ 0.25–2×, Replay.
4. Clip chỉ sống trong phiên làm việc: tải lại trang là mất. Không lưu vào
   localStorage/IndexedDB (theo đúng quy ước không lưu asset của project này).

## Pipeline (code)

```
file FBX/GLB ──GLTFLoader/FBXLoader (js/import.js, dùng lại)──▶ THREE.AnimationClip
        ──▶ parsed data (tên, duration, tracks nodeName+times+values, restPose, sourceBones)
        ──▶ js/mocap-import.js importMocap() ──▶ clip dạng procedural (role-key tracks)
        ──▶ state.mocapClips ──▶ preview (viewer.play) / retarget / Apply / export (flow cũ)
```

- `js/mocap-import.js` (thuần, Node + trình duyệt): nhận dữ liệu animation
  đã parse, trả về bản ghi import + mapping + clip sẵn sàng retarget.
- `js/clip-tracks.js` (thuần): toán quaternion/Euler (khớp quy ước THREE
  Euler order `XYZ`) + gộp track theo trục + resample.
- `js/app.js`: `onMocapImport` (parse bằng loader có sẵn, chỉ đọc animation,
  không đổi nhân vật), `resolveClip` (tìm clip mocap trước, clip gói sau),
  `renderMocapLibrary` (danh sách + bind lại targetBones theo mapping hiện
  tại mỗi lần render), `boneMapForPlayback` (xem bên dưới).
- `js/export.js`: dùng `combineAxisTracksToQuats` (xem bên dưới).
- `js/state.js`: thêm `state.mocapClips` (không bị `resetForNewCharacter`
  xoá — thư viện sống theo phiên, chỉ selection/retarget bị reset).
- `tools/animation.html`: mục "Mocap của tôi" trong aside `.packs` (nút nhập,
  input file `accept=".fbx,.glb" multiple`, `#mocap-list`).
- `js/i18n.js`: +20 key `mocap.*` (VI/EN, kể cả 8 mã cảnh báo
  `mocap.warn.*`).

## Mô hình chuyển đổi (7 role key)

Playback/export của clone chỉ cử động 7 role key — `hips/spine/armL/armR/
legL/legR/head` — giống hệt clip procedural có sẵn. Mocap được chuyển về
đúng shape đó:

- Mỗi track quaternion nguồn → góc quay **tương đối so với tư thế nghỉ**
  (`q_rel = q · rest⁻¹`), rồi sang Euler XYZ (độ). Viewer set
  `bone.rotation[axis]` theo từng axis track, nên Euler tương đối là đại
  lượng đúng. Giả định: nguồn và đích cùng tư thế nghỉ T-pose (đúng với
  Mixamo → Mixamo và với rig do clone generate).
- **Chuỗi cột sống được gộp** (spine/spine2/chest/upperChest): nhân các
  quaternion world theo thứ tự cha → con rồi mới làm tương đối với rest,
  để không mất độ cong khi cúi/chào. Bỏ các xương này sẽ mất chuyển động.
- Xương khuỷu/gối/bàn tay/bàn chân **không có key** trong mô hình 7 key nên
  chuyển động của chúng không được phát (giống clip procedural — vốn cũng
  không cử động khuỷu/gối). Giới hạn này ghi rõ trong UI + docs; phase sau
  có thể thêm phát full-chain.
- Track vị trí Hips → track `hips` dịch dọc (unit `m`, giá trị = y − restY);
  viewer chỉ áp `m` lên `position.y`, exporter bỏ qua track `m` (giống
  procedural). Root motion ngang (x/z) chỉ được **ghi lại** trong
  `rootMotionDisp` + cảnh báo `root-motion-xz`, không phát.
- Track trùng xương (2 track quaternion cho cùng một xương — file GLB do
  exporter cũ của clone tạo, mỗi axis một channel) được **gộp** trước khi
  map role (nhân quaternion theo thứ tự trục x → y → z), không nhân đôi góc.
- Tên xương Mixamo có 2 dạng: `mixamorig:Hips` (có `:`) và `mixamorigHips`
  (không `:`) — cả hai đều được strip. Xem "Bug tìm được" bên dưới.

## Retarget / gate (không nới lỏng)

- Clip mocap có `kind: 'mocap'` (không phải `'attack'`) nên không bị REVIEW
  tự động theo kind; các luật còn lại áp nguyên: coverage < 80% → FAIL;
  role bắt buộc chưa giải quyết (warning High: Spine ambiguous, Chest
  missing) → FAIL; Test Rig < 70 mà chưa "Vẫn chấp nhận" → BLOCKED;
  coverage < 95% → REVIEW; còn lại Ready.
- Validation chạy trên **mapping của nhân vật đích** (`state.mapping`),
  không phải mapping của file nguồn. Mapping của file nguồn chỉ dùng để
  chuyển track + hiển thị (map được bao nhiêu / 23 role).
- Đo thực tế: trên target 21 xương Mixamo (mapping 19/23, có 2 warning High)
  clip mocap **FAIL** đúng như clip có sẵn — không Apply/export được. Trên
  target Standard 64 (mapping 23/23, Test Rig 83) clip mocap **Ready** và
  Apply được. Cả hai đều assert trong test.

## Bind xương thật (bài học 2026-11-27)

Track phải bind vào **xương thật**, không bind vào node hiển thị/canonical
(lỗi cũ: `findNode` gặp khớp hiển thị trước làm xương đông cứng):

- `boneMapForPlayback` (phát thử): index các `SkinnedMesh.skeleton.bones`
  trước, chỉ fallback sang `getObjectByName` khi không có trong skeleton.
- `exportCharacterGLB`: cùng cách giải quyết (skeleton trước, rồi mới
  `getObjectByName`).
- Test assert `targetBones` của clip đều là tên khớp thật có trong file
  (`nhanvat2_Rigged.glb`, 21 joints) — `spine: null` (ambiguous, đúng),
  còn lại đều khớp tên thật.

## Sửa bug exporter cũ (phát hiện khi làm mocap)

Exporter cũ viết **một `QuaternionKeyframeTrack` cho mỗi (xương, axis)**.
Với xương có 2–3 axis track (clip wave, và mọi xương mocap) các track xung
đột nhau, chỉ track cuối cùng còn hiệu lực trong file GLB xuất ra. Sửa bằng
`combineAxisTracksToQuats` (`js/clip-tracks.js`): gộp các track theo trục
thành **một** track quaternion duy nhất cho mỗi xương (times = hợp các
times, quat từ Euler XYZ đã gộp). Với track 1 trục, kết quả giống hệt cũ.
Test assert: clip wave (armR x 15 + z 120) gộp đúng một quat, mọi quat ra
đều có độ dài 1.

## Bug tìm được khi test file FBX thật

File `thieulam-Rigged-Mocap.fbx` dùng tên xương `mixamorigHips` (không có
dấu `:`) thay vì `mixamorig:Hips`. `stripPrefix` trong `js/mapping.js` lúc
đầu chỉ strip `mixamorig:` nên **0/1 clip map được** (`no-mappable-bones`).
Đã sửa: strip cả hai dạng (`/^mixamorig:?/`) trong `js/mapping.js` và
`js/mocap-import.js`. Sau sửa, file này import 1/1. Test ghim cả hai dạng
tên (unit test `sourceBoneToRole` + `autoMap`).

## Số đo thật

### Test suite `test/test-mocap-import.js` — 48 PASS / 0 FAIL (chạy 2 lần)

- Dữ liệu tổng hợp kiểu Mixamo (21 xương thật từ `nhanvat2_Rigged.glb`):
  clip Idle 2s, 22 track (7 key × 3 trục + hips bob); spine gộp đúng
  20° + 10° = 30°; armL z 45°, hips y 45°, head y 15°, legL x 30°;
  hips bob tương đối [0, 0.1, 0]; root motion dy 0.1 m; map 19/23.
- Track trùng xương gộp đúng (RightArm x 30 + y 20, không nhân đôi).
- GLB thật `nv2_Retarget_AttackMelee.glb` (export của trang thật, 5 clip):
  đọc trực tiếp bằng `test/glb-read.js`, clip đầu `Primary_Melee_A_Slow`
  1.3667s, 22 channel → 22 track, max |góc| 114.8°, source mapping 21/23
  (skeleton này có Chest, không có Spine1/Spine2).
- Retarget: FAIL trên target 21 xương (đúng), Ready trên target 23/23.
- Edge: animation rỗng / không map được vẫn được liệt kê với
  `mappable: false` + cảnh báo; import trùng file dedupe id (`-2`).

### Đường parse FBX thật (script `/tmp/three-node/verify-fbx-mocap.mjs`,
### three r160, đã chạy — script đã mất theo `/tmp` khi VM dọn, số đo còn
### trong docs này)

| File | Animations | Kết quả |
|---|---|---|
| `nhanvat23/nhanvat2_Rigged_Anims.fbx` (2.99 MB) | Armature\|Attack 2.38s, Run 0.79s, Idle 2.38s (66 track mỗi cái) | 3/3 mappable, 22 track/clip, max 72.0° / 24.9° / 7.5°, Run có root motion z 0.03 m |
| `.test-fbx/thieulam-Rigged-Mocap.fbx` (27.88 MB) | StaffSpin 3.99s, 22 track | 1/1 sau fix tên (trước fix 0/1), 100 frame, 22 track, max 179.0° (xoay gần đủ vòng), root motion x 0.323 / y 0.235 / z 0.4 m → cảnh báo `root-motion-xz` + `spine-chain-incomplete` |
| `.test-fbx/coco-Rigged-Animated.fbx` (17.72 MB) | Idle 2.40s, Run 0.80s, Attack 0.90s | 3/3 mappable, 13–19 track/clip, max 5.0° / 26.0° / 75.0°, Run cảnh báo `spine-chain-incomplete` |

Lưu ý: parse FBX trong Node cần stub `window.URL.createObjectURL` +
`document.createElementNS` (texture nhúng) — chỉ là stub của script
kiểm chứng, không phải code repo.

### Toàn bộ suite (sau khi nối UI) — 2 lần, 0 FAIL

Mỗi lượt 2,394 checks: test-phases 70, test-nv2 19, test-testrig 38,
test-round2 43, test-round3 105, test-round4 27, test-autogen 30,
test-mocap-import 48, test-animation-recheck 86, test-analyzer 73,
test-analyzer4 53, test-cleaner 117, test-lod 66, test-retopology 59,
test-texture 79, test-skinned 51, test-viewer-exact 241, test-round5a 251,
test-round5b 400, test-round5c 273, test-round5d 217, test-i18n 48.
`node --check` sạch mọi file js/ + test/ mới/sửa.

## Giới hạn (trung thực)

- **Chưa test trên trình duyệt/điện thoại thật.** Nút bấm, render danh sách,
  phát thử trên viewer và export GLB của clip mocap mới chỉ được kiểm chứng
  ở mức module + test Node; cần user thử trên trình duyệt thật với file FBX
  mocap (vd `thieulam-Rigged-Mocap.fbx`).
- Chỉ phát 7 khớp chính (không khuỷu/gối/bàn tay/bàn chân) — giống clip
  procedural. Cần full-chain thì làm phase sau.
- Giả định tư thế nghỉ T-pose giống nhau giữa nguồn và đích. Nguồn có tư
  thế nghỉ khác (vd A-pose) sẽ lệch góc.
- Root motion ngang (x/z) không được phát, chỉ ghi lại.
- FBXLoader r160, chuẩn Mixamo. FBX có cấu trúc lạ (nhiều root, channel
  thiếu) sẽ fail trung thực với cảnh báo, không ép qua.
- Không export FBX (chỉ GLB như flow hiện có).
- Import file FBX lớn giữ tạm cả mesh trong bộ nhớ lúc parse (chỉ animation
  được giữ lại sau đó).
- Chất lượng retarget phụ thuộc mapping 23 role của nhân vật đích.
- Bài học hạ tầng: `/tmp` trên VM bị dọn sạch khi VM recycle (cả script
  verify FBX lẫn file landmark trích thử đều mất); fixture của test phải
  nằm trong repo (`test/`), không để ở `/tmp`.
