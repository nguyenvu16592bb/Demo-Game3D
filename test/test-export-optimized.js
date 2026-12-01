// test-export-optimized.js — test js/export-optimized.js (Node).
// (a) buildOptimizedClips giảm keys thật, lệch ≤ 0.5° với rotTolDeg 0.5.
// (b) measureDeviationDeg đo đúng (giống hệt -> 0; lệch 10° -> ~10°).
// (c) Cổng fallback: ngưỡng maxDeviationDeg 0.01 -> trả blob đầy đủ +
//     fallback.reason có nội dung (exporter stub phân biệt được).
// (d) report: savedPct đúng công thức, bytesAfter < bytesBefore khi tối ưu
//     thành công (stub).
// (e) Cancel: signal abort trước bước 2 -> dừng, không trả blob tối ưu.
// (f) Mesh: dedupe đỉnh trùng + lượng tử hoá normal/uv (position giữ
//     Float32) + bỏ xương lá không dùng; scene gốc không bị sửa.
// (g) Đường GLB thật (exportCharacterGLB, không stub): blob là GLB,
//     verifyGLBQuantization PASS (normal Int16 normalized, uv Uint16
//     normalized, position Float32), bytesAfter < bytesBefore.
// (h) Đường FBX với stub exportFBX: filename .fbx, texture là no-op;
//     không stub: js/export-fbx.js hiện là TEMP STUB của builder khác
//     (chờ 3 s rồi throw lỗi rõ ràng) — exportOptimized lan truyền đúng
//     lỗi đó; khi writer thật thay stub thì đổi check này thành xuất
//     FBX thật + parseFBXHeader kiểm version 7400.
// (i) Test Rig đo được trên scene có SkinnedMesh + skeleton thật.
// Chỉ kiểm được ở trình duyệt (nhóm kiểm chứng làm tiếp): texture
// downscale thật (canvas), GLB parse bằng loader thật, FBX xuất thật
// khi js/export-fbx.js có mặt, đo Test Rig trên nhân vật thật.
// Run: node test/test-export-optimized.js (writes test-export-optimized.json).

// FileReader polyfill cho Node: GLTFExporter (three r160) ở chế độ binary
// dùng FileReader; trình duyệt có sẵn nên polyfill này chỉ phục vụ test.
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class {
    constructor() { this.result = null; this.onloadend = null; this.onerror = null; }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf; if (this.onloadend) this.onloadend();
      }).catch((e) => { if (this.onerror) this.onerror(e); });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = 'data:application/octet-stream;base64,'
          + Buffer.from(buf).toString('base64');
        if (this.onloadend) this.onloadend();
      }).catch((e) => { if (this.onerror) this.onerror(e); });
    }
  };
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
register('./three-resolve-hook.mjs', import.meta.url);
register('./three-addons-hook.mjs', import.meta.url);
const THREE = await import('three');
const {
  exportOptimized, buildOptimizedClips, measureDeviationDeg,
  verifyGLBQuantization, optimizeSceneMeshes,
} = await import('../js/export-optimized.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-export-optimized.json');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, pass: !!cond, detail: String(detail) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- fixtures ----------
function makeSwingProcClip() {
  const fps = 30, dur = 2, n = 61;
  const times = Array.from({ length: n }, (_, i) => +(i / fps).toFixed(6));
  return {
    name: 'Swing', duration: dur, fps,
    tracks: [
      { bone: 'armL', axis: 'x', unit: 'deg', times: [...times], values: times.map((t) => 60 * Math.sin(Math.PI * t / dur)) },
      { bone: 'armL', axis: 'z', unit: 'deg', times: [...times], values: times.map((t) => 10 * Math.sin(2 * Math.PI * t / dur)) },
      { bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: times.map((t) => 0.02 * Math.sin(2 * Math.PI * t / dur)) },
      // Track hằng identity (xoay 0°) — phải bị dropConstantTracks bỏ.
      { bone: 'spine', axis: 'z', unit: 'deg', times: [...times], values: times.map(() => 0) },
    ],
  };
}
function makeSingleAxisClip(offsetDeg = 0) {
  const times = [0, 0.5, 1];
  return {
    name: 'Tilt', duration: 1, fps: 3,
    tracks: [{ bone: 'armL', axis: 'x', unit: 'deg', times, values: [0, 20 + offsetDeg, 0] }],
  };
}
function makeBoxScene() {
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1.8, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x888888 }));
  const bone = new THREE.Object3D();
  bone.name = 'Hips';
  scene.add(mesh);
  scene.add(bone);
  return scene;
}
// Geometry 2 tam giác giống hệt nhau (6 đỉnh, trùng cả pos/normal/uv)
// -> dedupe phải còn 3 đỉnh.
function makeDupVertScene() {
  const scene = new THREE.Scene();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(
    [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 2));
  scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 })));
  return scene;
}
// SkinnedMesh: Root -> ArmL (dùng, có track) + Root -> Tail (lá, 0 weight,
// không track -> phải bị bỏ). Root 0 weight nhưng là tổ tiên xương dùng
// -> phải được GIỮ.
function makeSkinnedScene() {
  const scene = new THREE.Scene();
  const geo = new THREE.BoxGeometry(1, 1.8, 0.5, 4, 4, 4);
  const count = geo.attributes.position.count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) {
    si[v * 4] = 1; sw[v * 4] = 1; // mọi đỉnh thuộc ArmL
    si[v * 4 + 1] = 0; sw[v * 4 + 1] = 0;
    si[v * 4 + 2] = 0; sw[v * 4 + 2] = 0;
    si[v * 4 + 3] = 0; sw[v * 4 + 3] = 0;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const root = new THREE.Bone();
  root.name = 'Root'; root.position.set(0, 0.9, 0);
  const armL = new THREE.Bone();
  armL.name = 'ArmL'; armL.position.set(0.3, 0.4, 0);
  const tail = new THREE.Bone();
  tail.name = 'Tail'; tail.position.set(0, 0.2, 0);
  root.add(armL); root.add(tail);
  const skeleton = new THREE.Skeleton([root, armL, tail]);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
  mesh.add(root);
  mesh.bind(skeleton);
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  return scene;
}
// Stub exporter: lần gọi 1 (bản đầy đủ) -> 1000 B tag FULL, lần 2 (tối ưu)
// -> 600 B tag OPT. Ghi lại số keys nhận được để chứng minh bản tối ưu
// nhận clip đã rút gọn.
function makeStubExporter() {
  let calls = 0;
  const log = [];
  const fn = async (scene, clips) => {
    calls++;
    const keys = (clips || []).reduce(
      (s, c) => s + c.tracks.reduce((a, t) => a + t.times.length, 0), 0);
    log.push({ call: calls, clipCount: (clips || []).length, keys });
    const size = calls === 1 ? 1000 : 600;
    const tag = calls === 1 ? 'FULL' : 'OPT';
    return new Blob([tag + '-'.repeat(size - tag.length)], { type: 'model/gltf-binary' });
  };
  fn.calls = () => calls;
  fn.log = () => log;
  return fn;
}

const ROLE_MAP = { hips: 'Hips', upperArmL: 'ArmL', spine: 'Spine' };

// ---------- (a) buildOptimizedClips ----------
console.log('=== (a) buildOptimizedClips ===');
{
  const orig = [makeSwingProcClip()];
  const r = buildOptimizedClips(orig, { rotTolDeg: 0.5 });
  check('opt-clips: keysBefore = 244 (4 track x 61 key)', r.keysBefore === 244, `keysBefore=${r.keysBefore}`);
  check('opt-clips: giảm keys thật', r.keysAfter < r.keysBefore, `${r.keysBefore} -> ${r.keysAfter}`);
  check('opt-clips: maxDeviationDeg ≤ 0.5 với rotTolDeg 0.5',
    r.maxDeviationDeg <= 0.5, `${r.maxDeviationDeg.toFixed(4)}°`);
  check('opt-clips: giữ tên + duration clip', r.clips.length === 1
    && r.clips[0].name === 'Swing' && r.clips[0].duration === 2);
  check('opt-clips: track hằng identity (spine z=0) bị bỏ hẳn',
    !r.clips[0].tracks.some((t) => t.bone === 'spine'),
    `tracks còn: ${r.clips[0].tracks.map((t) => t.bone + '/' + t.axis).join(',')}`);
  check('opt-clips: không sửa clip gốc', orig[0].tracks.length === 4
    && orig[0].tracks[3].values.every((v) => v === 0));
  console.log(`  keys ${r.keysBefore} -> ${r.keysAfter}, maxDev ${r.maxDeviationDeg.toFixed(4)}°`);
}

// ---------- (b) measureDeviationDeg ----------
console.log('=== (b) measureDeviationDeg ===');
{
  const a = [makeSingleAxisClip(0)];
  // Giống hệt -> ~0 (không đúng 0 tuyệt đối: quatNormalize làm tròn
  // float64 cho góc ~3e-6° — bằng 0 về mặt vật lý, nên ngưỡng 1e-4°).
  check('deviation: clip giống hệt -> 0', measureDeviationDeg(a, a) < 1e-4, `${measureDeviationDeg(a, a)}°`);
  const b = [makeSingleAxisClip(10)];
  // Đỉnh lệch 10° nằm đúng tại key t=0.5; 30 mẫu đều (t=s/29) không rơi
  // đúng 0.5 nên đo thấp hơn — dùng 3 mẫu (0 / 0.5 / 1) để đo đúng đỉnh.
  const dev = measureDeviationDeg(a, b, 3);
  check('deviation: lệch 10° -> ~10°', approx(dev, 10, 0.01), `${dev.toFixed(4)}°`);
  const c = [makeSingleAxisClip(-10)];
  check('deviation: lệch -10° -> ~10°', approx(measureDeviationDeg(a, c, 3), 10, 0.01));
  check('deviation: clip rỗng -> 0',
    measureDeviationDeg([{ name: 'E', duration: 1, tracks: [] }], [{ name: 'E', duration: 1, tracks: [] }]) === 0);
}

// ---------- (c) cổng fallback ----------
console.log('=== (c) fallback gate ===');
{
  const stub = makeStubExporter();
  const scene = makeBoxScene();
  const clips = [makeSwingProcClip()];
  const progressFracs = [];
  const { blob, filename, report } = await exportOptimized({
    scene, procClips: clips, roleBoneMap: ROLE_MAP, format: 'glb',
    options: { maxDeviationDeg: 0.01, exportGLB: stub },
    onProgress: (f) => progressFracs.push(f),
  });
  const text = await blob.text();
  check('fallback: trả blob ĐẦY ĐỦ (tag FULL, không phải OPT)',
    text.startsWith('FULL'), `tag=${text.slice(0, 4)}`);
  check('fallback: report.fallback có lý do', !!report.fallback
    && typeof report.fallback.reason === 'string' && report.fallback.reason.length > 0,
    report.fallback && report.fallback.reason);
  check('fallback: lý do nhắc tới độ lệch / ngưỡng',
    /lệch|ngưỡng/.test(report.fallback.reason), report.fallback.reason);
  check('fallback: bytesAfter = bytesBefore, savedPct = 0',
    report.bytesAfter === report.bytesBefore && report.savedPct === 0,
    `${report.bytesBefore} -> ${report.bytesAfter}, ${report.savedPct}%`);
  check('fallback: exporter được gọi đủ 2 lần (đầy đủ + tối ưu thử)',
    stub.calls() === 2, `calls=${stub.calls()}`);
  check('fallback: Test Rig không đo được -> null + not-measurable-here',
    report.testRigBefore === null && report.testRigAfter === null
    && report.testRigReason === 'not-measurable-here',
    `before=${report.testRigBefore} after=${report.testRigAfter} reason=${report.testRigReason}`);
  check('fallback: texture Node -> downscaled=false + ghi lý do',
    report.textureDownscaled === false && /Node|canvas/i.test(report.textureNote),
    report.textureNote);
  check('fallback: onProgress kết thúc ở 1', progressFracs[progressFracs.length - 1] === 1,
    `fracs=${progressFracs.join(',')}`);
  check('fallback: steps đủ 6 bước', report.steps.length === 6
    && report.steps.map((s) => s.name).join(',') === 'full-export,optimize-clips,testrig-before,optimize-mesh,testrig-after,optimized-export',
    report.steps.map((s) => s.name).join(','));
  void filename;
}

// ---------- (d) report + success path (stub) ----------
console.log('=== (d) success path (stub) ===');
{
  const stub = makeStubExporter();
  const scene = makeBoxScene();
  const clips = [makeSwingProcClip()];
  const clipsSnapshot = JSON.stringify(clips);
  const vertsBefore = scene.children[0].geometry.attributes.position.count;
  const { blob, filename, report } = await exportOptimized({
    scene, procClips: clips, roleBoneMap: ROLE_MAP, format: 'glb',
    options: { exportGLB: stub },
  });
  const text = await blob.text();
  check('success: trả blob TỐI ƯU (tag OPT)', text.startsWith('OPT'), `tag=${text.slice(0, 4)}`);
  check('success: filename character-optimized.glb', filename === 'character-optimized.glb', filename);
  check('success: bytesBefore=1000, bytesAfter=600 (stub)',
    report.bytesBefore === 1000 && report.bytesAfter === 600,
    `${report.bytesBefore} -> ${report.bytesAfter}`);
  const expectedPct = ((1000 - 600) / 1000) * 100;
  check('success: savedPct = (before-after)/before*100',
    approx(report.savedPct, expectedPct, 1e-9), `${report.savedPct}% (mong ${expectedPct}%)`);
  check('success: bytesAfter < bytesBefore', report.bytesAfter < report.bytesBefore);
  check('success: fallback null', report.fallback === null);
  check('success: keys giảm (report)', report.keysAfter < report.keysBefore,
    `${report.keysBefore} -> ${report.keysAfter}`);
  check('success: maxDeviationDeg ≤ 0.5 (report)', report.maxDeviationDeg <= 0.5,
    `${report.maxDeviationDeg}°`);
  check('success: bản tối ưu nhận clip đã rút gọn keys',
    stub.log()[1].keys < stub.log()[0].keys,
    `full keys=${stub.log()[0].keys} opt keys=${stub.log()[1].keys}`);
  check('success: scene gốc KHÔNG bị sửa (số đỉnh giữ nguyên)',
    scene.children[0].geometry.attributes.position.count === vertsBefore,
    `verts=${scene.children[0].geometry.attributes.position.count} (gốc ${vertsBefore})`);
  check('success: procClips gốc KHÔNG bị sửa', JSON.stringify(clips) === clipsSnapshot);
}

// ---------- (e) cancel ----------
console.log('=== (e) cancel ===');
{
  const stub = makeStubExporter();
  const c1 = new AbortController();
  c1.abort(); // abort trước bước 2 (thậm chí trước bước 1)
  let err1 = null;
  try {
    await exportOptimized({
      scene: makeBoxScene(), procClips: [makeSwingProcClip()],
      roleBoneMap: ROLE_MAP, format: 'glb',
      options: { exportGLB: stub }, signal: c1.signal,
    });
  } catch (e) { err1 = e; }
  check('cancel: signal abort trước -> throw Error(cancelled)',
    err1 && err1.message === 'cancelled', err1 && err1.message);
  check('cancel: abort trước -> exporter KHÔNG được gọi',
    stub.calls() === 0, `calls=${stub.calls()}`);

  // Abort giữa chừng: stub tự abort ngay trong lần xuất đầy đủ.
  const c2 = new AbortController();
  const abortingStub = async () => {
    c2.abort();
    return new Blob(['FULL' + '-'.repeat(996)], { type: 'model/gltf-binary' });
  };
  let err2 = null;
  try {
    await exportOptimized({
      scene: makeBoxScene(), procClips: [makeSwingProcClip()],
      roleBoneMap: ROLE_MAP, format: 'glb',
      options: { exportGLB: abortingStub }, signal: c2.signal,
    });
  } catch (e) { err2 = e; }
  check('cancel: abort giữa bước 1->2 -> throw cancelled, không trả blob',
    err2 && err2.message === 'cancelled', err2 && err2.message);
}

// ---------- (f) mesh: dedupe + quantize + bỏ xương ----------
console.log('=== (f) mesh ===');
{
  const scene = makeDupVertScene();
  const geo = scene.children[0].geometry;
  check('mesh: fixture có 6 đỉnh trùng', geo.attributes.position.count === 6);
  const stats = optimizeSceneMeshes(scene, { textures: true });
  check('mesh: dedupe 6 -> 3 đỉnh', stats.verticesBefore === 6 && stats.verticesAfter === 3,
    `${stats.verticesBefore} -> ${stats.verticesAfter} (dedupe ${stats.dedupedVertices})`);
  check('mesh: index còn 6 chỉ số, trỏ đúng 3 đỉnh',
    geo.index.count === 6 && Math.max(...geo.index.array) === 2);
  check('mesh: normal thành Int16 normalized',
    geo.attributes.normal.array.constructor === Int16Array
    && geo.attributes.normal.normalized === true);
  check('mesh: uv thành Uint16 normalized',
    geo.attributes.uv.array.constructor === Uint16Array
    && geo.attributes.uv.normalized === true);
  check('mesh: position GIỮ Float32 (không lượng tử hoá)',
    geo.attributes.position.array.constructor === Float32Array);

  const skinned = makeSkinnedScene();
  const mesh = skinned.children[0];
  const bonesBefore = mesh.skeleton.bones.map((b) => b.name);
  const st2 = optimizeSceneMeshes(skinned, {
    procClips: [{
      name: 'Swing', duration: 1,
      tracks: [{ bone: 'armL', axis: 'x', unit: 'deg', times: [0, 1], values: [0, 30] }],
    }],
    roleBoneMap: ROLE_MAP,
  });
  const bonesAfter = mesh.skeleton.bones.map((b) => b.name);
  check('mesh: bỏ xương lá Tail (0 weight, không track)',
    st2.droppedBones.includes('Tail') && !bonesAfter.includes('Tail'),
    `trước [${bonesBefore}] sau [${bonesAfter}] dropped=[${st2.droppedBones}]`);
  check('mesh: GIỮ Root (tổ tiên xương đang dùng) dù 0 weight',
    bonesAfter.includes('Root')
    && st2.skippedBones.some((s) => s.bone === 'Root'),
    `skipped=${JSON.stringify(st2.skippedBones)}`);
  check('mesh: GIỮ ArmL (có track + weight)',
    bonesAfter.includes('ArmL'));
  check('mesh: dọn slot weight 0 (3 slot/đỉnh)',
    st2.zeroWeightSlotsRemoved > 0, `removed=${st2.zeroWeightSlotsRemoved}`);
  check('mesh: skinIndex sau remap vẫn hợp lệ (< số xương)',
    Math.max(...mesh.geometry.attributes.skinIndex.array) < mesh.skeleton.bones.length);
}

// ---------- (g) đường GLB thật ----------
console.log('=== (g) real GLB path ===');
{
  const scene = makeBoxScene();
  const { blob, filename, report } = await exportOptimized({
    scene, procClips: [makeSwingProcClip()], roleBoneMap: ROLE_MAP, format: 'glb',
  });
  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer);
  check('real-glb: blob là GLB (magic glTF)', dv.getUint32(0, true) === 0x46546C67);
  check('real-glb: filename .glb', filename === 'character-optimized.glb');
  check('real-glb: bytesAfter < bytesBefore',
    report.bytesAfter < report.bytesBefore,
    `${report.bytesBefore} -> ${report.bytesAfter} (${report.savedPct}%)`);
  check('real-glb: quantization đã kiểm', report.quantization.checked === true,
    report.quantization.note);
  check('real-glb: normal Int16 normalized trong file thật',
    report.quantization.quantizedNormals === true,
    JSON.stringify(report.quantization.normals));
  check('real-glb: uv Uint16 normalized trong file thật',
    report.quantization.quantizedUVs === true,
    JSON.stringify(report.quantization.uvs));
  check('real-glb: position Float32 trong file thật',
    report.quantization.positionsFloat32 === true,
    JSON.stringify(report.quantization.positions));
  // verifyGLBQuantization trực tiếp trên blob + buffer không phải GLB.
  const direct = verifyGLBQuantization(await blob.arrayBuffer());
  check('real-glb: verifyGLBQuantization trực tiếp PASS',
    direct.checked && direct.quantizedNormals && direct.positionsFloat32);
  check('real-glb: verifyGLBQuantization từ chối buffer lạ',
    verifyGLBQuantization(new Uint8Array([1, 2, 3]).buffer).checked === false);
}

// ---------- (h) đường FBX ----------
console.log('=== (h) FBX path ===');
{
  const stubFBX = makeStubExporter();
  const { blob, filename, report } = await exportOptimized({
    scene: makeBoxScene(), procClips: [makeSwingProcClip()],
    roleBoneMap: ROLE_MAP, format: 'fbx',
    options: { exportFBX: stubFBX },
  });
  const text = await blob.text();
  check('fbx-stub: trả blob tối ưu, filename .fbx',
    text.startsWith('OPT') && filename === 'character-optimized.fbx',
    `${filename} tag=${text.slice(0, 4)}`);
  check('fbx-stub: texture là no-op, ghi rõ lý do',
    report.textureDownscaled === false && /FBX.*no-op/i.test(report.textureNote),
    report.textureNote);
  check('fbx-stub: format trong report là fbx', report.format === 'fbx');

  // (2026-12-01, sau khi writer thật thay stub): đường FBX thật — không còn
  // stub để lan truyền lỗi nữa, kiểm tra writer thật tạo được FBX.
  {
    const { blob, filename, report } = await exportOptimized({
      scene: makeSkinnedScene(), procClips: [makeSwingProcClip()],
      roleBoneMap: ROLE_MAP, format: 'fbx',
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const magic = new TextDecoder().decode(bytes.subarray(0, 20)); // 20 ký tự, byte 20 là \0
    check('fbx-real: writer thật tạo FBX (magic Kaydara), filename .fbx',
      magic === 'Kaydara FBX Binary  ' && filename === 'character-optimized.fbx',
      `${filename} magic=${JSON.stringify(magic)} bytes=${bytes.length}`);
    check('fbx-real: format trong report là fbx, không fallback',
      report.format === 'fbx' && report.fallback === null,
      report.fallback ? report.fallback.reason : 'không fallback');
  }
}

// ---------- (i) Test Rig đo được ----------
console.log('=== (i) Test Rig measurable ===');
{
  const scene = makeSkinnedScene();
  const { report } = await exportOptimized({
    scene,
    procClips: [{
      name: 'Swing', duration: 1,
      tracks: [{ bone: 'armL', axis: 'x', unit: 'deg', times: [0, 1], values: [0, 30] }],
    }],
    roleBoneMap: ROLE_MAP, format: 'glb',
  });
  check('testrig: đo được điểm số (không null) trên scene có skeleton',
    typeof report.testRigBefore === 'number'
    && typeof report.testRigAfter === 'number',
    `before=${report.testRigBefore} after=${report.testRigAfter}`);
  check('testrig: testRigReason null khi đo được', report.testRigReason === null);
  check('testrig: tối ưu không làm rớt > 5 điểm (không fallback vì Test Rig)',
    report.fallback === null
    || !/Test Rig/.test(report.fallback.reason),
    report.fallback ? report.fallback.reason : 'không fallback');
  console.log(`  Test Rig ${report.testRigBefore} -> ${report.testRigAfter}`);
}

// ---------- write outputs ----------
const summary = {
  pass, fail, total: pass + fail, results,
  note: 'Chỉ kiểm được ở trình duyệt (nhóm kiểm chứng làm tiếp): texture downscale thật (canvas), GLB parse bằng GLTFLoader thật, FBX xuất thật khi js/export-fbx.js có mặt, đo Test Rig trên nhân vật thật.',
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
