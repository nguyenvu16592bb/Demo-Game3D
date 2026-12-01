// test-mocap-skinbind-sample.js — Nhân vật mẫu + skeleton preview BVH.
//
// Chạy:  node test/test-mocap-skinbind-sample.js
// (Node resolve hook cho bare 'three' + 'three/addons/*' — xem
// test/three-resolve-hook.mjs; pattern như test/test-multiform.js.)
// Ghi ra test-mocap-skinbind-sample.json bên cạnh (tự sinh — KHÔNG đẩy).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { register } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
register('./three-resolve-hook.mjs', import.meta.url);
const THREE = await import('three');
const sample = await import('../js/mocap-skinbind-sample.js');
const preview = await import('../js/mocap-skinbind-preview.js');

let pass = 0, fail = 0;
const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const eps = (a, b, t) => Math.abs(a - b) <= t;
const V = (arr) => ({ x: arr[0], y: arr[1], z: arr[2] });

// ---------- 1. Nhân vật mẫu ----------
const { object, stats } = sample.buildSampleCharacter(THREE);
check('sample: 1 mesh', stats.meshes === 1, `meshes=${stats.meshes}`);
check('sample: mesh-only (không skin)', stats.skinnedMeshes === 0);
check('sample: cao 1,8 m', eps(stats.height, 1.8, 0.05), `height=${stats.height.toFixed(3)}`);
check('sample: chân chạm y=0', eps(stats.feetMinY, 0, 0.02), `feetMinY=${stats.feetMinY.toFixed(3)}`);
check('sample: >1000 đỉnh', stats.verts > 1000, `verts=${stats.verts}`);
// positions/positionsFull là MẢNG TRIPLE [x,y,z] — đúng shape
// analyzeCharacter() trong js/import.js (không phải mảng phẳng).
check('sample: positions là mảng triple', Array.isArray(stats.positions[0]) && stats.positions[0].length === 3);
check('sample: positionsFull đủ mọi đỉnh', stats.positionsFull.length === stats.verts, `positionsFull=${stats.positionsFull.length}`);
check('sample: positions mẫu đúng công thức step (floor(verts/4000))', stats.positions.length === Math.ceil(stats.verts / Math.max(1, Math.floor(stats.verts / 4000))), `positions=${stats.positions.length}`);
check('sample: mọi vị trí hữu hạn', stats.positionsFull.every((t) => t.every(Number.isFinite)));
check('sample: tên mẫu', sample.SAMPLE_CHARACTER_NAME === 'Nhan vat mau (procedural)');
check('sample: chiều cao hằng 1,8', sample.SAMPLE_HEIGHT_M === 1.8);
check('sample: object là Group có 1 mesh con', object && object.type === 'Group' && object.children.length === 1);
check('sample: mesh con có BoxGeometry (không skin)', object.children[0].isMesh && !object.children[0].isSkinnedMesh);

// Kiểm từng bộ phận có mặt (đếm đỉnh theo vùng không gian, trên mesh đã merge).
// positions là mảng triple [x,y,z] — duyệt theo triple.
const pos = stats.positions;
const inBox = (x0, x1, y0, y1, z0, z1) => {
  let n = 0;
  for (const [x, y, z] of pos) {
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1) n++;
  }
  return n;
};
check('sample: đầu ở y 1,55–1,82', inBox(-0.13, 0.13, 1.55, 1.82, -0.13, 0.13) > 20, `${inBox(-0.13, 0.13, 1.55, 1.82, -0.13, 0.13)} đỉnh`);
check('sample: thân ở y 0,95–1,45', inBox(-0.17, 0.17, 0.95, 1.45, -0.17, 0.17) > 100);
check('sample: tay trái x < -0,2', inBox(-0.4, -0.2, 0.8, 1.45, -0.1, 0.1) > 20);
check('sample: tay phải x > 0,2', inBox(0.2, 0.4, 0.8, 1.45, -0.1, 0.1) > 20);
check('sample: chân trái x ~ -0,12', inBox(-0.22, -0.02, 0.0, 0.95, -0.1, 0.2) > 20);
check('sample: chân phải x ~ 0,12', inBox(0.02, 0.22, 0.0, 0.95, -0.1, 0.2) > 20);
check('sample: cổ hẹp hơn thân (x quanh 0 hẹp ở y 1,45–1,55)', inBox(-0.07, 0.07, 1.44, 1.56, -0.07, 0.07) > 0);
check('sample: 2 chân tách nhau (khe giữa x -0,03..0,03 ở y 0,3–0,8, dưới chậu)', inBox(-0.03, 0.03, 0.3, 0.8, -0.1, 0.1) === 0, `${inBox(-0.03, 0.03, 0.3, 0.8, -0.1, 0.1)} đỉnh ở khe`);

// mergeGeometriesSimple dùng nội bộ: hợp 2 box không đổi tổng đỉnh.
const b1 = new THREE.BoxGeometry(1, 1, 1);
const b2 = new THREE.BoxGeometry(1, 1, 1);
b2.translate(2, 0, 0);
const merged = sample.mergeGeometriesSimple([b1, b2]);
check('sample: merge 2 box giữ đủ đỉnh', merged.attributes.position.count === b1.attributes.position.count + b2.attributes.position.count, `${merged.attributes.position.count} đỉnh`);
const mArr = merged.attributes.position.array;
let xMin = Infinity, xMax = -Infinity;
for (let i = 0; i < mArr.length; i += 3) { xMin = Math.min(xMin, mArr[i]); xMax = Math.max(xMax, mArr[i]); }
check('sample: merge giữ khoảng x 1,5–2,5 của box 2', eps(xMin, -0.5, 0.01) && eps(xMax, 2.5, 0.01), `x ${xMin.toFixed(2)}..${xMax.toFixed(2)}`);

// ---------- 2. Skeleton preview — BVH CMU thật ----------
const cmuPath = resolve(repoRoot, 'data/mocap/cmu-12/02_01.bvh');
const cmuText = readFileSync(cmuPath, 'utf8');
const hier = preview.parseBvhHierarchy(cmuText);
check('preview: CMU 02_01 có 31 khớp (không tính End Site)', hier.joints.filter((j) => !j.isEnd).length === 31, `${hier.joints.filter((j) => !j.isEnd).length} khớp`);
check('preview: có khớp Hips gốc', hier.roots.includes('Hips'));
check('preview: khớp chân trái đủ (LeftUpLeg/LeftLeg/LeftFoot)', hier.byName.has('LeftUpLeg') && hier.byName.has('LeftLeg') && hier.byName.has('LeftFoot'));
check('preview: End Site có hậu tố _End', hier.joints.some((j) => j.isEnd && j.name.endsWith('_End')));
const rest = preview.previewRestHeight(hier);
check('preview: chiều cao nghỉ CMU ~25 đơn vị (không phải mét)', rest.height > 20 && rest.height < 30, `height=${rest.height.toFixed(2)}`);
const sc = preview.previewScaleForHeight(rest.height);
check('preview: tỉ lệ scale ~0,068 để về 1,7 m', eps(sc, 1.7 / rest.height, 1e-9) && sc > 0.05 && sc < 0.09, `scale=${sc.toFixed(4)}`);
check('preview: scaleForHeight(0) an toàn = 1', preview.previewScaleForHeight(0) === 1);

const built = preview.buildPreviewFromBvh(THREE, cmuText, '02_01.bvh');
check('preview: build ra clip', !!built.clip && built.duration > 0, `duration=${built.duration.toFixed(2)} s`);
check('preview: 31 khớp', built.jointCount === 31, `${built.jointCount}`);
// 31 khớp: gốc Hips có 2 track (position + quaternion), 30 khớp còn lại
// mỗi khớp 1 track quaternion = 32 track.
check('preview: clip có 32 track (31 quaternion + 1 position)', built.clip.tracks.length === 32, `${built.clip.tracks.length} tracks`);
check('preview: group đã scale về ~1,7 m', eps(built.group.scale.x, sc, 1e-9));
const mixer = new THREE.AnimationMixer(built.group);
const action = mixer.clipAction(built.clip);
action.setLoop(THREE.LoopRepeat, Infinity);
const wPos = (name, t) => {
  preview.samplePreviewPose(mixer, action, built.duration, t);
  built.group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  built.jointsByName.get(name).getWorldPosition(v);
  return v;
};
const w0 = wPos('LeftHand', 0);
const wMid = wPos('LeftHand', built.duration / 2);
check('preview: tư thế frame 0 khác frame giữa (cổ tay trái)', w0.distanceTo(wMid) > 0.05, `Δ=${w0.distanceTo(wMid).toFixed(3)} m`);
const root0 = wPos('Hips', 0);
const rootMid = wPos('Hips', built.duration / 2);
const rootEnd = wPos('Hips', built.duration * 0.9);
// Đi tại chỗ (2026-12-01): hông giữ nguyên X/Z suốt clip (chỉ nhún Y) —
// nếu không, skeleton Walk đi +Z ~4 m và ra khỏi khung hình giữa clip.
check('preview: hông giữ X/Z tại chỗ (đi tại chỗ)', Math.abs(rootMid.x - root0.x) < 0.05 && Math.abs(rootMid.z - root0.z) < 0.05 && Math.abs(rootEnd.x - root0.x) < 0.05 && Math.abs(rootEnd.z - root0.z) < 0.05, `mid Δx=${(rootMid.x - root0.x).toFixed(3)}, Δz=${(rootMid.z - root0.z).toFixed(3)}`);
const hipsYs = [0, 0.25, 0.5, 0.75, 0.95].map((f) => wPos('Hips', built.duration * f).y);
check('preview: hông vẫn nhún Y (giữ nhịp dáng đi)', Math.max(...hipsYs) - Math.min(...hipsYs) > 0.01, `Y ${Math.min(...hipsYs).toFixed(3)}..${Math.max(...hipsYs).toFixed(3)} m`);
check('preview: clampPreviewTime kẹp cuối clip', eps(preview.clampPreviewTime(built.duration, built.duration), built.duration - 1 / 60, 1e-9));
check('preview: clampPreviewTime(âm)=0', preview.clampPreviewTime(-1, built.duration) === 0);

// Góc khớp trên skeleton preview: khuỷu/gối đo được và nằm trong biên audit.
const poseAt = (t) => {
  preview.samplePreviewPose(mixer, action, built.duration, t);
  built.group.updateMatrixWorld(true);
  const p = (n) => { const v = new THREE.Vector3(); built.jointsByName.get(n).getWorldPosition(v); return v; };
  return {
    elbowL: preview.jointAngleDeg(p('LeftArm'), p('LeftForeArm'), p('LeftHand')),
    kneeL: preview.jointAngleDeg(p('LeftUpLeg'), p('LeftLeg'), p('LeftFoot')),
  };
};
const a0 = poseAt(0), aMid = poseAt(built.duration / 2);
check('preview: khuỷu trái đo được 0–180° (frame 0 tay thẳng ~180° là đúng)', a0.elbowL != null && a0.elbowL >= 0 && a0.elbowL <= 180, `${a0.elbowL?.toFixed(1)}°`);
check('preview: gối trái đo được 0–180°', a0.kneeL != null && a0.kneeL >= 0 && a0.kneeL <= 180, `${a0.kneeL?.toFixed(1)}°`);
check('preview: khuỷu thay đổi giữa các frame', Math.abs(a0.elbowL - aMid.elbowL) > 0.5 || Math.abs(a0.kneeL - aMid.kneeL) > 0.5, `khuỷu ${a0.elbowL?.toFixed(1)}→${aMid.elbowL?.toFixed(1)}°, gối ${a0.kneeL?.toFixed(1)}→${aMid.kneeL?.toFixed(1)}°`);
// Tay vung: cổ tay trái di chuyển đáng kể trên toàn clip Walk (đi tại chỗ
// nên đây là vung tay quanh thân, không cộng quãng đường đi về trước).
let travelL = 0, prevW = null;
const steps = 60;
for (let i = 0; i <= steps; i++) {
  const w = wPos('LeftHand', (i / steps) * built.duration);
  if (prevW) travelL += w.distanceTo(prevW);
  prevW = w.clone();
}
check('preview: tay vung trái > 0,3 m trên Walk', travelL > 0.3, `travel=${travelL.toFixed(2)} m`);
// Role map: tên khớp CMU -> role (dùng bvhBoneToRole thật).
const roleMap = preview.previewRoleMap(built.jointsByName);
check('preview: roleMap có handL/handR/footL/footR', roleMap.has('handL') && roleMap.has('handR') && roleMap.has('footL') && roleMap.has('footR'));
check('preview: roleMap handL trỏ đúng khớp LeftHand', roleMap.get('handL')?.name === 'LeftHand');

// Mini-BVH tổng hợp: kiểm parser hierarchy + scale + pose không cần file lớn.
const miniBvh = `HIERARCHY
ROOT Hips
{
  OFFSET 0 100 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Chest
  {
    OFFSET 0 50 0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Neck
    {
      OFFSET 0 20 0
      CHANNELS 3 Zrotation Xrotation Yrotation
      End Site
      {
        OFFSET 0 10 0
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.033333
0 100 0 0 0 0 0 0 0 0 0 0
0 100 0 0 0 0 0 0 0 0 0 0`;
const mini = preview.parseBvhHierarchy(miniBvh);
check('preview: mini-BVH 3 khớp + 1 End', mini.joints.filter((j) => !j.isEnd).length === 3 && mini.joints.filter((j) => j.isEnd).length === 1);
check('preview: mini-BVH cha Chest=Hips', mini.byName.get('Chest').parent === 'Hips');
const miniRest = preview.previewRestHeight(mini);
// Chiều cao nghỉ = span maxY−minY: khớp cao nhất (Neck End) y=180, thấp
// nhất (Hips) y=100 → 80, KHÔNG phải 180 (gốc Hips đã ở y=100).
check('preview: mini-BVH chiều cao nghỉ 80 (span 100→180)', eps(miniRest.height, 80, 1e-6), `height=${miniRest.height}`);
const miniBuilt = preview.buildPreviewFromBvh(THREE, miniBvh, 'mini.bvh');
check('preview: mini-BVH scale = 1,7/80', eps(miniBuilt.scale, 1.7 / 80, 1e-9));
check('preview: mini-BVH clip 2 frame', miniBuilt.duration > 0);
check('preview: jointAngleDeg góc vuông = 90°', eps(preview.jointAngleDeg(V([1, 0, 0]), V([0, 0, 0]), V([0, 1, 0])), 90, 0.01));
check('preview: jointAngleDeg thẳng = 180°', eps(preview.jointAngleDeg(V([1, 0, 0]), V([0, 0, 0]), V([-1, 0, 0])), 180, 0.01));
check('preview: jointAngleDeg thiếu điểm = null', preview.jointAngleDeg(null, V([0, 0, 0]), V([1, 0, 0])) === null);
check('preview: parseBvhHierarchy(text rỗng) ném lỗi', (() => { try { preview.parseBvhHierarchy(''); return false; } catch (_) { return true; } })());

// ---------- 3. Kiểm tĩnh: HTML + trang đã nối đúng ----------
// (Kiểm ở mức source — browser probe sẽ kiểm trạng thái nút thật.)
const html = readFileSync(resolve(repoRoot, 'tools/mocap-skinbind.html'), 'utf8');
check('html: có nút nhân vật mẫu #msb-btn-sample', /id="msb-btn-sample"/.test(html));
check('html: nút mẫu nằm cạnh nút Auto-Rig', html.indexOf('msb-btn-sample') > html.indexOf('msb-btn-autorig') && html.indexOf('msb-btn-sample') - html.indexOf('msb-btn-autorig') < 300);
check('html: có ô thông tin preview #msb-preview-info', /id="msb-preview-info"/.test(html));
check('html: CSS disabled xám đặc (không chỉ opacity)', /button:disabled\s*\{[^}]*background:#2a2f3a/.test(html) && /button:disabled\s*\{[^}]*color:#6b7280/.test(html));
check('html: CSS disabled có cursor not-allowed', /button:disabled\s*\{[^}]*cursor:not-allowed/.test(html));
const page = readFileSync(resolve(repoRoot, 'js/mocap-skinbind-page.js'), 'utf8');
check('page: import nhân vật mẫu', /mocap-skinbind-sample\.js/.test(page));
check('page: import preview', /mocap-skinbind-preview\.js/.test(page));
check('page: có refreshButtons()', /function refreshButtons\(\)/.test(page));
check('page: có loadSampleCharacter qua afterCharacterLoaded', /afterCharacterLoaded\(/.test(page) && /\$\('msb-btn-sample'\)\.onclick/.test(page));
check('page: có buildPreviewForClip', /function buildPreviewForClip\(clip\)/.test(page));
check('page: clip BVH gắn bvhText', /c\.bvhText = text/.test(page) && /c\.bvhText = bvhText/.test(page));
check('page: thông báo "Chưa có nhân vật" khi remap không nhân vật', /Chưa có nhân vật — nhập nhân vật hoặc dùng nhân vật mẫu trước/.test(page));
check('page: getState có preview + isSampleCharacter', /isSampleCharacter: state\.isSampleCharacter/.test(page) && /preview: state\.preview/.test(page));
check('page: nút Rigbiendang khóa trong refreshButtons', /btn-rigbiendang/.test(page) && /rb\.disabled = !hasChar/.test(page));
check('page: audit ghi rõ đo trên skeleton clip', /đo trên skeleton clip — chưa có nhân vật/.test(page));

const out = { pass, fail, checks };
writeFileSync(resolve(__dirname, 'test-mocap-skinbind-sample.json'), JSON.stringify(out, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
