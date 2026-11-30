// test-fbx-animation-player.js — test js/fbx-animation-player-app.js +
// tools/fbx-animation-player.html.
// 1) Pure helpers (thời gian/khung, tên clip, playlist, toán quaternion).
// 2) REAL FBX files in ~/workspace/nhanvat23, ~/workspace/user/files and
//    ~/workspace/.test-fbx (READ-ONLY, never copied into the repo):
//    scanFBXStacks() must find the exact AnimationStack names + curve
//    counts, and the inline KeyTime reader must measure the exact longest
//    clip time. Durations below were measured from the files, not guessed.
// 3) Static checks on the page: import map y hệt mẫu gltf-viewer.html
//    (three@0.160.0 jsdelivr), đủ id điều khiển, và code chống dồn tư thế
//    (resetPose trước khi tạo action mới, không dùng viewer.play()).
// Writes test/test-fbx-animation-player.json. Run: node test/test-fbx-animation-player.js
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  DISPLAY_FPS, SPEEDS, formatBytes, formatTime, timeToFrame, frameToTime,
  frameCount, displayClipName, nextPlaylistIndex, quatAngleDeg,
  quatToEulerDeg, classifyBoneMotion, rankMovingBones, scanFBXStacks,
} from '../js/fbx-animation-player-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-animation-player.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const USERFILES = path.resolve(process.env.HOME, 'workspace/user/files');
const TESTFBX = path.resolve(process.env.HOME, 'workspace/.test-fbx');
const TICKS = 46186158000;

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 0.01) { return Math.abs(a - b) <= eps; }

// ---------- pure helpers ----------
console.log('=== pure helpers ===');
check('formatTime(0) -> 0:00.0', formatTime(0) === '0:00.0', formatTime(0));
check('formatTime(2.375) -> 0:02.4', formatTime(2.375) === '0:02.4', formatTime(2.375));
check('formatTime(65.25) -> 1:05.3', formatTime(65.25) === '1:05.3', formatTime(65.25));
check('formatTime(29.967) -> 0:30.0', formatTime(29.967) === '0:30.0', formatTime(29.967));
check('formatTime(NaN/-1) -> —', formatTime(NaN) === '—' && formatTime(-1) === '—');
check('formatBytes(3134124) -> 2.99 MB', formatBytes(3134124) === '2.99 MB', formatBytes(3134124));
check('DISPLAY_FPS = 30', DISPLAY_FPS === 30);
check('SPEEDS = 0.25/0.5/1/2', SPEEDS.join(',') === '0.25,0.5,1,2');
check('timeToFrame(1s) = 30, frameToTime(30) = 1 (round-trip)',
  timeToFrame(1) === 30 && frameToTime(30) === 1);
check('timeToFrame(2.375s) = 71', timeToFrame(2.375) === 71, String(timeToFrame(2.375)));
check('frameCount(8.767s) = 263', frameCount(8.767) === 263, String(frameCount(8.767)));
check('frameCount(0.033s) = 1 (take 1 khung của Mixamo)', frameCount(0.033) === 1);
check('frameCount(0) = 0, timeToFrame(-1) = 0', frameCount(0) === 0 && timeToFrame(-1) === 0);
check('displayClipName Armature|Attack -> Attack',
  displayClipName('Armature|Attack\0AnimStack') === 'Attack');
check('displayClipName Armature|Run (không hậu tố) -> Run',
  displayClipName('Armature|Run') === 'Run');
check('displayClipName mixamo.com -> mixamo.com',
  displayClipName('mixamo.com\0AnimStack') === 'mixamo.com');
check('displayClipName rỗng/không chuỗi -> Clip không tên',
  displayClipName('') === 'Clip không tên' && displayClipName(null) === 'Clip không tên');
check('displayClipName take retarget dài giữ nguyên',
  displayClipName('c6aeb525-ab1d-4891-aa19-4a2be44d92cd_1_0_899 Retarget\0AnimStack')
    === 'c6aeb525-ab1d-4891-aa19-4a2be44d92cd_1_0_899 Retarget');
check('nextPlaylistIndex: 0/3 -> 1, 1/3 -> 2',
  nextPlaylistIndex(0, 3) === 1 && nextPlaylistIndex(1, 3) === 2);
check('nextPlaylistIndex: cuối + loop -> 0', nextPlaylistIndex(2, 3, true) === 0);
check('nextPlaylistIndex: cuối + không loop -> -1 (dừng ở khung cuối)',
  nextPlaylistIndex(2, 3, false) === -1);
check('nextPlaylistIndex: 0 clip -> -1', nextPlaylistIndex(0, 0) === -1);
{
  const id = { x: 0, y: 0, z: 0, w: 1 };
  const qx90 = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };
  const qy90 = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  const qx180 = { x: 1, y: 0, z: 0, w: 0 };
  check('quatAngleDeg: identity = 0°', approx(quatAngleDeg(id, id), 0, 1e-9));
  check('quatAngleDeg: identity vs 90° X = 90°', approx(quatAngleDeg(id, qx90), 90, 1e-6));
  check('quatAngleDeg: identity vs 180° X = 180°', approx(quatAngleDeg(id, qx180), 180, 1e-6));
  check('quatAngleDeg: q vs -q = 0° (double cover)', approx(quatAngleDeg(qx90, { x: -qx90.x, y: 0, z: 0, w: -qx90.w }), 0, 1e-6));
  const e0 = quatToEulerDeg(id);
  check('quatToEulerDeg: identity -> 0,0,0',
    approx(e0.x, 0, 1e-9) && approx(e0.y, 0, 1e-9) && approx(e0.z, 0, 1e-9));
  const ex = quatToEulerDeg(qx90);
  check('quatToEulerDeg: 90° X -> x≈90, y≈0, z≈0',
    approx(ex.x, 90, 1e-6) && approx(ex.y, 0, 1e-6) && approx(ex.z, 0, 1e-6),
    `(${ex.x.toFixed(2)}, ${ex.y.toFixed(2)}, ${ex.z.toFixed(2)})`);
  const ey = quatToEulerDeg(qy90);
  check('quatToEulerDeg: 90° Y -> y≈90 (gimbal-lock: x=0, z=0, không 180° giả)',
    approx(ey.y, 90, 1e-6) && approx(ey.x, 0, 1e-6) && approx(ey.z, 0, 1e-6),
    `(${ey.x.toFixed(2)}, ${ey.y.toFixed(2)}, ${ey.z.toFixed(2)})`);
  const qz90 = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
  const ez = quatToEulerDeg(qz90);
  check('quatToEulerDeg: 90° Z -> z≈90',
    approx(ez.z, 90, 1e-6) && approx(ez.x, 0, 1e-6) && approx(ez.y, 0, 1e-6));
  const a89 = (89 * Math.PI / 180) / 2;
  const qy89 = { x: 0, y: Math.sin(a89), z: 0, w: Math.cos(a89) };
  const e89 = quatToEulerDeg(qy89);
  check('quatToEulerDeg: 89° Y (sát gimbal-lock) -> y≈89, x≈0, z≈0',
    approx(e89.y, 89, 1e-6) && approx(e89.x, 0, 1e-6) && approx(e89.z, 0, 1e-6));
  check('classifyBoneMotion: 0 -> still, 2.9 -> still, 3 -> moving, 9.9 -> moving, 10 -> hot, 45 -> hot',
    classifyBoneMotion(0) === 'still' && classifyBoneMotion(2.9) === 'still' &&
    classifyBoneMotion(3) === 'moving' && classifyBoneMotion(9.9) === 'moving' &&
    classifyBoneMotion(10) === 'hot' && classifyBoneMotion(45) === 'hot');
  const ranked = rankMovingBones([
    { name: 'Hips', deltaDeg: 1 }, { name: 'LeftArm', deltaDeg: 42 },
    { name: 'RightArm', deltaDeg: 12 }, { name: 'Spine', deltaDeg: 0.5 },
  ]);
  check('rankMovingBones: mạnh nhất lên đầu, không sửa mảng gốc',
    ranked.map((b) => b.name).join(',') === 'LeftArm,RightArm,Hips,Spine');
}

// ---------- inline KeyTime reader (max clip time from real FBX) ----------
// Đọc mọi mảng KeyTime ('l' int64, có thể nén zlib) và trả thời gian key
// lớn nhất theo giây (46186158000 ticks/s). Chỉ dùng trong test.
function maxKeyTimeSeconds(filePath) {
  const buf = fs.readFileSync(filePath);
  const version = buf.readUInt32LE(23);
  const is64 = version >= 7500;
  let maxTick = 0;
  function readProp(off) {
    const type = String.fromCharCode(buf[off]); off++;
    switch (type) {
      case 'S': { const len = buf.readUInt32LE(off); off += 4; return [buf.toString('utf8', off, off + len), off + len]; }
      case 'I': return [buf.readInt32LE(off), off + 4];
      case 'L': return [Number(buf.readBigInt64LE(off)), off + 8];
      case 'F': return [buf.readFloatLE(off), off + 4];
      case 'D': return [buf.readDoubleLE(off), off + 8];
      case 'Y': return [buf.readInt16LE(off), off + 2];
      case 'C': return [buf[off] !== 0, off + 1];
      case 'R': { const len = buf.readUInt32LE(off); off += 4; return [null, off + len]; }
      case 'l': {
        const len = buf.readUInt32LE(off); off += 4; const enc = buf.readUInt32LE(off); off += 4; const cl = buf.readUInt32LE(off); off += 4;
        let raw = buf.subarray(off, off + cl); off += cl;
        if (enc === 1) raw = zlib.inflateSync(raw);
        for (let i = 0; i < len; i++) { const v = Number(raw.readBigInt64LE(i * 8)); if (v > maxTick) maxTick = v; }
        return [null, off];
      }
      case 'f': case 'd': case 'i': case 'b': {
        off += 4; off += 4; const cl = buf.readUInt32LE(off); off += 4;
        return [null, off + cl];
      }
      default: throw new Error('kiểu property không nhận ra: ' + type);
    }
  }
  function readNode(off) {
    const hdr = is64 ? 24 : 12;
    const endOff = is64 ? Number(buf.readBigUInt64LE(off)) : buf.readUInt32LE(off);
    if (endOff === 0) return null;
    const nP = is64 ? Number(buf.readBigUInt64LE(off + (is64 ? 8 : 4))) : buf.readUInt32LE(off + 4);
    const pL = is64 ? Number(buf.readBigUInt64LE(off + (is64 ? 16 : 8))) : buf.readUInt32LE(off + 8);
    const nl = buf[off + hdr];
    let p = off + hdr + 1 + nl;
    for (let i = 0; i < nP; i++) { const [, no] = readProp(p); p = no; }
    p = off + hdr + 1 + nl + pL;
    if (p < endOff) { while (p < endOff) { const c = readNode(p); if (!c) break; p = c; } }
    return endOff;
  }
  let off = 27;
  while (off < buf.length - 13) { const n = readNode(off); if (!n) break; off = n; if (buf.readUInt32LE(off) === 0) break; }
  return maxTick / TICKS;
}

// ---------- real FBX files (read-only) ----------
console.log('\n=== real FBX files (scanFBXStacks + KeyTime) ===');
const FILES = {
  nv2Anims: {
    path: path.join(NV2, 'nhanvat2_Rigged_Anims.fbx'),
    stacks: ['Armature|Attack\u0000\u0001AnimStack', 'Armature|Idle\u0000\u0001AnimStack', 'Armature|Run\u0000\u0001AnimStack'],
    displayNames: ['Attack', 'Idle', 'Run'],
    curves: 594, curveNodes: 198, maxTime: 2.375,
  },
  nv3Anims: {
    path: path.join(NV2, 'nhanvat3_Rigged_Anims.fbx'),
    stacks: ['Armature|Attack\u0000\u0001AnimStack', 'Armature|Idle\u0000\u0001AnimStack', 'Armature|Run\u0000\u0001AnimStack'],
    displayNames: ['Attack', 'Idle', 'Run'],
    curves: 594, curveNodes: 198, maxTime: 2.375,
  },
  mixamo: {
    path: path.join(USERFILES, 'nhanvat2_1_mixamo_202228-28230600.fbx'),
    stacks: ['mixamo.com\u0000\u0001AnimStack'],
    displayNames: ['mixamo.com'],
    curves: 207, curveNodes: 43, maxTime: 0.033,
  },
  neutralIdle: {
    path: path.join(USERFILES, 'Neutral_Idle.fbx'),
    stacks: ['mixamo.com\u0000\u0001AnimStack'],
    displayNames: ['mixamo.com'],
    curves: 207, curveNodes: 36, maxTime: 8.767,
  },
  fastRun: {
    path: path.join(USERFILES, 'Than_dieu_Fast_Run.fbx'),
    stacks: ['mixamo.com\u0000\u0001AnimStack'],
    displayNames: ['mixamo.com'],
    curves: 207, curveNodes: 36, maxTime: 0.533,
  },
  punch: {
    path: path.join(USERFILES, 'punch.fbx'),
    stacks: ['Armature|39f5afe64eb927df712c0fb9326f718b_remap\u0000\u0001AnimStack'],
    displayNames: ['39f5afe64eb927df712c0fb9326f718b_remap'],
    curves: 261, curveNodes: 87, maxTime: 2.333,
  },
  thieulamTime: {
    path: path.join(USERFILES, 'thieulam_time.fbx'),
    stacks: ['c6aeb525-ab1d-4891-aa19-4a2be44d92cd_1_0_899 Retarget\u0000\u0001AnimStack'],
    displayNames: ['c6aeb525-ab1d-4891-aa19-4a2be44d92cd_1_0_899 Retarget'],
    curves: 246, curveNodes: 82, maxTime: 29.967,
  },
  thieulamNoAnim: {
    path: path.join(TESTFBX, 'thieulam-Mixamo.fbx'),
    stacks: [],
    displayNames: [],
    curves: 0, curveNodes: 0, maxTime: 0,
  },
};
const inventory = {};
for (const [key, spec] of Object.entries(FILES)) {
  const buf = fs.readFileSync(spec.path);
  const r = scanFBXStacks(buf);
  check(`${key} ${path.basename(spec.path)}: ${spec.stacks.length} AnimationStack đúng tên`,
    r.stackCount === spec.stacks.length &&
    r.stacks.map((s) => s.name).join('|') === spec.stacks.join('|'),
    r.stacks.map((s) => s.name).join(', ') || '(không có)');
  check(`${key}: tên hiển thị ${spec.displayNames.join(' / ') || '(không có)'}`,
    r.stacks.map((s) => s.displayName).join('|') === spec.displayNames.join('|'));
  check(`${key}: ${spec.curves} AnimationCurve, ${spec.curveNodes} AnimationCurveNode`,
    r.animationCurveCount === spec.curves && r.animationCurveNodeCount === spec.curveNodes,
    `${r.animationCurveCount} curves, ${r.animationCurveNodeCount} curveNodes`);
  const maxT = maxKeyTimeSeconds(spec.path);
  check(`${key}: thời gian clip dài nhất ${spec.maxTime}s (±0.01)`,
    approx(maxT, spec.maxTime, 0.01), `${maxT.toFixed(3)}s`);
  inventory[key] = {
    file: path.basename(spec.path), bytes: buf.length, version: r.version,
    stacks: r.stacks.map((s) => s.name), displayNames: r.stacks.map((s) => s.displayName),
    animationCurveCount: r.animationCurveCount,
    animationCurveNodeCount: r.animationCurveNodeCount,
    modelCount: r.modelCount, nodeCount: r.nodeCount,
    maxKeyTimeSec: +maxT.toFixed(3),
    longestClipFrames30fps: frameCount(maxT),
  };
}
// thieulam-Mixamo (0 clip) là trường hợp âm trang phải xử lý: danh sách
// clip rỗng, nút phát bị khóa, không crash.
check('thieulam-Mixamo: 0 clip -> trang phải báo "không có clip" (xem kiểm tra HTML)',
  inventory.thieulamNoAnim.stacks.length === 0 && inventory.thieulamNoAnim.maxKeyTimeSec === 0);
// FBX ASCII (thieulam-Rigged-Mocap, PixiJS Studio) không phải FBX nhị phân:
// scanner phải từ chối RÕ RÀNG, không đọc sai lặng lẽ. Trình duyệt vẫn mở
// được nó bằng FBXLoader (hỗ trợ ASCII).
{
  let threw = null;
  try { scanFBXStacks(fs.readFileSync(path.join(TESTFBX, 'thieulam-Rigged-Mocap.fbx'))); }
  catch (e) { threw = e; }
  check('thieulam-Rigged-Mocap (FBX ASCII): scanFBXStacks từ chối rõ ràng',
    !!threw && /Không phải file FBX nhị phân/.test(threw.message), threw ? threw.message : 'không throw');
  let threw2 = null;
  try { scanFBXStacks(new Uint8Array([1, 2, 3, 4])); } catch (e) { threw2 = e; }
  check('buffer rác 4 byte: scanFBXStacks throw', !!threw2);
}

// ---------- static checks: page + app ----------
console.log('\n=== static checks: tools/fbx-animation-player.html + js/fbx-animation-player-app.js ===');
const html = fs.readFileSync(path.join(REPO, 'tools/fbx-animation-player.html'), 'utf8');
const appJs = fs.readFileSync(path.join(REPO, 'js/fbx-animation-player-app.js'), 'utf8');
const gltfHtml = fs.readFileSync(path.join(REPO, 'tools/gltf-viewer.html'), 'utf8');
function importMapBlock(text) {
  const m = text.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  return m ? m[1].trim() : '';
}
check('import map của trang MỚI y hệt mẫu gltf-viewer.html (dòng 8-11)',
  importMapBlock(html) === importMapBlock(gltfHtml), importMapBlock(html).replace(/\s+/g, ' '));
check('import map: three@0.160.0 qua cdn.jsdelivr.net (build/three.module.js)',
  html.includes('"three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"'));
check('import map: three/addons/ -> examples/jsm/ cùng bản 0.160.0',
  html.includes('"three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"'));
check('trang nạp đúng module app mới',
  html.includes('<script type="module" src="../js/fbx-animation-player-app.js"></script>'));
check('trang KHÔNG import trần three (mọi import three đều qua import map)',
  !/from\s+['"]three['"]/.test(html) && !/import\(['"]three['"]\)/.test(html));
const REQUIRED_IDS = ['file-input', 'btn-import', 'btn-import2', 'btn-what', 'what-box',
  'char-status', 'viewport', 'empty-state', 'clip-list', 'clip-count',
  'btn-play', 'btn-stop', 'btn-prev', 'btn-next', 'seek', 'time-label',
  'frame-label', 'speed-select', 'opt-loop', 'opt-autoplay', 'opt-grid',
  'btn-wire2', 'btn-skeleton2', 'btn-fit', 'btn-reset-view', 'bone-rows',
  'bone-moving-count', 'results', 'progress-box', 'steps', 'next-label', 'toast'];
for (const id of REQUIRED_IDS) {
  const count = (html.match(new RegExp(`id="${id}"`, 'g')) || []).length;
  check(`HTML: id="${id}" xuất hiện đúng 1 lần`, count === 1, `tìm thấy ${count}`);
}
check('HTML: tốc độ 0.25x/0.5x/1x/2x đủ 4 lựa chọn, mặc định 1x',
  ['value="0.25"', 'value="0.5"', 'value="1" selected', 'value="2"'].every((s) => html.includes(s)));
check('HTML: seek là range slider tua timeline',
  /<input type="range" id="seek"/.test(html));
check('HTML: nói rõ chỉ xem clip gốc, không rig lại',
  html.includes('CHỈ XEM clip gốc trong file'));
check('app: import FBXLoader từ three/addons',
  appJs.includes('three/addons/loaders/FBXLoader.js') && /import\(['"]three\/addons\/loaders\/FBXLoader\.js['"]\)/.test(appJs));
check('app: dùng AnimationMixer + clipAction (clip gốc của FBX)',
  appJs.includes('new THREE.AnimationMixer') && appJs.includes('mixer.clipAction'));
// HỒI QUY (2026-11-30): FBXLoader r160 KHÔNG có parseAsync (chỉ
// GLTFLoader/GLTFExporter mới có) — gọi loader.parseAsync() ném
// "TypeError: loader.parseAsync is not a function" và không nạp được
// file FBX nào; parse() trả về THREE.Group trực tiếp, KHÔNG phải
// {scene} như GLTFLoader, nên fbx.scene là undefined.
check('app: HỒI QUY parseAsync — KHÔNG gọi loader.parseAsync (r160 không có)',
  !appJs.includes('loader.parseAsync'));
check('app: HỒI QUY parseAsync — nạp FBX bằng loader.parse(buf, \'\') đồng bộ',
  appJs.includes('const fbx = loader.parse(buf, \'\');'));
check('app: HỒI QUY fbx.scene — KHÔNG còn fbx.scene (parse trả về Group trực tiếp)',
  !appJs.includes('fbx.scene'));
check('app: HỒI QUY fbx.scene — setObject + AnimationMixer + traverse dùng fbx (Group) trực tiếp',
  appJs.includes('viewer.setObject(fbx);') && appJs.includes('new THREE.AnimationMixer(fbx)')
  && (appJs.match(/fbx\.traverse\(/g) || []).length === 2
  && appJs.includes('clips = fbx.animations || []'));
check('app: CHỐNG DỒN TƯ THẾ — switchClip gọi viewer.resetPose() trước khi tạo action mới',
  /mixer\.stopAllAction\(\);\s*\n\s*currentAction = null;\s*\n\s*\/\/ 2\. Reset về tư thế nghỉ THẬT/.test(appJs)
  && appJs.includes('viewer.resetPose()'));
check('app: KHÔNG dùng viewer.play() procedural (trang Hoạt ảnh dùng — trang này cấm)',
  !appJs.includes('viewer.play('));
check('app: KHÔNG tạo OrbitControls riêng (Viewer đã có — tránh 2 bộ điều khiển)',
  !appJs.includes('OrbitControls'));
check('app: tua timeline áp tư thế ngay bằng mixer.update(0)',
  appJs.includes('mixer.update(0)'));
check('app: phát clip tiếp theo dùng nextPlaylistIndex (hết danh sách -> dừng)',
  appJs.includes('nextPlaylistIndex(currentIndex, clips.length, false)'));
check('app: ProgressBar 3 bước thật + Hủy (signal.aborted kiểm giữa các bước)',
  appJs.includes('bar.start(3,') && appJs.includes('bar.signal.aborted')
  && appJs.includes("bar.setProgress(1, 3, 'Phân tích FBX")
  && appJs.includes("bar.setProgress(2, 3, 'Dựng clip + xương"));
check('app: bảng xương highlight theo classifyBoneMotion (hot ≥10°, moving ≥3°)',
  appJs.includes("classifyBoneMotion(delta)") && appJs.includes("classList.toggle('hot'")
  && appJs.includes("classList.toggle('moving'"));
check('app: tốc độ đổi qua action.timeScale, loop đổi qua setLoop',
  appJs.includes('currentAction.timeScale = speed') && appJs.includes('currentAction.setLoop'));
check('app: file 0 clip -> báo "không có clip" + khóa nút phát (setPlaybackEnabled(false) lúc đầu)',
  appJs.includes('File này không có clip hoạt ảnh nào') && appJs.includes('setPlaybackEnabled(false)'));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real FBX files (no files copied into the repo). Stack names + curve counts come from scanFBXStacks() (minimal binary-FBX walker in js/fbx-animation-player-app.js); max clip time comes from the inline KeyTime reader (all KeyTime int64 arrays, zlib-inflated when needed, 46186158000 ticks/s). The 0.033s Mixamo take is real: that file has 207 curves but only 312 keys total (near-static 1-frame take). thieulam-Mixamo.fbx has 0 AnimationStacks — the negative case the page must handle with an empty clip list. thieulam-Rigged-Mocap.fbx is ASCII FBX (PixiJS Studio) — correctly rejected by the binary-only scanner; the browser player still opens it via FBXLoader.',
  inventory,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
