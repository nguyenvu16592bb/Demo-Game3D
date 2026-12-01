// test-mocap-skinbind-samplepose.js — tests for the sample-pose fix in
// js/mocap-skinbind-page.js (trang "Motion Capture + Skin Bind Studio").
// BUG: samplePoseAt() + handler scrub timeline dùng pattern
//   play(); paused = true; mixer.setTime(t)
// nhưng three r160: action paused -> _updateTimeScale trả 0 -> setTime(t)
// luôn đánh giá ở t=0. Hậu quả: auditClip đọc tư thế frame 0 cho mọi mẫu,
// scrub timeline không đổi tư thế.
// FIX (cùng cách js/ik-studio-app.js đã làm): play(); paused = false;
// setTime(t) — KHÔNG pause lại sau setTime vì vòng render của trang chỉ
// gọi mixer.update khi state.playing (viewer.onTick), mà đường sample đặt
// playing = false nên tư thế giữ đúng. Nút Phát/Tạm dừng vẫn giữ
// paused = true để dừng phát lại — không đổi hành vi đó.
// VÒNG 2 (cạnh biên wrap): LoopRepeat wrap t=duration về frame 0 nên
// samplePoseAt + handler scrub kẹp t qua clampSampleTime(t) =
// min(t, dur - 1/60) — 1 khung hình render trước cuối clip; mẫu cuối
// audit và scrub hết cỡ đọc tư thế cuối (~90° thay vì 0°).
// Node, không cần DOM/trình duyệt: three r160 thật + kiểm tra tĩnh source
// của file trang (module trang import DOM/Viewer nên không import trực
// tiếp được trong Node — hành vi được kiểm bằng đúng dãy lệnh đã sửa,
// source được kiểm từng dòng).
// Run: node test/test-mocap-skinbind-samplepose.js — writes test/test-mocap-skinbind-samplepose.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// three r160 thật trên máy này (cùng bản trang dùng: three@0.160.0).
const THREE = await import('/home/hatch/workspace/basicrig-human-test/node_modules/three/build/three.module.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-mocap-skinbind-samplepose.json');
const SRC = fs.readFileSync(path.join(ROOT, 'js/mocap-skinbind-page.js'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1) => Math.abs(a - b) <= eps;

// ---------- fixture: chuỗi xương cánh tay, khuỷu gập 0 -> 90 độ trong 1 s ----------
// Root -> UpperArm (vai) -> ForeArm (khuỷu) -> Hand (cổ tay), mỗi đoạn 0,25 m
// dọc trục X lúc nghỉ. Track xoay ForeArm quanh Z 0 -> 90 độ:
//   t=0   -> khuỷu 180 độ (tay thẳng), ForeArm 0 độ
//   t=0,5 -> khuỷu 135 độ, ForeArm 45 độ
//   t=1   -> khuỷu 90 độ, ForeArm 90 độ
function buildArmRig() {
  const root = new THREE.Object3D(); root.name = 'Root';
  const upper = new THREE.Object3D(); upper.name = 'UpperArm'; upper.position.set(0, 1.5, 0); root.add(upper);
  const fore = new THREE.Object3D(); fore.name = 'ForeArm'; fore.position.set(0.25, 0, 0); upper.add(fore);
  const hand = new THREE.Object3D(); hand.name = 'Hand'; hand.position.set(0.25, 0, 0); fore.add(hand);
  const q = (deg) => { const h = THREE.MathUtils.degToRad(deg) / 2; return [0, 0, Math.sin(h), Math.cos(h)]; };
  const track = new THREE.QuaternionKeyframeTrack('ForeArm.quaternion', [0, 1],
    [...q(0), ...q(90)]);
  const clip = new THREE.AnimationClip('elbow-bend', 1, [track]);
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  // Sample cần LoopOnce + clamp: LoopRepeat (mặc định phát lại của trang)
  // wrap t=duration về 0 độ — cùng cách js/ik-studio-app.js setLoop(
  // THREE.LoopOnce, 1) khi sample/bake. Xem mục 7: giới hạn còn lại.
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  return { root, upper, fore, hand, mixer, action };
}
const foreArmDeg = (fore) => THREE.MathUtils.radToDeg(
  new THREE.Euler().setFromQuaternion(fore.quaternion, 'XYZ').z);
// angleAt giống js/mocap-skinbind-page.js: góc tại b giữa a-b và c-b.
function angleAt(a, b, c) {
  const v1 = a.clone().sub(b).normalize(), v2 = c.clone().sub(b).normalize();
  return Math.acos(Math.max(-1, Math.min(1, v1.dot(v2)))) * 180 / Math.PI;
}
const worldPos = (o) => { const v = new THREE.Vector3(); o.getWorldPosition(v); return v; };
const elbowDeg = ({ root, upper, fore, hand }) => {
  root.updateMatrixWorld(true);
  return angleAt(worldPos(upper), worldPos(fore), worldPos(hand));
};

// Dãy lệnh ĐÃ SỬA trong samplePoseAt / handler scrub (verbatim từ file):
//   play(); paused = false; setTime(t); updateMatrixWorld(true)
function sampleFixed({ root, mixer, action }, t) {
  action.play(); action.paused = false; mixer.setTime(t);
  root.updateMatrixWorld(true);
}
// Kẹp thời gian sample như clampSampleTime() trong file trang (verbatim):
//   min(max(0, t), max(0, dur - 1/60)) — 1 khung hình render trước cuối.
function clampSampleTime(t, dur) {
  if (!dur || dur <= 0) return Math.max(0, t);
  return Math.min(Math.max(0, t), Math.max(0, dur - 1 / 60));
}
// Dãy lệnh sample của TRANG sau vòng 2 (LoopRepeat mặc định + kẹp cuối):
function samplePage({ root, mixer, action }, t) {
  action.play(); action.paused = false; mixer.setTime(clampSampleTime(t, action.getClip().duration));
  root.updateMatrixWorld(true);
}
// Dãy lệnh CŨ (bug): play(); paused = true; setTime(t)
function sampleOld({ root, mixer, action }, t) {
  action.play(); action.paused = true; mixer.setTime(t);
  root.updateMatrixWorld(true);
}

// ---------- 1) control: pattern cũ tái hiện bug (0 độ ở mọi t) ----------
{
  const rig = buildArmRig();
  sampleOld(rig, 0.5);
  check('control: pattern CŨ paused+setTime(0.5) đọc 0 độ (bug tái hiện)',
    approx(foreArmDeg(rig.fore), 0, 0.5), `${foreArmDeg(rig.fore).toFixed(2)}°`);
  sampleOld(rig, 1.0);
  check('control: pattern CŨ paused+setTime(1.0) vẫn 0 độ (frame 0 cho mọi mẫu)',
    approx(foreArmDeg(rig.fore), 0, 0.5), `${foreArmDeg(rig.fore).toFixed(2)}°`);
}

// ---------- 2) pattern đã sửa: sample 0 / 0,5 / 1 s -> 0 / 45 / 90 độ ----------
{
  const rig = buildArmRig();
  sampleFixed(rig, 0);
  const d0 = foreArmDeg(rig.fore);
  sampleFixed(rig, 0.5);
  const d05 = foreArmDeg(rig.fore);
  // paused=false kiểm ở giữa clip: tại đúng t=duration, three r160 TỰ đặt
  // paused=true để giữ tư thế cuối khi LoopOnce+clamp (AnimationAction.
  // _updateTime) — đó là hành vi của three, không phải code trang.
  check('sample: action KHÔNG pause sau setTime giữa clip (paused=false)',
    rig.action.paused === false, `paused=${rig.action.paused}`);
  sampleFixed(rig, 1.0);
  const d1 = foreArmDeg(rig.fore);
  check('sample: t=0 s đọc 0 độ (±1°)', approx(d0, 0), `${d0.toFixed(2)}°`);
  check('sample: t=0,5 s đọc 45 độ (±1°)', approx(d05, 45), `${d05.toFixed(2)}°`);
  check('sample: t=1 s đọc 90 độ (±1°)', approx(d1, 90), `${d1.toFixed(2)}°`);
}

// ---------- 3) audit ở 2 thời điểm khác nhau -> 2 bộ góc khớp khác nhau ----------
{
  const rig = buildArmRig();
  sampleFixed(rig, 0);
  const elbow0 = elbowDeg(rig);
  sampleFixed(rig, 0.5);
  const elbow05 = elbowDeg(rig);
  sampleFixed(rig, 1.0);
  const elbow1 = elbowDeg(rig);
  check('audit: khuỷu t=0 là 180 độ (tay thẳng)', approx(elbow0, 180), `${elbow0.toFixed(1)}°`);
  check('audit: khuỷu t=0,5 là 135 độ', approx(elbow05, 135), `${elbow05.toFixed(1)}°`);
  check('audit: khuỷu t=1 là 90 độ', approx(elbow1, 90), `${elbow1.toFixed(1)}°`);
  check('audit: 3 mẫu cho 3 góc khác nhau (không còn frame 0 cho mọi mẫu)',
    Math.abs(elbow0 - elbow05) > 10 && Math.abs(elbow05 - elbow1) > 10,
    `${elbow0.toFixed(1)}/${elbow05.toFixed(1)}/${elbow1.toFixed(1)}°`);
}

// ---------- 4) scrub đổi tư thế thật (dãy lệnh handler scrub đã sửa) ----------
{
  const rig = buildArmRig();
  let playing = false; // handler scrub đặt state.playing = false
  const scrubTo = (t) => {
    playing = false;
    rig.action.play(); rig.action.paused = false; rig.mixer.setTime(t);
    rig.root.updateMatrixWorld(true);
  };
  scrubTo(0.2);
  const e02 = elbowDeg(rig);
  scrubTo(0.8);
  const e08 = elbowDeg(rig);
  check('scrub: kéo tới 0,2 s -> khuỷu 162 độ', approx(e02, 162), `${e02.toFixed(1)}°`);
  check('scrub: kéo tới 0,8 s -> khuỷu 108 độ', approx(e08, 108), `${e08.toFixed(1)}°`);
  check('scrub: 2 vị trí cho 2 tư thế khác nhau', Math.abs(e02 - e08) > 10,
    `${e02.toFixed(1)}° vs ${e08.toFixed(1)}°`);
  check('scrub: playing=false sau scrub (vòng render không gọi mixer.update)',
    playing === false, `playing=${playing}`);
}

// ---------- 5) tư thế giữ đúng sau sample (guard vòng render của trang) ----------
// viewer.onTick của trang: if (state.mixer && state.playing) mixer.update(dt).
// Đường sample đặt playing=false nên không có update nào chạy giữa các frame.
{
  const rig = buildArmRig();
  let playing = false;
  sampleFixed(rig, 0.5);
  const before = foreArmDeg(rig.fore);
  for (let i = 0; i < 30; i++) { // 30 frame render, guard playing=false
    if (playing) rig.mixer.update(1 / 60);
    rig.root.updateMatrixWorld(true);
  }
  const after = foreArmDeg(rig.fore);
  check('giữ tư thế: sau 30 frame render (playing=false) vẫn 45 độ',
    approx(after, 45) && approx(after, before, 0.01), `${before.toFixed(2)}° -> ${after.toFixed(2)}°`);
  // Chứng minh guard là load-bearing: nếu playing=true và update chạy,
  // tư thế sẽ trôi (đó là đường phát lại bình thường, không phải lỗi).
  playing = true;
  rig.mixer.update(0.1);
  rig.root.updateMatrixWorld(true);
  const drifted = foreArmDeg(rig.fore);
  check('guard load-bearing: mixer.update khi playing=true làm tư thế trôi (54 độ)',
    approx(drifted, 54), `${drifted.toFixed(2)}°`);
}

// ---------- 6) kiểm tra tĩnh: file đã sửa đúng 2 chỗ, nút pause còn nguyên ----------
function fnBody(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) return null;
  const open = src.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(open, j + 1); }
  }
  return null;
}
{
  const sampleBody = fnBody(SRC, 'function samplePoseAt(t)');
  check('source: tìm được hàm samplePoseAt', sampleBody !== null);
  if (sampleBody) {
    check('source: samplePoseAt dùng paused = false (không pause khi sample)',
      sampleBody.includes('paused = false'), 'paused = false');
    check('source: samplePoseAt KHÔNG còn paused = true trước setTime',
      !sampleBody.includes('paused = true'), 'không còn paused = true');
    check('source: samplePoseAt vẫn gọi setTime + updateMatrixWorld',
      sampleBody.includes('setTime(t)') && sampleBody.includes('updateMatrixWorld(true)'));
    check('source: samplePoseAt đặt playing=false để tư thế đứng yên',
      sampleBody.includes('state.playing = false'), 'playing=false');
  }
  const scrubIdx = SRC.indexOf("$('msb-timeline').addEventListener('input'");
  const scrubBody = scrubIdx >= 0 ? SRC.slice(scrubIdx, SRC.indexOf('});', scrubIdx)) : null;
  check('source: tìm được handler scrub timeline', scrubBody !== null);
  if (scrubBody) {
    check('source: handler scrub dùng paused = false trước setTime',
      scrubBody.includes('paused = false') && scrubBody.includes('setTime(t)'), 'paused = false');
    check('source: handler scrub KHÔNG còn paused = true',
      !scrubBody.includes('paused = true'), 'không còn paused = true');
  }
  const playBody = fnBody(SRC, "$('msb-btn-play').onclick");
  check('source: tìm được handler nút Phát/Tạm dừng', playBody !== null);
  if (playBody) {
    check('source: nút Tạm dừng VẪN giữ paused = true (không đổi hành vi)',
      playBody.includes('paused = true'), 'paused = true còn nguyên');
  }
  const pausedTrueCount = (SRC.match(/paused = true/g) || []).length;
  // 2026-12-01 (vòng sample/preview): 2 chỗ — nút Tạm dừng nhân vật +
  // nút Tạm dừng preview (cùng handler nút Phát, cùng vai trò pause).
  // Cả hai đều KHÔNG đứng trước setTime (check ngay dưới vẫn giữ).
  check('source: toàn file chỉ còn đúng 2 chỗ paused = true (2 nút pause: nhân vật + preview)',
    pausedTrueCount === 2, `${pausedTrueCount} chỗ`);
  const pausedFalseCount = (SRC.match(/paused = false/g) || []).length;
  // 2026-12-01: 3 chỗ — scrub + samplePoseAt (nhân vật) + nút Phát preview.
  // samplePreviewPose() trong js/mocap-skinbind-preview.js cũng dùng
  // paused=false (cùng pattern) nhưng nằm file khác nên không đếm ở đây.
  check('source: có đúng 3 chỗ paused = false (scrub + samplePoseAt + nút Phát preview)',
    pausedFalseCount === 3, `${pausedFalseCount} chỗ`);
  check('source: không còn dòng paused = true ngay trước setTime',
    !SRC.includes('paused = true; state.mixer.setTime')
    && !SRC.split(String.fromCharCode(10)).some((l) => l.includes('paused = true') && l.includes('setTime')),
    'không còn pattern bug');
  check('source: có hàm clampSampleTime kẹp dur - 1/60 (1 khung hình)',
    SRC.includes('function clampSampleTime(t)') && SRC.includes('dur - 1 / 60'),
    'dur - 1/60');
  if (sampleBody) {
    check('source: samplePoseAt kẹp t qua clampSampleTime trước setTime',
      sampleBody.includes('setTime(clampSampleTime(t))'), 'setTime(clampSampleTime(t))');
  }
  if (scrubBody) {
    check('source: handler scrub kẹp t qua clampSampleTime',
      scrubBody.includes('clampSampleTime('), 'clampSampleTime(');
  }
}

// ---------- 7) cạnh biên wrap ở t=duration — ĐÃ SỬA vòng 2 ----------
// Trang để loop mặc định LoopRepeat (buildPlaybackClip theo state.loop).
// Control: three r160 KHÔNG kẹp thì wrap — LoopRepeat + setTime(dur) = 0°,
// kể cả khi clampWhenFinished=true (trang luôn bật cờ này).
{
  const rig = buildArmRig();
  rig.action.setLoop(THREE.LoopRepeat, Infinity);
  rig.action.clampWhenFinished = true; // đúng như buildPlaybackClip của trang
  sampleFixed(rig, 1.0);
  const wrapped = foreArmDeg(rig.fore);
  check('control wrap: LoopRepeat + clampWhenFinished=true, t=1 s KHÔNG kẹp vẫn về 0 độ',
    approx(wrapped, 0, 0.5), `${wrapped.toFixed(2)}° (hành vi three, trang né bằng kẹp)`);
}
// Trang kẹp t về dur - 1/60: sample/scrub ở cuối đọc tư thế cuối (~90°).
{
  const rig = buildArmRig();
  rig.action.setLoop(THREE.LoopRepeat, Infinity);
  rig.action.clampWhenFinished = true;
  samplePage(rig, 1.0);
  const dEnd = foreArmDeg(rig.fore);
  check('wrap đã sửa: sample ở t=dur (LoopRepeat, đã kẹp) đọc ≈90 độ, không phải 0 độ',
    approx(dEnd, 90, 2) && dEnd > 80, `${dEnd.toFixed(2)}° (kẹp về ${clampSampleTime(1.0, 1.0).toFixed(4)} s)`);
  samplePage(rig, 0.5);
  const dMid = foreArmDeg(rig.fore);
  check('wrap đã sửa: kẹp không đổi mẫu giữa clip (t=0,5 vẫn 45 độ)',
    approx(dMid, 45), `${dMid.toFixed(2)}°`);
  // Scrub kéo hết cỡ (slider 1000 -> t=dur) qua dãy lệnh handler đã kẹp.
  let playing = false;
  const scrubTo = (t) => {
    playing = false;
    rig.action.play(); rig.action.paused = false;
    rig.mixer.setTime(clampSampleTime(t, rig.action.getClip().duration));
    rig.root.updateMatrixWorld(true);
  };
  scrubTo(1.0);
  const eEnd = elbowDeg(rig);
  check('wrap đã sửa: scrub tới cuối (t=dur, LoopRepeat, đã kẹp) khuỷu ≈90 độ',
    approx(eEnd, 90, 2) && eEnd < 100, `${eEnd.toFixed(1)}° (thẳng=180°, cuối=90°)`);
  scrubTo(0);
  const eStart = elbowDeg(rig);
  check('wrap đã sửa: scrub đầu/cuối cho 2 tư thế khác nhau',
    Math.abs(eStart - eEnd) > 10, `${eStart.toFixed(1)}° vs ${eEnd.toFixed(1)}°`);
  check('wrap đã sửa: playing=false sau scrub tới cuối',
    playing === false, `playing=${playing}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Sample-pose fix (js/mocap-skinbind-page.js): play(); paused=false; setTime(t) thay cho paused=true; nút Phát/Tạm dừng giữ paused=true. three r160 thật, clip khuỷu 0->90 độ/1 s; audit đo góc khuỷu bằng angleAt như trang.',
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
