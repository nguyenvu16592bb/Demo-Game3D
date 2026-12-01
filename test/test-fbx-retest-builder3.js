// test-fbx-retest-builder3.js — Builder 3, vòng "Kiểm thử lại tất cả trang FBX —
// sửa lỗi import FBX và Auto Gen AI" (repo ~/workspace/Demo-Game3D).
//
// Hồi quy 4 lỗi của vòng này (test phải FAIL trước khi sửa, PASS sau khi sửa):
//  A) Lỗi "Unexpected token 'with'" ở bước 6 clip procedural (fbx-auto-gen-ai-app.js).
//     NGUYÊN NHÂN THẬT (builder 1 xác định 2026-12-01, ghi trong chính file sửa):
//     js/packs.js:6 dùng `import packsData from '../data/packs.json' with
//     { type: 'json' }` — import attribute `with` chỉ có từ Chrome 123 /
//     Firefox 139 / Safari 26.2. Trình duyệt cũ hơn (máy PC của user) parse
//     packs.js lỗi ngay: SyntaxError: Unexpected token 'with'. Bước clip import
//     động packs.js nên pipeline DỪNG ở bước 6/7 (71%); bước rig cũng import
//     packs.js gián tiếp qua auto-rig.js nhưng đã catch rồi fallback nên chỉ
//     bước clip chết hẳn. Sửa tận gốc phía trang: sinh clip Idle procedural
//     NGAY TẠI TRANG (buildLocalProceduralIdle, đúng spec KIND_TRACKS.idle),
//     không còn import packs.js ở bất cứ đường nào. Test A5/A10/A11 pin đúng
//     đường sửa này; A1–A3 giữ đặc tả spec gốc để đối chiếu.
//     (Trước vòng này bước 6 từng dừng ở lỗi khác "S.mixer.stopAllActions is not
//     a function" — đã sửa thành stopAllAction, test A6 giữ hồi quy đó.)
//  B) Export GLB khi file KHÔNG có texture / texture hỏng:
//     THREE.GLTFExporter throw "No valid image data found" với map có image null
//     (đo thật bằng three r160 trong Node, xem §B). Cách sửa đã có mẫu trong repo:
//     withSanitizedTextures ở js/fbx-converter-app.js — gỡ tạm map hỏng lúc xuất,
//     gắn lại sau. Test B5 assert đường xuất của fbx-auto-gen-ai-app.js làm vậy.
//  C) Mapping trên mesh-only (nhanvat3_NeckFix.glb) + soidown (rig thú 4 chân):
//     map theo tên cho 0% trên cả hai (xương sinh / bone_0..bone_25 không có tên
//     vai trò); mapping phải > 0% nhờ đường fallback/topology. Test dùng FILE THẬT
//     (chỉ đọc): nhanvat3_NeckFix.glb + tripo_convert_soidown_rigged.glb.
//  D) Callback đã nối (remap / rebind / fixPose / runNeckAutofix): kế hoạch tự sửa
//     không còn mục "[✗ KHÔNG LÀM ĐƯỢC]" khi ctx có đủ callback; engineCtx của
//     trang phải đưa đủ 4 callback (test D7 assert trong source trang).
//     (Cập nhật 2026-12-01 ~02:33 UTC: builder 1/2 đã nối xong — B5, D7, A5b
//     đều PASS; file test này giữ nguyên các assert để làm hồi quy.)
//
// File thật dùng ở đây KHÔNG copy vào repo, chỉ đọc:
//   ~/workspace/nhanvat23/nhanvat3_NeckFix.glb
//   ~/workspace/UniRig/results/soidown_run/tripo_convert_soidown_rigged.glb
// three r160 thật dùng cho §A/§B: ~/workspace/basicrig-human-test/node_modules/three.
// GLTFExporter trong Node cần shim FileReader + document.createElement('canvas')
// (trình duyệt thật đã có sẵn) — xem dưới.
// Writes test/test-fbx-retest-builder3.json. Run: node test/test-fbx-retest-builder3.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

// ---- shim trình duyệt tối thiểu cho GLTFExporter r160 trong Node ----
globalThis.FileReader = class {
  constructor() { this.result = null; this.onload = null; this.onloadend = null; this.onerror = null; }
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((ab) => {
      this.result = ab;
      this.onload && this.onload({ target: this });
      this.onloadend && this.onloadend({ target: this });
    }).catch((e) => { this.error = e; this.onerror && this.onerror({ target: this }); });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((ab) => {
      this.result = 'data:application/octet-stream;base64,' + Buffer.from(ab).toString('base64');
      this.onload && this.onload({ target: this });
      this.onloadend && this.onloadend({ target: this });
    }).catch((e) => { this.error = e; this.onerror && this.onerror({ target: this }); });
  }
};
const fakeCtx2d = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData() {}, fillRect() {} };
globalThis.document = {
  createElement: (tag) => (tag === 'canvas'
    ? { width: 0, height: 0, getContext: () => fakeCtx2d, toDataURL: () => '', toBlob: (cb) => cb(null) }
    : {}),
};

const THREE = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js');
const { GLTFExporter } = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm/exporters/GLTFExporter.js');
import { generateProceduralClip, clipSeamError } from '../js/packs.js';
import {
  TRACK_ROLE, buildLocalProceduralIdle, localProceduralSeamError,
  isBrokenTextureImage, brokenTextureSlots, EXPORT_TEXTURE_SLOTS,
  detectBodyFormFromGeometry, computeMappingForBones, mapQuadrupedByTopology,
  parseFBXHeader,
} from '../js/fbx-auto-gen-ai-app.js';
import { autoMapWithFallbacks, autoMapByTopology, autoMapQuadruped } from '../js/mapping.js';
import { detectForm, diagnoseToPlan, renderPlan, autoFix } from '../js/autogen-ai-fix.js';
import { generateRig } from '../js/rig.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'test-fbx-retest-builder3.json');
const NV3_GLB = path.resolve(process.env.HOME, 'workspace/nhanvat23/nhanvat3_NeckFix.glb');
const SOIDOWN_GLB = path.resolve(process.env.HOME, 'workspace/UniRig/results/soidown_run/tripo_convert_soidown_rigged.glb');
const APP_SRC = fs.readFileSync(path.join(REPO, 'js/fbx-auto-gen-ai-app.js'), 'utf8');

let pass = 0, fail = 0;
const measured = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function sliceFn(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) return '';
  const b = src.indexOf(endMarker, a + startMarker.length);
  return b < 0 ? src.slice(a) : src.slice(a, b);
}

// ---------- đọc GLB thật: JSON chunk + vị trí thế giới của xương ----------
function readGlbJson(p) {
  const buf = fs.readFileSync(p);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error(p + ': không phải GLB');
  const jl = buf.readUInt32LE(12);
  return JSON.parse(buf.toString('utf8', 20, 20 + jl));
}
function glbBoneWorld(p) {
  const j = readGlbJson(p);
  const nodes = j.nodes;
  const world = new Array(nodes.length);
  const matOf = (n) => {
    const t = n.translation || [0, 0, 0];
    const r = n.rotation || [0, 0, 0, 1];
    const [x, y, z, w] = r;
    return {
      m: [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]],
      t,
    };
  };
  const mul = (A, B) => {
    const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) m[i][c] += A.m[i][k] * B.m[k][c];
    const t = [0, 0, 0];
    for (let i = 0; i < 3; i++) t[i] = A.t[i] + A.m[i][0] * B.t[0] + A.m[i][1] * B.t[1] + A.m[i][2] * B.t[2];
    return { m, t };
  };
  const walk = (idx, parentMat, parentName) => {
    const n = nodes[idx];
    const w = parentMat ? mul(parentMat, matOf(n)) : matOf(n);
    world[idx] = { name: n.name, parent: parentName || null, position: w.t.map((v) => +v.toFixed(4)) };
    for (const c of (n.children || [])) walk(c, w, n.name);
  };
  for (const s of j.scenes[0].nodes) walk(s, null, null);
  return { json: j, bones: j.skins[0].joints.map((i) => world[i]) };
}

console.log('=== A) Bước 6 clip procedural — hồi quy "Unexpected token \'with\'" ===');
{
  // A1: generateProceduralClip (đích của import động ở bước clip) phải sinh được.
  const proc = generateProceduralClip({ id: 'fbx-autogen-idle', name: 'Idle (procedural)', duration: 2, kind: 'idle' });
  check('A1 procedural idle: 4 track (spine/armL/armR/hips), 48 frame, duration 2',
    proc.tracks.length === 4 && proc.frames === 48 && proc.duration === 2,
    proc.tracks.map((t) => t.bone).join(','));
  check('A2 clip seam = 0 (đầu/cuối khớp, không giật khi lặp)',
    clipSeamError(proc) === 0, String(clipSeamError(proc)));
  // A3: TRACK_ROLE phủ hết xương của track procedural — buildProceduralClip
  // không bao giờ rơi vào 0 track (0 track = clip rỗng = bước clip chết).
  const uncovered = proc.tracks.map((t) => t.bone).filter((b) => !TRACK_ROLE[b]);
  check('A3 TRACK_ROLE phủ hết xương track procedural', uncovered.length === 0, uncovered.join(',') || 'đủ');
  // A4: đường code bước clip KHÔNG eval chuỗi — lỗi 'with' là SyntaxError khi
  // parse module, không phải eval.
  check('A4 fbx-auto-gen-ai-app.js: không có eval / new Function', !/eval\s*\(|new\s+Function\s*\(/.test(APP_SRC));
  // A5: TRIGGER — js/packs.js:6 dùng import attribute `with` (chỉ Chrome 123+).
  // Trang phải KHÔNG còn import packs.js ở bất cứ đường nào (kể cả buildProceduralClip).
  const packsSrc = fs.readFileSync(path.join(REPO, 'js/packs.js'), 'utf8');
  check('A5a trigger: packs.js:6 dùng `with { type: \'json\' }` (nguyên nhân lỗi)',
    /with\s*\{\s*type:\s*'json'\s*\}/.test(packsSrc));
  const clipFn = sliceFn(APP_SRC, 'function buildProceduralClip()', 'async function exportGLB()');
  const clipNoPacks = clipFn.length > 0 && !clipFn.includes("import('./packs.js')") && !clipFn.includes('import("./packs.js")');
  check('A5b buildProceduralClip KHÔNG còn import động ./packs.js (đã chuyển sang local)',
    clipNoPacks && APP_SRC.includes('function buildLocalProceduralIdle()'),
    clipFn.length === 0 ? 'không tìm thấy buildProceduralClip'
      : (clipNoPacks ? 'dùng buildLocalProceduralIdle()' : 'VẪN import packs.js — builder 1 chưa nối xong'));
  // A9/A10: clip local phải ĐÚNG spec KIND_TRACKS.idle của packs.js.
  const local = buildLocalProceduralIdle();
  check('A9 clip local: 4 track (spine/armL/armR/hips), 48 frame, duration 2, seam 0',
    local.tracks.length === 4 && local.frames === 48 && local.duration === 2
    && localProceduralSeamError(local) === 0,
    local.tracks.map((t) => t.bone).join(','));
  let equiv = local.tracks.length === proc.tracks.length;
  let equivDetail = '';
  if (equiv) {
    for (let i = 0; i < proc.tracks.length; i++) {
      const a = proc.tracks[i], b = local.tracks[i];
      const sameMeta = a.bone === b.bone && a.axis === b.axis && (a.unit || 'deg') === (b.unit || 'deg')
        && a.times.length === b.times.length && a.values.length === b.values.length;
      const maxDiff = sameMeta ? Math.max(...a.values.map((v, k) => Math.abs(v - b.values[k])), ...a.times.map((v, k) => Math.abs(v - b.times[k]))) : Infinity;
      if (!sameMeta || maxDiff > 1e-9) { equiv = false; equivDetail = `track ${a.bone}: maxDiff=${maxDiff}`; break; }
    }
  }
  check('A10 clip local ≡ generateProceduralClip idle của packs.js (track-by-track, sai số < 1e-9)',
    equiv, equivDetail || 'khớp hoàn toàn');
  // A7/A8 dùng clip LOCAL (đường đã sửa) thay cho packs.js.
  const procLocal = local;
  const rig = generateRig('standard64', 1.8);
  const mapping = autoMapWithFallbacks(rig.joints.map((j) => j.name));
  const byName = new Map(rig.joints.map((j) => [j.name, j]));
  const root = new THREE.Group();
  const bones = new Map();
  for (const j of rig.joints) {
    const b = new THREE.Bone();
    b.name = j.name;
    const p = j.position;
    const pp = j.parent && byName.get(j.parent) ? byName.get(j.parent).position : [0, 0, 0];
    b.position.set(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]);
    bones.set(j.name, b);
    if (j.parent && bones.get(j.parent)) bones.get(j.parent).add(b);
    else root.add(b);
  }
  root.updateMatrixWorld(true);
  let clipErr = null, travelM = 0, trackCount = 0;
  try {
    const tracks = [];
    for (const t of procLocal.tracks) {
      const role = TRACK_ROLE[t.bone];
      const boneName = role ? (mapping.map?.[role] || null) : null;
      if (!boneName) continue;
      const bone = bones.get(boneName);
      if (!bone) continue;
      if (t.unit === 'm') {
        const base = bone.position.clone();
        const values = [];
        for (const v of t.values) values.push(base.x, base.y + v, base.z);
        tracks.push(new THREE.VectorKeyframeTrack(`${boneName}.position`, t.times, values));
      } else {
        const axis = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[t.axis] || new THREE.Vector3(0, 0, 1);
        const rest = bone.quaternion.clone();
        const values = [];
        for (const v of t.values) {
          const dq = new THREE.Quaternion().setFromAxisAngle(axis, (v * Math.PI) / 180);
          const q = rest.clone().multiply(dq);
          values.push(q.x, q.y, q.z, q.w);
        }
        tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, t.times, values));
      }
    }
    trackCount = tracks.length;
    // Tên track phải parse được bằng PropertyBinding thật (không token lạ).
    for (const tr of tracks) THREE.PropertyBinding.parseTrackName(tr.name);
    const clip = new THREE.AnimationClip('Idle (procedural)', procLocal.duration, tracks);
    const mixer = new THREE.AnimationMixer(root);
    const probe = bones.get(mapping.map.handR) || bones.get(mapping.map.handL);
    const start = new THREE.Vector3();
    probe.getWorldPosition(start);
    const action = mixer.clipAction(clip);
    action.play();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < 20; i++) {
      mixer.update(0.1);
      root.updateMatrixWorld(true);
      probe.getWorldPosition(tmp);
      travelM = Math.max(travelM, tmp.distanceTo(start));
    }
    action.stop();
  } catch (e) { clipErr = e; }
  measured.clipTracks = trackCount;
  measured.clipTravelMm = +(travelM * 1000).toFixed(1);
  check('A7 build track procedural đúng 4 track, tên parse được (không token lạ)',
    clipErr === null && trackCount === 4, clipErr ? clipErr.message : `${trackCount} tracks`);
  check('A8 phát thử clip procedural: xương tay dịch > 5 mm (chuyển động thật)',
    clipErr === null && travelM > 0.005, clipErr ? clipErr.message : `${(travelM * 1000).toFixed(1)} mm`);
  // A12/A13: mô phỏng trình duyệt cũ bằng Node --no-harmony-import-attributes
  // (tắt import attributes): module trang phải load được, packs.js phải throw
  // đúng chuỗi lỗi user thấy. Đây là hồi quy trực tiếp nhất cho lỗi 1.
  try {
    const out = execSync(`${process.execPath} --no-harmony-import-attributes --input-type=module -e "await import('./js/fbx-auto-gen-ai-app.js'); console.log('APP-OK')"`, { cwd: REPO, encoding: 'utf8' });
    check('A12 trang load được khi tắt import attributes (trình duyệt cũ)', out.includes('APP-OK'), out.trim().slice(0, 100));
  } catch (e) {
    check('A12 trang load được khi tắt import attributes (trình duyệt cũ)', false, String(e.stdout || e.message).slice(0, 200));
  }
  try {
    execSync(`${process.execPath} --no-harmony-import-attributes --input-type=module -e "await import('./js/packs.js')"`, { cwd: REPO, encoding: 'utf8' });
    check('A13 packs.js throw đúng "Unexpected token \'with\'" khi tắt import attributes', false, 'không throw — ngoài dự kiến');
  } catch (e) {
    const msg = String((e.stdout || '') + (e.stderr || ''));
    check('A13 packs.js throw đúng "Unexpected token \'with\'" khi tắt import attributes',
      msg.includes("Unexpected token 'with'"), msg.split('\n').slice(0, 3).join(' | ').slice(0, 200));
  }
}

console.log('\n=== B) Export GLB khi không có texture / texture hỏng ===');
{
  const exporter = new GLTFExporter();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mkScene = (mat) => { const s = new THREE.Scene(); s.add(new THREE.Mesh(geo, mat)); return s; };
  // B1: material không texture — xuất được (đây là trường hợp file mesh-only).
  let b1 = null, b1Err = null;
  try { b1 = await exporter.parseAsync(mkScene(new THREE.MeshStandardMaterial({ color: 0xff0000 })), { binary: true }); }
  catch (e) { b1Err = e; }
  measured.glbNoTextureBytes = b1 ? b1.byteLength : null;
  check('B1 material không texture: export GLB binary OK', b1Err === null && b1 && b1.byteLength > 0,
    b1Err ? b1Err.message : `${b1?.byteLength} B`);
  // B2: trigger gốc — map có image null (FBXLoader placeholder khi texture
  // ngoài thiếu / .tga không có loader): GLTFExporter throw đúng câu báo lỗi.
  let b2Err = null;
  try { await exporter.parseAsync(mkScene(new THREE.MeshStandardMaterial({ map: new THREE.Texture() })), { binary: true }); }
  catch (e) { b2Err = e; }
  check('B2 trigger: map image=null -> GLTFExporter throw "No valid image data found"',
    b2Err !== null && /No valid image data found/.test(b2Err.message), b2Err?.message || 'không throw');
  // B3: sau khi gỡ map hỏng (cách sửa: strip tạm rồi gắn lại) — xuất được,
  // kích thước tương đương bản không texture (mesh không mất).
  let b3 = null, b3Err = null;
  try {
    const m = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    const stripped = m.map; m.map = null; // <-- hành vi của withSanitizedTextures
    b3 = await exporter.parseAsync(mkScene(m), { binary: true });
    m.map = stripped; // gắn lại sau khi xuất (scene gốc không đổi vĩnh viễn)
    check('B3b strip xong gắn lại được (scene gốc giữ nguyên)', m.map === stripped);
  } catch (e) { b3Err = e; }
  measured.glbStrippedBytes = b3 ? b3.byteLength : null;
  check('B3 strip map hỏng rồi xuất: GLB binary OK', b3Err === null && b3 && b3.byteLength > 0,
    b3Err ? b3Err.message : `${b3?.byteLength} B`);
  // B4: quy tắc "ảnh dùng được" (mirror textureImageUsable của converter):
  // null/undefined/0x0 -> hỏng; ảnh thật có kích thước -> dùng được.
  const usable = (img) => {
    if (!img || typeof img !== 'object') return false;
    if (typeof img.naturalWidth === 'number') return img.complete && img.naturalWidth > 0;
    if (typeof img.width === 'number') return img.width > 0 && img.height > 0;
    return false;
  };
  check('B4 quy tắc ảnh: null/0x0 hỏng, ảnh 2x2 dùng được',
    usable(null) === false && usable({ width: 0, height: 0 }) === false
    && usable({ width: 2, height: 2 }) === true && usable({ naturalWidth: 4, complete: true }) === true
    && usable({ naturalWidth: 4, complete: false }) === false);
  // B5: đường xuất của fbx-auto-gen-ai-app.js phải sanitize texture trước
  // parseAsync — bằng helper mới isBrokenTextureImage/brokenTextureSlots của
  // builder 1 (hoặc mẫu withSanitizedTextures của converter). FAIL tới khi
  // builder 1 nối helper vào exportGLB.
  const exportFn = sliceFn(APP_SRC, 'async function exportGLB()', 'async function runPipeline()');
  const hasSanitize = /withSanitizedTextures|sanitizeTextures|textureImageUsable|stripBrokenTextures|stripTextures|isBrokenTextureImage|brokenTextureSlots/.test(exportFn);
  check('B5 exportGLB của auto-gen-ai sanitize texture hỏng trước parseAsync',
    exportFn.length > 0 && hasSanitize && exportFn.includes('parseAsync'),
    exportFn.length === 0 ? 'không tìm thấy exportGLB' : (hasSanitize ? 'có sanitize' : 'CHƯA có sanitize — builder 1 chưa nối helper vào exportGLB'));
  // B6: helper pure mới của builder 1 (đã có trong file — test trực tiếp).
  check('B6a isBrokenTextureImage: null/undefined/0x0/chưa tải = hỏng; ảnh thật = dùng được',
    isBrokenTextureImage(null).broken === true
    && isBrokenTextureImage(undefined).broken === true
    && isBrokenTextureImage({ width: 0, height: 0 }).broken === true
    && isBrokenTextureImage({ width: 2, height: 2 }).broken === false
    && isBrokenTextureImage({ width: 4, height: 4, complete: false }).broken === true
    && isBrokenTextureImage({ width: 4, height: 4, naturalWidth: 0 }).broken === true
    && isBrokenTextureImage({ width: 4, height: 4, complete: true, naturalWidth: 4 }).broken === false);
  check('B6b brokenTextureSlots: liệt kê đúng khe hỏng, bỏ qua khe trống/khe tốt',
    JSON.stringify(brokenTextureSlots({ map: { image: null }, normalMap: { image: { width: 2, height: 2 } }, roughnessMap: { image: { width: 0, height: 0 } } }).map((s) => s.slot)) === '["map","roughnessMap"]'
    && brokenTextureSlots(null).length === 0 && brokenTextureSlots({}).length === 0);
  check('B6c EXPORT_TEXTURE_SLOTS phủ đủ 8 khe (map..specularMap)',
    Array.isArray(EXPORT_TEXTURE_SLOTS) && EXPORT_TEXTURE_SLOTS.length === 8
    && EXPORT_TEXTURE_SLOTS.includes('map') && EXPORT_TEXTURE_SLOTS.includes('aoMap'));
}

console.log('\n=== C) Mapping mesh-only (nv3) + soidown (thú 4 chân) ===');
{
  // C1: file nv3 thật là mesh-only (0 skin, 0 anim) -> đường fallback rig chạy.
  const nv3 = readGlbJson(NV3_GLB);
  measured.nv3 = { nodes: nv3.nodes.length, meshes: nv3.meshes.length, skins: (nv3.skins || []).length, anims: (nv3.animations || []).length, images: (nv3.images || []).length };
  check('C1 nhanvat3_NeckFix.glb thật: mesh-only (0 skin, 0 anim, 1 mesh)',
    (nv3.skins || []).length === 0 && (nv3.animations || []).length === 0 && nv3.meshes.length === 1,
    JSON.stringify(measured.nv3));
  // C2: rig fallback (generateRig standard64) + map theo tên -> 23/23.
  const rig = generateRig('standard64', 1.8);
  const mRig = autoMapWithFallbacks(rig.joints.map((j) => j.name));
  measured.nv3Mapping = mRig.summary;
  check('C2 mapping sau rig fallback (nv3): 23/23 (100%)', mRig.mapped === 23 && mRig.coverage === 1, mRig.summary);
  // C3: soidown thật — map theo tên = 0% (xương bone_0..bone_25, không tên vai trò).
  const soi = glbBoneWorld(SOIDOWN_GLB);
  measured.soidown = { joints: soi.bones.length, meshBbox: readGlbJson(SOIDOWN_GLB).accessors[readGlbJson(SOIDOWN_GLB).meshes[0].primitives[0].attributes.POSITION] };
  const soiNames = soi.bones.map((b) => b.name);
  const nameMap = autoMapWithFallbacks(soiNames);
  const quadNameMap = autoMapQuadruped(soiNames);
  check('C3 soidown map theo tên = 0% (xác nhận vấn đề: bone_0..bone_25)',
    nameMap.mapped === 0 && quadNameMap.mapped === 0,
    `human ${nameMap.summary} / quad ${quadNameMap.summary}`);
  // C4: map theo topology trên vị trí thế giới thật -> phải > 0% (đo: 17/23).
  const topo = autoMapByTopology(soi.bones);
  measured.soidownTopology = topo.summary;
  check('C4 soidown map theo topology (vị trí thật): > 0% và >= 50%',
    topo.mapped > 0 && topo.coverage >= 0.5, topo.summary);
  check('C5 soidown topology tìm được 2 chân sau đối xứng (thighL/R khác xương)',
    !!topo.map.thighL && !!topo.map.thighR && topo.map.thighL !== topo.map.thighR,
    `thighL=${topo.map.thighL} thighR=${topo.map.thighR}`);
  // C6: form detection — theo tên thì 'unknown' (đúng: tên bone_0.. không nói
  // dạng gì); dạng thú phải nhận ra từ HÌNH HỌC (thân ngang + 4 chân), không
  // được đoán bừa thành người. Ghi nhận giới hạn: detectForm(names) hiện
  // vẫn 'unknown' — builder 1 phải nối detect theo vị trí thì C6b mới PASS.
  check('C6a detectForm(soidown, theo tên) = unknown (không đoán bừa)',
    detectForm({ boneNames: soiNames }) === 'unknown');
  const spineZ = Math.max(...soi.bones.map((b) => b.position[2])) - Math.min(...soi.bones.map((b) => b.position[2]));
  const spineY = Math.max(...soi.bones.map((b) => b.position[1])) - Math.min(...soi.bones.map((b) => b.position[1]));
  const legsDown = soi.bones.filter((b) => b.parent === 'bone_0' || b.parent === 'bone_2').length;
  measured.soidownBody = { lengthZ: +spineZ.toFixed(3), heightY: +spineY.toFixed(3), legRoots: legsDown };
  check('C6b hình học soidown: thân ngang (dài Z > cao Y) + nhiều nhánh treo từ thân',
    spineZ > spineY && legsDown >= 4, `dài Z ${spineZ.toFixed(2)} m, cao Y ${spineY.toFixed(2)} m, ${legsDown} nhánh con từ bone_0/bone_2 (4 chân + 2 đốt thân + đuôi)`);
  // C7: detectForm không phân loại sai rig sinh standard64 thành thú.
  check('C7 detectForm(rig standard64) không phải quadruped',
    detectForm({ boneNames: rig.joints.map((j) => j.name) }) !== 'quadruped',
    detectForm({ boneNames: rig.joints.map((j) => j.name) }));
  // C8–C10: đường sửa mới của builder 1 — form thú đo từ hình học + map thú
  // theo cây xương (topology-quad), trên xương/vị trí THẬT trích từ GLB soidown.
  const soiBbox = { min: [-0.2602234184741974, 0, -0.5], max: [0.2602234184741974, 0.8125, 0.5] };
  check('C8 detectBodyFormFromGeometry(bbox soidown thật) = quadruped',
    detectBodyFormFromGeometry(soiBbox, null) === 'quadruped');
  const qmap = mapQuadrupedByTopology(soi.bones, soiBbox);
  measured.soidownQuad = qmap.summary;
  check('C9 mapQuadrupedByTopology(soidown thật): 23/25 (92%) >= 80%',
    qmap.mapped === 23 && qmap.total === 25, qmap.summary);
  check('C10 map thú đúng giải phẫu (đầu=bone_5, không phải tai bone_7; đuôi bone_15-17)',
    qmap.map.head === 'bone_5' && qmap.map.neck === 'bone_4' && qmap.map.tail01 === 'bone_15'
    && qmap.map.tail03 === 'bone_17' && qmap.map.pelvis === 'bone_0',
    `head=${qmap.map.head} neck=${qmap.map.neck} tail=${qmap.map.tail01}/${qmap.map.tail03}`);
  const cq = computeMappingForBones(soi.bones, 'quadruped', soiBbox);
  check('C11 computeMappingForBones(quadruped): chọn topology-quad 23/25 thay vì tên 0/25',
    cq && cq.mapped === 23 && /topology-quad/.test(cq.method || ''), cq?.summary);
  check('C12 mesh-only -> mapping null (chưa đo được), không phải 0% FAIL',
    computeMappingForBones([], 'unknown') === null && computeMappingForBones(null, 'quadruped') === null);
  // C13: file lỗi thật của user ở bước 7 (lỗi 2): FBX soidown Anims, header 7400.
  const SOIDOWN_FBX = path.resolve(process.env.HOME, 'workspace/UniRig/results/soidown_run/tripo_convert_soidown_Anims.fbx');
  const soiFbx = fs.readFileSync(SOIDOWN_FBX);
  check('C13 tripo_convert_soidown_Anims.fbx thật: header binary FBX 7400',
    parseFBXHeader(soiFbx).version === 7400, `size=${soiFbx.length} B`);
}

console.log('\n=== D) Callback đã nối (remap / rebind / fixPose / runNeckAutofix) ===');
{
  // Diagnosis mẫu: mapping 0% + neck FAIL + 1 pose fail (đúng như plan của
  // file mesh-only trong probe cũ).
  const diagnosis = {
    deformed: false, joints: [], meshMm: null,
    gates: {
      testRig: { score: 30, pass: false },
      mapping: { coverage: 0, pass: false },
      neck: { pass: false, unmeasured: false },
      poses: { passed: 0, total: 14, failed: [{ id: 'head-yaw', label: 'Head yaw 90°', reason: 'no skin weights' }] },
    },
  };
  const calls = [];
  const fullCtx = {
    boneNames: ['Hips'],
    remap: () => { calls.push('remap'); return { ok: true }; },
    runNeckAutofix: () => { calls.push('runNeckAutofix'); return { ok: true }; },
    rebind: () => { calls.push('rebind'); return { ok: true }; },
    fixPose: () => { calls.push('fixPose'); return { ok: true }; },
    resetPose: () => {}, setJointPose: () => {}, stopClip: () => {},
  };
  const missingCtx = { boneNames: ['Hips'], resetPose: () => {}, setJointPose: () => {} };
  // D1: ctx đủ callback -> không bước nào "KHÔNG LÀM ĐƯỢC".
  const planFull = diagnoseToPlan(diagnosis, 'unknown', fullCtx);
  const linesFull = renderPlan(null, planFull);
  check('D1 ctx đủ callback: mọi bước sửa available=true',
    planFull.steps.filter((s) => s.action !== 'recheck' && s.action !== 'none').every((s) => s.available !== false),
    planFull.steps.map((s) => `${s.id}:${s.available}`).join(' '));
  check('D2 renderPlan (ctx đủ): không còn "[✗ KHÔNG LÀM ĐƯỢC]"',
    !linesFull.some((l) => l.includes('KHÔNG LÀM ĐƯỢC')), linesFull.join(' | ').slice(0, 200));
  // D3: ctx thiếu callback -> các bước đúng là available=false (đặc tả engine).
  const planMissing = diagnoseToPlan(diagnosis, 'unknown', missingCtx);
  const missingIds = planMissing.steps.filter((s) => s.available === false).map((s) => s.id);
  check('D3 ctx thiếu callback: remap + neck-autofix + fix-pose bị đánh unavailable',
    missingIds.includes('remap') && missingIds.includes('neck-autofix') && missingIds.some((id) => id.startsWith('fix-pose-')),
    missingIds.join(','));
  const linesMissing = renderPlan(null, planMissing);
  check('D4 renderPlan (ctx thiếu): CÓ "[✗ KHÔNG LÀM ĐƯỢC]" (trung thực, không giấu)',
    linesMissing.some((l) => l.includes('KHÔNG LÀM ĐƯỢC')));
  // D5: autoFix với ctx đủ callback THỰC THI các bước (không chỉ hiển thị).
  const pose = { Hips: [0, 0, 0, 1], Spine: [0, 0, 0, 1] };
  const autoCtx = {
    ...fullCtx,
    getPose: () => ({ ...pose }),
    getRestPose: () => ({ ...pose }),
    getMeshDeviationMm: null,
    runTestRig: () => ({ score: 30, pass: false, poseChecks: { results: [], passed: 0, total: 14 } }),
    runMapping: () => ({ coverage: 0, mapped: 0, total: 23 }),
    runNeckCheck: () => ({ usable: false, neck: { counts: 0 }, head: { counts: 0 } }),
  };
  const res = await autoFix(autoCtx, { maxRounds: 1 });
  measured.autoFixSteps = res.steps.map((s) => `${s.id}:${s.ok ? 'ok' : 'fail'}`);
  check('D5 autoFix(ctx đủ): đã chạy remap + runNeckAutofix + fixPose (không skip vì thiếu callback)',
    calls.includes('remap') && calls.includes('runNeckAutofix') && calls.includes('fixPose'),
    `calls=${calls.join(',')} steps=${measured.autoFixSteps.join(' ')}`);
  check('D6 autoFix(ctx đủ): không còn unfixable vì "thiếu callback"',
    !res.unfixable.some((u) => /thiếu callback/.test(u.reason || '')),
    JSON.stringify(res.unfixable).slice(0, 300));
  // D7: trang auto-gen-ai phải ĐƯA đủ 4 callback vào engineCtx — FAIL tới khi
  // builder 2 nối xong (hiện engineCtx chỉ có getPose/resetPose/setJointPose/
  // stopClip/runMapping/runNeckCheck/runTestRig).
  const ctxBlock = sliceFn(APP_SRC, 'function engineCtx()', 'function analyzeLoaded()');
  const wired = ['remap', 'runNeckAutofix', 'rebind', 'fixPose'].map((k) => [k, ctxBlock.includes(k)]);
  check('D7 engineCtx của trang đưa đủ remap/runNeckAutofix/rebind/fixPose',
    ctxBlock.length > 0 && wired.every(([, ok]) => ok),
    ctxBlock.length === 0 ? 'không tìm thấy engineCtx' : wired.map(([k, ok]) => `${k}:${ok ? 'có' : 'THIẾU'}`).join(' '));
}

console.log('\n=== E) node --check các JS liên quan ===');
{
  const files = ['js/fbx-auto-gen-ai-app.js', 'js/fbx-auto-gen-ai-animation-app.js', 'js/packs.js',
    'js/mapping.js', 'js/autogen-ai-fix.js', 'js/rig.js', 'js/rig-quadruped.js', 'js/autogen-progress.js'];
  for (const f of files) {
    let ok = false, err = '';
    try { execSync(`node --check ${path.join(REPO, f)}`, { stdio: 'pipe' }); ok = true; }
    catch (e) { err = String(e.stderr || e.message).slice(0, 160); }
    check(`E node --check ${f}`, ok, err);
  }
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Builder 3 regression tests for FBX-RETEST round. Real files read-only; real three r160 for A/B. B5 + D7 + A5b pin builder 1/2 fixes (landed 2026-12-01 ~02:33 UTC); they FAIL on pre-fix code — see docs/FBX-RETEST.md.',
  measured,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
