// test-viewer-exact.js — kiểm chứng Trình xem 3D "exact" (tools/3d-viewer.html).
// - Assert toàn bộ nhãn/control của trang đã lưu tồn tại trong HTML mới.
// - Mọi file local được tham chiếu đều tồn tại; KHÔNG tham chiếu viewer-ref,
//   logo webp, hay chunk JS/CSS của trang gốc (code viết mới hoàn toàn).
// - Unit test các hàm thuần trong js/viewer-exact.js (clamp FOV/exposure,
//   vector camera preset, fit distance, format thời lượng/kích thước...).
// - Đọc 3 file nv2 GLB thật (read-only) để kiểm tra đếm clip = 0.
// Run: node test/test-viewer-exact.js   (writes test/test-viewer-exact.json; run twice)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clampFov, clampExposure, clampLight, cameraPresetDir, cameraPresetPosition,
  fitDistance, orthoFrustum, formatDuration, formatSize, countClips,
  acceptFile, annotationLabel, envPreset, kelvinToHex,
  FOV_MIN, FOV_MAX, FOV_DEFAULT, EXPOSURE_MIN, EXPOSURE_MAX,
  CAM_PRESETS, ANIM_SPEEDS,
} from '../js/viewer-exact.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(DIR, 'test-viewer-exact.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const html = readSrc('tools/3d-viewer.html');
const css = readSrc('css/viewer-exact.css');
const js = readSrc('js/viewer-exact.js');

// ---------- 1. nhãn/control của trang đã lưu phải tồn tại ----------
const LABELS = [
  '3DLab', 'Trình xem 3D', 'Công cụ này làm gì',
  'Xem và kiểm tra mô hình GLB, glTF và FBX ngay trên trình duyệt: cảnh, vật liệu, hoạt ảnh và kích thước.',
  'Xem GLB, glTF và FBX', 'Cây phân cấp của cảnh', 'Vật liệu và texture',
  'Phát hoạt ảnh', 'Kích thước mô hình', 'Điều khiển camera', 'Chú thích',
  'Chưa tải mô hình', 'Nhập mô hình', 'Mô hình của tôi', 'Lưu', 'Tải lên', 'Tài khoản',
  'Phân tích', 'Làm sạch', 'Retopology', 'LOD', 'Texture', 'Hoạt ảnh', 'Cảnh quan',
  'Cảnh', 'Máy ảnh', 'Máy ảnh cài sẵn', 'Trước', 'Sau', 'Trái', 'Phải', 'Trên', 'Dưới', 'Phối cảnh',
  'Chế độ xem', 'Tự xoay', 'Lưới', 'Trục', 'Bóng đổ', 'Phép chiếu', 'Phối cảnh', 'Chiếu trực giao',
  'Góc nhìn (FOV)', 'Vừa khít mô hình', 'Vừa khít vùng chọn', 'Nâng cao',
  'Giao diện', 'Đổ bóng', 'Mượt', 'Phẳng', 'Khung dây', 'Nền', 'Tối', 'Sáng', 'Trong suốt',
  'Ánh sáng', 'Độ phơi sáng', 'Đèn chính', 'Nhập một mô hình để kiểm tra, chỉnh sửa và chia sẻ, hoặc mở một mô hình từ Mô hình của tôi.',
  'Nhập mô hình', 'Mở từ Tài nguyên', 'GLB · glTF · FBX · Tệp cục bộ nằm lại trong trình duyệt của bạn',
  'Cài đặt cảnh', 'Quay quanh', 'Góc nhìn thứ nhất', 'Góc nhìn thứ ba',
  'Chụp ảnh màn hình', 'Toàn màn hình', 'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển',
  'Hoạt ảnh', 'Không có hoạt ảnh', 'Mô hình này không có đoạn hoạt ảnh nào.',
  'Mô hình', 'Chọn một đối tượng để kiểm tra', 'Thuộc tính mô hình',
  'Căn giữa mô hình', 'Đặt xuống mặt đất', 'Kích thước', 'Không có kích thước',
  'Đơn vị', 'mét (m)', 'Tải xuống',
];
for (const label of LABELS) check(`label: ${label}`, html.includes(label));

const IDS = [
  'vx-viewport', 'vx-empty', 'vx-file-input', 'vx-btn-import', 'vx-btn-import2',
  'vx-btn-my-models', 'vx-btn-save', 'vx-btn-upload', 'vx-btn-account',
  'vx-btn-help', 'vx-btn-what', 'vx-what-dialog', 'vx-what-close', 'vx-status',
  'vx-cam-presets', 'vx-opt-autorotate', 'vx-opt-grid', 'vx-opt-axes', 'vx-opt-shadows',
  'vx-projection', 'vx-fov', 'vx-fov-val', 'vx-btn-fit', 'vx-btn-fit-sel',
  'vx-cam-near', 'vx-cam-far', 'vx-cam-zoom', 'vx-fit-margin',
  'vx-shading', 'vx-bg', 'vx-exposure', 'vx-exposure-val',
  'vx-key-light', 'vx-key-light-val', 'vx-fill-light', 'vx-rim-light', 'vx-ambient-light', 'vx-temp',
  'vx-btn-add-note', 'vx-notes-list', 'vx-btn-scene-settings', 'vx-scene-popover',
  'vx-env-presets', 'vx-bg-color', 'vx-env-exposure', 'vx-env-close',
  'vx-nav-mode', 'vx-tb-first', 'vx-tb-third', 'vx-tb-screenshot', 'vx-tb-fullscreen',
  'vx-anim-count', 'vx-anim-empty', 'vx-anim-empty-detail', 'vx-anim-list', 'vx-anim-controls',
  'vx-anim-play', 'vx-anim-time', 'vx-anim-time-val', 'vx-anim-loop', 'vx-anim-speed',
  'vx-model-empty', 'vx-obj-tree', 'vx-obj-info', 'vx-model-stats',
  'vx-btn-center', 'vx-btn-ground', 'vx-size-info', 'vx-unit', 'vx-btn-download', 'vx-toast',
];
for (const id of IDS) check(`id: #${id}`, html.includes(`id="${id}"`));

// trạng thái trống: các control cần model phải disabled trong HTML
check('empty state: camera preset buttons disabled', /data-vx-cam="front"[^>]*disabled/.test(html));
check('empty state: fit buttons disabled', /id="vx-btn-fit"[^>]*disabled/.test(html));
check('empty state: download disabled', /id="vx-btn-download"[^>]*disabled/.test(html));
check('empty state: save disabled', /id="vx-btn-save"[^>]*disabled/.test(html));
check('empty state: anim count 0', html.includes('id="vx-anim-count">0<'));
check('empty state: FOV default 50', /id="vx-fov"[^>]*value="50"/.test(html));
check('empty state: exposure default 1', /id="vx-exposure"[^>]*value="1"/.test(html));
check('empty state: key light default 3', /id="vx-key-light"[^>]*value="3"/.test(html));
check('empty state: grid checked by default', /id="vx-opt-grid"[^>]*checked/.test(html));
check('empty state: shadows checked by default', /id="vx-opt-shadows"[^>]*checked/.test(html));
check('login: "Mô hình của tôi" reports login (not real login)', js.includes("t(lang, 'vxLoginAgain')") && !js.includes('LOGIN_MSG'));
check('i18n: camera preset buttons carry data-i18n keys', ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'].every((d) => new RegExp(`data-vx-cam="${d}"[^>]*data-i18n="vxCam${d === 'iso' ? 'Iso' : d[0].toUpperCase() + d.slice(1)}"`).test(html)));
check('i18n: aria-labels carry data-i18n-aria keys', ['vxAriaTools', 'vxAriaScene', 'vxAriaNavMode', 'vxAriaAnim', 'vxAriaModel'].every((k) => html.includes(`data-i18n-aria="${k}"`)));
check('login: no auth/token code in viewer-exact.js', !/localStorage|sessionStorage|accessToken|refreshToken/i.test(js));

// ---------- 2. tham chiếu local + không copy từ file gốc ----------
// Mọi file local được tham chiếu trong HTML đều tồn tại.
const refs = [...html.matchAll(/(?:src|href)="(\.\.[^"#"]+)"/g)].map((m) => m[1]);
check('html has local refs', refs.length >= 2, `${refs.length} refs`);
for (const r of new Set(refs)) {
  check(`ref exists: ${r}`, fs.existsSync(path.join(ROOT, 'tools', r)));
}
check('no reference to viewer-ref', !html.includes('viewer-ref') && !js.includes('viewer-ref'));
check('no webp logo copied', !html.includes('.webp') && !html.includes('<img'));
check('no saved chunk filenames', !/tải xuống|646f51b99b955bc6|1dd3208c-6470f420643f81b4/.test(html + js));
check('no Tailwind/Next class names copied', !/wrapper-main|bg-\[|text-muted-foreground|nextjs/.test(css + html));
check('css has own vx- prefix only', css.includes('.vx-header') && !css.includes('.wrapper-main'));
// Token màu dark theme đọc từ file tham chiếu, viết lại bằng giá trị của mình.
check('css token: bg #0b1020', css.includes('#0b1020'));
check('css token: workspace #080b0f', css.includes('#080b0f'));
check('css token: surface #151b30', css.includes('#151b30'));
check('css token: primary cyan #29c9e7', css.includes('#29c9e7'));
check('css token: panel width 300px', css.includes('--vx-panel-w: 300px'));
check('css token: header 64px', css.includes('--vx-header-h: 64px'));
check('importmap: three r160 jsdelivr', html.includes('three@0.160.0'));
check('js: no static three import (Node-safe pure helpers)', !/^import \* as THREE/m.test(js) && js.includes("await import('three')"));

// ---------- 3. hàm thuần ----------
// FOV clamp 20–120
check('clampFov(50)=50', clampFov(50) === 50);
check('clampFov(10)=20', clampFov(10) === 20);
check('clampFov(200)=120', clampFov(200) === 120);
check('clampFov(NaN)=50 default', clampFov(NaN) === 50);
check('FOV constants', FOV_MIN === 20 && FOV_MAX === 120 && FOV_DEFAULT === 50);
// Exposure clamp 0.2–3
check('clampExposure(1)=1', clampExposure(1) === 1);
check('clampExposure(0.1)=0.2', clampExposure(0.1) === 0.2);
check('clampExposure(5)=3', clampExposure(5) === 3);
check('exposure constants', EXPOSURE_MIN === 0.2 && EXPOSURE_MAX === 3);
// Light clamp 0–5
check('clampLight(3)=3', clampLight(3) === 3);
check('clampLight(-1)=0', clampLight(-1) === 0);
check('clampLight(9)=5', clampLight(9) === 5);
// Camera presets: 7 hướng
check('presets list = 7', CAM_PRESETS.length === 7);
const expectDir = {
  front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0],
  top: [0, 1, 0], bottom: [0, -1, 0],
};
for (const [name, v] of Object.entries(expectDir)) {
  const d = cameraPresetDir(name);
  check(`preset dir ${name}`, d.x === v[0] && d.y === v[1] && d.z === v[2]);
}
{
  const d = cameraPresetDir('iso');
  const len = Math.hypot(d.x, d.y, d.z);
  check('preset dir iso is unit + equal axes', Math.abs(len - 1) < 1e-9 && d.x === d.y && d.y === d.z);
}
{
  const p = cameraPresetPosition('front', { x: 0, y: 0.5, z: 0 }, 2);
  check('preset position front', p.x === 0 && p.y === 0.5 && p.z === 2, JSON.stringify(p));
  const p2 = cameraPresetPosition('top', { x: 1, y: 2, z: 3 }, 1.5);
  check('preset position top', p2.x === 1 && p2.y === 3.5 && p2.z === 3, JSON.stringify(p2));
}
// Fit distance: size 1m, fov 50°, margin 1.15 → (0.5)/tan(25°) * 1.15 ≈ 1.233
{
  const d = fitDistance(1, 50, 1.15);
  check('fitDistance(1,50,1.15)≈1.233', Math.abs(d - 1.233) < 0.01, `got ${d}`);
  check('fitDistance grows with size', fitDistance(2, 50) > fitDistance(1, 50));
  check('fitDistance shrinks with wider fov', fitDistance(1, 120) < fitDistance(1, 50));
}
// Ortho frustum
{
  const fr = orthoFrustum(2, 2);
  check('orthoFrustum(2, aspect 2)', fr.left === -2 && fr.right === 2 && fr.top === 1 && fr.bottom === -1, JSON.stringify(fr));
}
// Duration / size formatting
check('formatDuration(5.97)=0:06', formatDuration(5.97) === '0:06');
check('formatDuration(0)=0:00', formatDuration(0) === '0:00');
check('formatDuration(65)=1:05', formatDuration(65) === '1:05');
check('formatSize m', formatSize(1.234, 'm').label === '1.234 m');
check('formatSize cm', formatSize(1.234, 'cm').label === '123.4 cm');
check('formatSize mm', formatSize(1.234, 'mm').label === '1234 mm');
// Clip count + file accept + annotation label
check('countClips([])=0', countClips([]) === 0);
check('countClips(3 clips)=3', countClips([{ name: 'a' }, { name: 'b' }, { name: 'c' }]) === 3);
check('countClips(null)=0', countClips(null) === 0);
check('acceptFile .glb', acceptFile('model.glb'));
check('acceptFile .gltf', acceptFile('model.gltf'));
check('acceptFile .fbx', acceptFile('model.FBX'));
check('acceptFile .obj rejected', !acceptFile('model.obj'));
check('acceptFile .png rejected', !acceptFile('tex.png'));
check('annotationLabel(1)', annotationLabel(1) === 'Chú thích 1');
check('annotationLabel(3)', annotationLabel(3) === 'Chú thích 3');
// Env presets + kelvin
check('envPreset studio', envPreset('studio').bg === '#080b0f' && envPreset('studio').exposure === 1.0);
check('envPreset unknown falls back to studio', envPreset('nope').bg === '#080b0f');
check('envPreset white is light', envPreset('white').bg === '#e8e8e8');
check('kelvinToHex(6500) is near-white', /^#[0-9a-f]{6}$/.test(kelvinToHex(6500)));
check('kelvinToHex warm < cool blue channel', (() => {
  const warm = parseInt(kelvinToHex(3000).slice(5, 7), 16);
  const cool = parseInt(kelvinToHex(10000).slice(5, 7), 16);
  return warm < cool;
})());
check('anim speeds list', JSON.stringify(ANIM_SPEEDS) === JSON.stringify([0.25, 0.5, 1, 1.5, 2]));

// ---------- 4. file nv2 thật (read-only): đếm clip ----------
// Minimal GLB reader (same pattern as test-round3.js).
function parseGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not glTF: ' + filePath);
  const length = buf.readUInt32LE(8);
  let off = 12, json = null;
  while (off < length) {
    const chunkLen = buf.readUInt32LE(off);
    const chunkType = buf.toString('ascii', off + 4, off + 8);
    if (chunkType === 'JSON') json = JSON.parse(buf.toString('utf8', off + 8, off + 8 + chunkLen));
    off += 8 + chunkLen;
  }
  return json;
}
const nv2Files = [
  ['nhanvat2_1.glb', 0],
  ['nhanvat2_Rigged.glb', 0],
  ['nhanvat2_NeckFix.glb', 0],
];
for (const [name, expectedClips] of nv2Files) {
  const p = path.join(NV2, name);
  check(`nv2 file exists: ${name}`, fs.existsSync(p));
  if (!fs.existsSync(p)) continue;
  const json = parseGLB(p);
  const clips = json.animations || [];
  check(`nv2 ${name}: ${clips.length} clips (strip shows 0)`, countClips(clips) === expectedClips, `${clips.length} clips`);
  check(`nv2 ${name}: has meshes`, (json.meshes || []).length >= 1);
  check(`nv2 ${name}: triangles sum`, (() => {
    let tris = 0;
    for (const m of json.meshes || []) for (const prim of m.primitives || []) tris += (prim.indices !== undefined ? (json.accessors[prim.indices].count / 3) : 0);
    return tris > 0;
  })());
}

// ---------- summary ----------
const result = {
  pass, fail, failures,
  files: ['tools/3d-viewer.html', 'css/viewer-exact.css', 'js/viewer-exact.js', 'test/test-viewer-exact.js'],
  nv2: nv2Files.map(([n]) => n),
};
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:', failures.join(' | ')); process.exitCode = 1; }
