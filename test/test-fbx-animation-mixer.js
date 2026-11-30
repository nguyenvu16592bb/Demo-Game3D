// test-fbx-animation-mixer.js — test js/fbx-animation-mixer-app.js +
// tools/fbx-animation-mixer.html.
// 1) Pure helpers (tên clip trộn, trọng số theo thời gian, bảng xương,
//    so sánh skeleton, validate, SLERP/lerp, lấy mẫu track, trộn clip).
// 2) REAL FBX files (READ-ONLY, never copied into the repo):
//    scanFBXStacks() phải tìm đúng tên stack + số curve của
//    nv2/nv3_Rigged_Anims.fbx (3 clip Attack/Idle/Run, 594 curve,
//    198 curve node — đo thật 2026-11-30); thieulam-Mixamo.fbx là file
//    1 take không có AnimationStack (0 stack) nên clip của nó chỉ lấy
//    được qua FBXLoader ở trình duyệt, không qua scanner.
// 3) Static checks on the page: import map y hệt mẫu gltf-viewer.html
//    (three@0.160.0 jsdelivr), đủ id điều khiển (không trùng id), code
//    chống dồn tư thế (resetPose trước khi phát clip trộn), ghi rõ
//    không xuất FBX, không import module trộn procedural của trang khác.
// Writes test/test-fbx-animation-mixer.json. Run: node test/test-fbx-animation-mixer.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MIX_FPS, SPEEDS, NO_FBX_EXPORT_NOTE,
  formatBytes, formatTime, displayClipName, scanFBXStacks,
  trackBoneName, sanitizeNamePart, blendName, mixedDuration,
  weightAtTime, boneTrackTable, compareSkeletons, validateMix,
  trackItemSize, slerpQuat, lerpArray, sampleTrackValues, blendClipsPure,
  blendClipsPureChunked,
} from '../js/fbx-animation-mixer-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-animation-mixer.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const TESTFBX = path.resolve(process.env.HOME, 'workspace/.test-fbx');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-4) { return Math.abs(a - b) <= eps; }
function approxArr(a, b, eps = 1e-4) {
  return a.length === b.length && a.every((v, i) => approx(v, b[i], eps));
}

// ---------- pure helpers ----------
console.log('=== pure helpers ===');
check('MIX_FPS = 30', MIX_FPS === 30);
check('SPEEDS = 0.25/0.5/1/2', SPEEDS.join(',') === '0.25,0.5,1,2');
check('formatTime(0) -> 0:00.0', formatTime(0) === '0:00.0', formatTime(0));
check('formatTime(2.375) -> 0:02.4', formatTime(2.375) === '0:02.4', formatTime(2.375));
check('formatTime(65.25) -> 1:05.3', formatTime(65.25) === '1:05.3', formatTime(65.25));
check('formatTime(NaN/-1) -> —', formatTime(NaN) === '—' && formatTime(-1) === '—');
check('formatBytes(3134124) -> 2.99 MB', formatBytes(3134124) === '2.99 MB', formatBytes(3134124));
check('displayClipName Armature|Attack -> Attack',
  displayClipName('Armature|Attack\0\u0001AnimStack') === 'Attack');
check('displayClipName mixamo.com -> mixamo.com',
  displayClipName('mixamo.com\0\u0001AnimStack') === 'mixamo.com');
check('trackBoneName Hips.quaternion -> Hips', trackBoneName('Hips.quaternion') === 'Hips');
check('trackBoneName Armature|Hips.position -> Hips',
  trackBoneName('Armature|Hips.position') === 'Hips');
check('trackBoneName (no dot) -> whole name', trackBoneName('Hips') === 'Hips');
check('sanitizeNamePart "Attack!" -> Attack', sanitizeNamePart('Attack!') === 'Attack');
check('sanitizeNamePart "Idle / Run" -> Idle_Run', sanitizeNamePart('Idle / Run') === 'Idle_Run');
check('blendName Attack/Idle 50 -> Attack_50-Idle_50',
  blendName('Attack', 'Idle', 50) === 'Attack_50-Idle_50', blendName('Attack', 'Idle', 50));
check('blendName Run/Attack 25 -> Run_25-Attack_75',
  blendName('Run', 'Attack', 25) === 'Run_25-Attack_75');
check('blendName strips Armature| prefix', blendName('Armature|Attack', 'Armature|Idle', 50) === 'Attack_50-Idle_50');
check('mixedDuration(2, 1) = 2 (clip dài hơn)', mixedDuration(2, 1) === 2);
check('mixedDuration(0, 0) = 0', mixedDuration(0, 0) === 0);
check('weightAtTime T=0: hằng số = w, kể cả t=0',
  weightAtTime(0, 0.5, 0) === 0.5 && weightAtTime(0.5, 0.5, 0) === 0.5 && weightAtTime(2, 0.25, 0) === 0.25);
check('weightAtTime T=1, w=0: t=0 -> 1 (100% A)', weightAtTime(0, 0, 1) === 1);
check('weightAtTime T=1, w=0: t=0.5 -> 0.5', approx(weightAtTime(0.5, 0, 1), 0.5));
check('weightAtTime T=1, w=0: t>=1 -> 0', weightAtTime(1, 0, 1) === 0 && weightAtTime(5, 0, 1) === 0);
check('weightAtTime T=1, w=0.25: t=0.5 -> 0.625', approx(weightAtTime(0.5, 0.25, 1), 0.625));

console.log('=== bone table + skeleton compare ===');
{
  const t = boneTrackTable(
    ['Hips.quaternion', 'Hips.position', 'Spine.quaternion', 'Arm.quaternion'],
    ['Hips.quaternion', 'Leg.quaternion'],
  );
  check('boneTrackTable both=[Hips]', t.both.join(',') === 'Hips', t.both.join(','));
  check('boneTrackTable onlyA=[Arm,Spine]', t.onlyA.join(',') === 'Arm,Spine', t.onlyA.join(','));
  check('boneTrackTable onlyB=[Leg]', t.onlyB.join(',') === 'Leg');
  check('boneTrackTable counts A=3 B=2 common=1',
    t.countA === 3 && t.countB === 2 && t.commonCount === 1);
  const same = compareSkeletons(['Hips', 'Spine'], ['Spine', 'Hips']);
  check('compareSkeletons giống hệt nhau -> same, warning null', same.same === true && same.warning === null);
  const diff = compareSkeletons(['Hips', 'Spine', 'Arm'], ['Hips', 'Spine', 'Leg']);
  check('compareSkeletons khác -> same false, missingInB=[Arm], missingInA=[Leg]',
    diff.same === false && diff.missingInB.join(',') === 'Arm' && diff.missingInA.join(',') === 'Leg');
  check('compareSkeletons khác -> warning nói rõ "khác skeleton"',
    typeof diff.warning === 'string' && diff.warning.includes('khác skeleton'), diff.warning);
  const empty = compareSkeletons([], ['Hips']);
  check('compareSkeletons 1 clip không có xương -> warning không trộn được',
    empty.same === false && empty.warning.includes('không trộn được'));
}

console.log('=== validateMix ===');
{
  const clipA = { name: 'Attack', duration: 2 };
  const clipB = { name: 'Idle', duration: 1 };
  check('validateMix đủ 2 clip hợp lệ -> null',
    validateMix({ clipA, clipB, weightAPct: 50, transitionSec: 0.3 }) === null);
  check('validateMix thiếu clip B -> lỗi', validateMix({ clipA, clipB: null, weightAPct: 50, transitionSec: 0 }) !== null);
  check('validateMix cùng 1 clip -> lỗi', validateMix({ clipA, clipB: clipA, weightAPct: 50, transitionSec: 0 }) !== null);
  check('validateMix tỉ lệ 101 -> lỗi', validateMix({ clipA, clipB, weightAPct: 101, transitionSec: 0 }) !== null);
  check('validateMix chuyển tiếp âm -> lỗi', validateMix({ clipA, clipB, weightAPct: 50, transitionSec: -1 }) !== null);
  check('validateMix chuyển tiếp dài hơn clip (2.5 > 2) -> lỗi',
    validateMix({ clipA, clipB, weightAPct: 50, transitionSec: 2.5 }) !== null);
  check('validateMix chuyển tiếp = đúng độ dài clip -> OK',
    validateMix({ clipA, clipB, weightAPct: 50, transitionSec: 2 }) === null);
}

console.log('=== quat / sample math ===');
check('trackItemSize quaternion=4 vector3=3 number=1',
  trackItemSize('quaternion') === 4 && trackItemSize('vector3') === 3 && trackItemSize('number') === 1);
check('lerpArray [0,0] -> [2,4] t=0.25 = [0.5,1]', approxArr(lerpArray([0, 0], [2, 4], 0.25), [0.5, 1]));
{
  const q90y = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; // xoay 90° quanh Y
  const q45y = [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)]; // 45° quanh Y
  check('slerpQuat identity -> 90°Y t=0.5 = 45°Y',
    approxArr(slerpQuat([0, 0, 0, 1], q90y, 0.5), q45y, 1e-6),
    slerpQuat([0, 0, 0, 1], q90y, 0.5).map((v) => v.toFixed(4)).join(','));
  check('slerpQuat t=0 -> qa, t=1 -> qb',
    approxArr(slerpQuat([0, 0, 0, 1], q90y, 0), [0, 0, 0, 1])
    && approxArr(slerpQuat([0, 0, 0, 1], q90y, 1), q90y));
  check('slerpQuat quaternion ngược dấu -> cùng hướng (dot < 0)',
    approxArr(slerpQuat([0, 0, 0, 1], [0, -Math.SQRT1_2, 0, -Math.SQRT1_2], 0.5), q45y.map((v, i) => (i === 1 ? -v : v)), 1e-6)
    || approxArr(slerpQuat([0, 0, 0, 1], [0, -Math.SQRT1_2, 0, -Math.SQRT1_2], 0.5), q45y, 1e-6));
}
{
  const tr = { name: 'Hips.position', type: 'vector3', times: [0, 1, 2], values: [0, 0, 0, 2, 0, 0, 2, 2, 0] };
  check('sampleTrackValues t=0.5 -> [1,0,0]', approxArr(sampleTrackValues(tr, 0.5), [1, 0, 0]));
  check('sampleTrackValues t=1.5 -> [2,1,0]', approxArr(sampleTrackValues(tr, 1.5), [2, 1, 0]));
  check('sampleTrackValues t=5 clamp về key cuối [2,2,0]', approxArr(sampleTrackValues(tr, 5), [2, 2, 0]));
  check('sampleTrackValues t=-1 clamp về key đầu [0,0,0]', approxArr(sampleTrackValues(tr, -1), [0, 0, 0]));
  const qtr = { name: 'Hips.quaternion', type: 'quaternion', times: [0, 2], values: [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2] };
  check('sampleTrackValues quaternion t=1 -> 45°Y',
    approxArr(sampleTrackValues(qtr, 1), [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)], 1e-6));
}

console.log('=== blendClipsPure (synthetic clips) ===');
function makeSynthetic() {
  const clipA = {
    name: 'Attack', duration: 2,
    tracks: [
      { name: 'Hips.quaternion', type: 'quaternion', times: [0, 2], values: [0, 0, 0, 1, 0, 0, 0, 1] },
      { name: 'Hips.position', type: 'vector3', times: [0, 2], values: [0, 0, 0, 0, 2, 0] },
      { name: 'Arm.quaternion', type: 'quaternion', times: [0, 2], values: [0, 0, 0, 1, 0, 0, 0, 1] },
    ],
  };
  const clipB = {
    name: 'Idle', duration: 1,
    tracks: [
      { name: 'Hips.quaternion', type: 'quaternion', times: [0, 1], values: [0, Math.SQRT1_2, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 0, Math.SQRT1_2] },
      { name: 'Hips.position', type: 'vector3', times: [0, 1], values: [0, 0, 0, 0, 0, 0] },
      { name: 'Leg.quaternion', type: 'quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] },
    ],
  };
  return { clipA, clipB };
}
{
  const { clipA, clipB } = makeSynthetic();
  const m = blendClipsPure(clipA, clipB, { weightAPct: 50, transitionSec: 0, fps: 30 });
  check('blend 50/50 T=0: tên Attack_50-Idle_50', m.name === 'Attack_50-Idle_50', m.name);
  check('blend 50/50: duration = max(2,1) = 2', m.duration === 2);
  check('blend 50/50: 61 khung @30fps (2s)', m.meta.frameCount === 61 && m.tracks[0].times.length === 61);
  check('blend 50/50: meta both=2 onlyA=1 onlyB=1',
    m.meta.bothTracks === 2 && m.meta.onlyATracks === 1 && m.meta.onlyBTracks === 1, JSON.stringify(m.meta));
  const hipsQ = m.tracks.find((t) => t.name === 'Hips.quaternion');
  const q45y = [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)];
  check('blend 50/50: Hips.quaternion mọi khung = 45°Y (SLERP identity↔90°Y)',
    approxArr(Array.from(hipsQ.values.slice(0, 4)), q45y, 1e-5)
    && approxArr(Array.from(hipsQ.values.slice(30 * 4, 30 * 4 + 4)), q45y, 1e-5));
  const hipsP = m.tracks.find((t) => t.name === 'Hips.position');
  check('blend 50/50: Hips.position t=1 -> [0,0.5,0] (A [0,1,0] + B [0,0,0])',
    approxArr(Array.from(hipsP.values.slice(30 * 3, 30 * 3 + 3)), [0, 0.5, 0]),
    Array.from(hipsP.values.slice(30 * 3, 30 * 3 + 3)).map((v) => v.toFixed(3)).join(','));
  check('blend 50/50: Hips.position t=2 -> [0,1,0] (A [0,2,0], B clamp [0,0,0])',
    approxArr(Array.from(hipsP.values.slice(60 * 3, 60 * 3 + 3)), [0, 1, 0]));
  const armQ = m.tracks.find((t) => t.name === 'Arm.quaternion');
  check('blend 50/50: track chỉ A (Arm) giữ nguyên identity',
    approxArr(Array.from(armQ.values.slice(0, 4)), [0, 0, 0, 1]));
  const legQ = m.tracks.find((t) => t.name === 'Leg.quaternion');
  check('blend 50/50: track chỉ B (Leg) giữ nguyên identity',
    approxArr(Array.from(legQ.values.slice(0, 4)), [0, 0, 0, 1]));
}
{
  const { clipA, clipB } = makeSynthetic();
  const m100 = blendClipsPure(clipA, clipB, { weightAPct: 100, transitionSec: 0, fps: 30 });
  const hipsP = m100.tracks.find((t) => t.name === 'Hips.position');
  check('blend 100% A: Hips.position t=1 = đúng A [0,1,0]',
    approxArr(Array.from(hipsP.values.slice(30 * 3, 30 * 3 + 3)), [0, 1, 0]));
  const m0 = blendClipsPure(clipA, clipB, { weightAPct: 0, transitionSec: 0, fps: 30 });
  const hipsP0 = m0.tracks.find((t) => t.name === 'Hips.position');
  check('blend 0% A: Hips.position mọi khung = B [0,0,0] (B clamp sau 1s)',
    approxArr(Array.from(hipsP0.values.slice(60 * 3, 60 * 3 + 3)), [0, 0, 0]));
  check('blend 0% A: tên Attack_0-Idle_100', m0.name === 'Attack_0-Idle_100', m0.name);
}
{
  // Chuyển tiếp: w=0, T=1 — khung đầu 100% A, giữa 50/50, sau 1s 100% B.
  const { clipA, clipB } = makeSynthetic();
  const m = blendClipsPure(clipA, clipB, { weightAPct: 0, transitionSec: 1, fps: 30 });
  const hipsP = m.tracks.find((t) => t.name === 'Hips.position');
  check('transition T=1 w=0: t=0 -> A [0,0,0]',
    approxArr(Array.from(hipsP.values.slice(0, 3)), [0, 0, 0]));
  check('transition T=1 w=0: t=0.5 -> giữa A[0,0.5,0] và B[0,0,0] = [0,0.25,0]',
    approxArr(Array.from(hipsP.values.slice(15 * 3, 15 * 3 + 3)), [0, 0.25, 0], 1e-5));
  check('transition T=1 w=0: t=1 -> B [0,0,0] (hết chuyển tiếp)',
    approxArr(Array.from(hipsP.values.slice(30 * 3, 30 * 3 + 3)), [0, 0, 0]));
  check('transition: tên clip vẫn Attack_0-Idle_100', m.name === 'Attack_0-Idle_100');
}
{
  // 25/75: kiểm đúng tỉ lệ số học trên track số.
  const clipA = { name: 'Run', duration: 1, tracks: [{ name: 'Hips.position', type: 'vector3', times: [0, 1], values: [4, 0, 0, 4, 0, 0] }] };
  const clipB = { name: 'Idle', duration: 1, tracks: [{ name: 'Hips.position', type: 'vector3', times: [0, 1], values: [0, 0, 0, 0, 0, 0] }] };
  const m = blendClipsPure(clipA, clipB, { weightAPct: 25, transitionSec: 0, fps: 10 });
  const p = m.tracks[0];
  check('blend 25/75: Hips.position = 25% của A = [1,0,0]',
    approxArr(Array.from(p.values.slice(0, 3)), [1, 0, 0]));
  check('blend 25/75: tên Run_25-Idle_75', m.name === 'Run_25-Idle_75');
}

console.log('=== blendClipsPureChunked (async, % thật + Hủy thật) ===');
{
  const { clipA, clipB } = makeSynthetic();
  const sync = blendClipsPure(clipA, clipB, { weightAPct: 50, transitionSec: 0, fps: 30 });
  const progress = [];
  const chunked = await blendClipsPureChunked(clipA, clipB, { weightAPct: 50, transitionSec: 0, fps: 30 }, {
    onProgress: (done, total) => progress.push([done, total]),
    yieldFn: () => Promise.resolve(),
  });
  check('chunked: tên + duration + meta giống hệt bản đồng bộ',
    chunked.name === sync.name && chunked.duration === sync.duration
    && JSON.stringify(chunked.meta) === JSON.stringify(sync.meta));
  check('chunked: values từng track giống hệt bản đồng bộ',
    chunked.tracks.length === sync.tracks.length && chunked.tracks.every((t, i) =>
      t.name === sync.tracks[i].name && approxArr(Array.from(t.values), Array.from(sync.tracks[i].values), 1e-6)));
  check('chunked: onProgress tăng đơn điệu, kết thúc đúng tổng số track',
    progress.length > 0 && progress[progress.length - 1][0] === progress[progress.length - 1][1]
    && progress.every(([d, t], i) => t === sync.tracks.length && (i === 0 || d >= progress[i - 1][0])),
    `${progress.length} lần gọi, cuối ${progress[progress.length - 1].join('/')}`);
  check('chunked: onProgress không báo quá tổng số track',
    progress.every(([d, t]) => d <= t));
  // Hủy giữa chừng: shouldCancel trả true từ track thứ 2.
  let calls = 0;
  let threw = null;
  try {
    await blendClipsPureChunked(clipA, clipB, { weightAPct: 50, transitionSec: 0, fps: 30 }, {
      shouldCancel: () => ++calls >= 2,
      yieldFn: () => Promise.resolve(),
    });
  } catch (e) { threw = e; }
  check('chunked: shouldCancel -> throw Error("Đã hủy.")',
    threw && threw.message === 'Đã hủy.', threw && threw.message);
  // Không có hook: vẫn trộn xong như bản đồng bộ.
  const clipA25 = { name: 'Run', duration: 1, tracks: [{ name: 'Hips.position', type: 'vector3', times: [0, 1], values: [4, 0, 0, 4, 0, 0] }] };
  const clipB25 = { name: 'Idle', duration: 1, tracks: [{ name: 'Hips.position', type: 'vector3', times: [0, 1], values: [0, 0, 0, 0, 0, 0] }] };
  const plain = await blendClipsPureChunked(clipA25, clipB25, { weightAPct: 25, transitionSec: 0, fps: 10 });
  check('chunked không hook: tên Run_25-Idle_75, values đúng 25% A',
    plain.name === 'Run_25-Idle_75'
    && approxArr(Array.from(plain.tracks.find((t) => t.name === 'Hips.position').values.slice(0, 3)), [1, 0, 0]));
}

// ---------- real FBX files (read-only) ----------
console.log('\n=== real FBX files (scanFBXStacks) ===');
const results = {};
for (const [key, file] of Object.entries({
  nv2Anims: path.join(NV2, 'nhanvat2_Rigged_Anims.fbx'),
  nv3Anims: path.join(NV2, 'nhanvat3_Rigged_Anims.fbx'),
  thieulamMixamo: path.join(TESTFBX, 'thieulam-Mixamo.fbx'),
  nv2RiggedNoAnim: path.join(NV2, 'nhanvat2_Rigged.fbx'),
})) {
  const buf = fs.readFileSync(file);
  const r = scanFBXStacks(buf);
  results[key] = { file: path.basename(file), stacks: r.stacks.map((s) => s.displayName), curveCount: r.animationCurveCount, curveNodeCount: r.animationCurveNodeCount, modelCount: r.modelCount };
  console.log(`  ${key}: stacks=[${r.stacks.map((s) => s.displayName).join(', ')}] curves=${r.animationCurveCount} curveNodes=${r.animationCurveNodeCount} models=${r.modelCount}`);
}
check('nv2_Rigged_Anims.fbx: đúng 3 stack Attack/Idle/Run',
  results.nv2Anims.stacks.join(',') === 'Attack,Idle,Run', results.nv2Anims.stacks.join(','));
check('nv3_Rigged_Anims.fbx: đúng 3 stack Attack/Idle/Run',
  results.nv3Anims.stacks.join(',') === 'Attack,Idle,Run', results.nv3Anims.stacks.join(','));
check('nv2/nv3 Anims: 594 AnimationCurve, 198 AnimationCurveNode (= 66 xương × 3 trục)',
  results.nv2Anims.curveCount === 594 && results.nv2Anims.curveNodeCount === 198
  && results.nv3Anims.curveCount === 594 && results.nv3Anims.curveNodeCount === 198);
check('thieulam-Mixamo.fbx: 0 stack (file 1 take, clip chỉ lấy qua FBXLoader ở trình duyệt)',
  results.thieulamMixamo.stacks.length === 0 && results.thieulamMixamo.curveCount === 0);
check('nhanvat2_Rigged.fbx: 0 stack (file rig không clip — trộn cần file có clip)',
  results.nv2RiggedNoAnim.stacks.length === 0);
{
  // Hình dạng thật: 66 xương × 3 track (quaternion/position/scale là 198
  // curve node) — bảng xương của trang phải phân loại đúng khi trộn 2 clip
  // cùng skeleton này.
  const bones = Array.from({ length: 66 }, (_, i) => `Bone${i}`);
  const tracksA = bones.flatMap((b) => [`${b}.quaternion`, `${b}.position`, `${b}.scale`]);
  const tracksB = bones.flatMap((b) => [`${b}.quaternion`, `${b}.position`, `${b}.scale`]);
  const t = boneTrackTable(tracksA, tracksB);
  check('hình dạng thật 66 xương × 3 track: both=66, onlyA=0, onlyB=0, counts 66/66',
    t.both.length === 66 && t.onlyA.length === 0 && t.onlyB.length === 0 && t.countA === 66 && t.countB === 66);
  const cmp = compareSkeletons(bones, bones);
  check('hình dạng thật 66 xương giống nhau -> same, không cảnh báo', cmp.same === true && cmp.warning === null);
}

// ---------- static checks on the page + app ----------
console.log('\n=== static checks (HTML + app source) ===');
const htmlPath = path.join(REPO, 'tools', 'fbx-animation-mixer.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const appPath = path.join(REPO, 'js', 'fbx-animation-mixer-app.js');
const app = fs.readFileSync(appPath, 'utf8');
const gltfHtml = fs.readFileSync(path.join(REPO, 'tools', 'gltf-viewer.html'), 'utf8');
const importMapOf = (src) => {
  const m = src.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]).imports : null;
};
const myMap = importMapOf(html), refMap = importMapOf(gltfHtml);
check('import map y hệt mẫu gltf-viewer.html (three@0.160.0 jsdelivr)',
  JSON.stringify(myMap) === JSON.stringify(refMap), JSON.stringify(myMap));
check('import map có "three" + "three/addons/" (không import trần)',
  !!myMap && !!myMap.three && !!myMap['three/addons/']);
check('app load FBXLoader + OrbitControls + GLTFExporter từ three/addons',
  app.includes("import('three/addons/loaders/FBXLoader.js')")
  && app.includes("import('three/addons/controls/OrbitControls.js')")
  && app.includes("import('three/addons/exporters/GLTFExporter.js')"));
const requiredIds = ['btn-what', 'char-status', 'btn-import', 'file-input',
  'btn-import2', 'file-input2', 'file-list-1', 'file-list-2', 'clip-a', 'clip-b',
  'mix-weight', 'mix-weight-val', 'mix-transition', 'mix-transition-val',
  'speed-select', 'opt-loop', 'opt-grid', 'opt-wire', 'skeleton-warn', 'ack-box',
  'ack-mix', 'btn-mix', 'btn-export', 'btn-play', 'btn-stop', 'seek', 'time-label',
  'frame-label', 'btn-fit', 'btn-reset-view', 'btn-wire2', 'btn-skeleton2',
  'viewport', 'empty-state', 'progress-box', 'progress-step', 'progress-bar',
  'progress-pct', 'progress-cancel', 'results', 'mix-result', 'bone-rows',
  'bone-summary', 'next-label', 'toast', 'btn-import-side1', 'btn-import-empty'];
for (const id of requiredIds) {
  check(`HTML có id #${id}`, html.includes(`id="${id}"`));
}
{
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  check('HTML không trùng id điều khiển', dupes.length === 0, dupes.join(',') || `${ids.length} id duy nhất`);
}
check('HTML có đúng 1 <script type="module" src="../js/fbx-animation-mixer-app.js">',
  (html.match(/<script type="module" src="\.\.\/js\/fbx-animation-mixer-app\.js"><\/script>/g) || []).length === 1);
check('HTML link stylesheet ../css/main.css', html.includes('href="../css/main.css"'));
check('app có resetPose() chống dồn tư thế trước khi phát clip trộn',
  app.includes('function resetPose()') && app.includes('resetPose();') && app.includes('stopBlend()'));
check('app KHÔNG dùng viewer.play() (đường dồn tư thế của animation.html)',
  !app.includes('viewer.play'));
check('app ghi rõ không xuất FBX (NO_FBX_EXPORT_NOTE)',
  app.includes('NO_FBX_EXPORT_NOTE') && NO_FBX_EXPORT_NOTE.includes('không xuất được FBX'));
check('HTML ghi rõ không xuất FBX trực tiếp',
  html.includes('không xuất được FBX trực tiếp'));
check('app KHÔNG import advanim-inertial (trộn procedural — không dùng được cho track FBX)',
  !/import\s*\(?\s*['"][^'"]*advanim-inertial/.test(app) && !/from\s+['"][^'"]*advanim-inertial/.test(app));
check('app KHÔNG import/sửa file của trang khác (chỉ tái dùng scanFBXStacks của player)',
  app.includes("from './fbx-animation-player-app.js'")
  && !/import\s*\(?\s*['"][^'"]*(meshy-pipeline|basicrig)/.test(app)
  && !/from\s+['"][^'"]*(meshy-pipeline|basicrig)/.test(app));
check('app có nút Hủy thật (cancelRequested + FileReader.abort)',
  app.includes('cancelRequested = true') && app.includes('currentReader.abort()'));
check('app trộn bằng blendClipsPureChunked (yield từng đợt track, % thật + Hủy giữa lúc trộn)',
  app.includes('blendClipsPureChunked') && app.includes('shouldCancel: () => cancelRequested'));
check('app KHÔNG còn vòng báo % giả sau khi trộn xong',
  !app.includes('khung ${Math.min(done, frames)}'));
check('app bỏ chọn clip cũ khi nạp lại 1 slot (không trộn nhầm clip cũ)',
  app.includes('selA.file.slot === slot') && app.includes('selA = null') && app.includes('selB = null'));
check('bảng xương dùng colspan=2 (bảng chỉ có 2 cột)',
  !app.includes('colspan="3"'));
check('app xuất GLB kèm animations=[blendedClip]',
  app.includes('animations: [blendedClip]') && app.includes('binary: true'));
check('HTML có thanh tỉ lệ 0–100 + chuyển tiếp 0–2s + timeline seek',
  html.includes('id="mix-weight" min="0" max="100"') && html.includes('id="mix-transition" min="0" max="2"') && html.includes('id="seek"'));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure helpers + blend math (SLERP/lerp, transition ramp, clamp clip ngắn) trên clip tổng hợp; blendClipsPureChunked trộn từng đợt track với onProgress thật + shouldCancel (kết quả giống hệt bản đồng bộ); scanFBXStacks trên file FBX thật (read-only, ~/workspace/nhanvat23 + ~/workspace/.test-fbx); kiểm tĩnh import map + id + chống dồn tư thế + ghi rõ không xuất FBX + bỏ chọn clip cũ khi nạp lại 1 slot. advanim-inertial.js KHÔNG được import vì nó trộn pose vector procedural (22 chiều), không phải track FBX.',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
