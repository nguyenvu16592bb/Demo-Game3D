// test-fbx-to-bvh.js — test js/fbx-to-bvh-app.js (pure logic, Node).
// 1) Unit: cleanBvhName, buildBoneMapping, frameRangeForClip,
//    quatToEulerZXYDeg (+ round-trip với eulerToQuatOrdered ZXY của
//    js/clip-tracks.js), relativeEulerZXYDeg, rootWorldPosToMeters
//    (sửa lỗi scale 100 file Blender: gốc world 48 m -> 0,48 m),
//    sampledFramesToBVH (qua js/bvh-export.js buildBVH), validateBVHText
//    (parse lại bằng parser BVH của repo js/mocap-bvh.js + cảnh báo
//    đơn vị khi gốc > 10 m), bvhFileName, formatBytes.
// 2) Real FBX: đọc tên clip + số track từ file FBX thật bằng cách parse
//    nhị phân tối thiểu (FBX binary: node records; chỉ đọc tên Take +
//    số AnimationCurveNode — không cần three.js): khẳng định file dùng
//    để kiểm bằng trình duyệt thật có clip.
// Writes test/test-fbx-to-bvh.json. Run: node test/test-fbx-to-bvh.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanBvhName, buildBoneMapping, frameRangeForClip, quatToEulerZXYDeg,
  relativeEulerZXYDeg, rootWorldPosToMeters, sampledFramesToBVH, validateBVHText, bvhFileName,
  formatBytes, FBX_TO_BVH_FPS_OPTIONS, FBX_TO_BVH_DEFAULT_FPS,
} from '../js/fbx-to-bvh-app.js';
import { eulerToQuatOrdered } from '../js/clip-tracks.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-to-bvh.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const USER_FILES = path.resolve(process.env.HOME, 'workspace/user/files');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- cleanBvhName ----------
check('cleanBvhName: khoảng trắng -> _', cleanBvhName('Left Upper Arm') === 'Left_Upper_Arm');
check('cleanBvhName: tên thường giữ nguyên', cleanBvhName('mixamorig:Hips') === 'mixamorig:Hips');
check('cleanBvhName: rỗng -> Joint', cleanBvhName('') === 'Joint');

// ---------- buildBoneMapping ----------
{
  const bones = [
    { name: 'Hips', parent: null },
    { name: 'Spine', parent: 'Hips' },
    { name: 'LeftArm', parent: 'Spine' },
    { name: 'RightLeg', parent: 'Hips' },
  ];
  const tracks = ['Hips.quaternion', 'Hips.position', 'Spine.quaternion', 'LeftArm.quaternion', 'GhostNode.quaternion'];
  const m = buildBoneMapping(bones, tracks);
  check('mapping: 3/4 xương map được', m.mapped === 3, `${m.mapped} mapped`);
  check('mapping: 1 xương thiếu track (RightLeg)', m.noTrack === 1 && m.rows[3].status === 'no-track');
  check('mapping: xương thiếu track ghi rõ xuất góc 0, không bịa',
    /góc 0/.test(m.rows[3].detail));
  check('mapping: track thừa (GhostNode) liệt kê riêng, bvhName là —',
    m.trackOnly.length === 1 && m.trackOnly[0] === 'GhostNode' &&
    m.rows.find((r) => r.fbxName === 'GhostNode').status === 'track-only' &&
    m.rows.find((r) => r.fbxName === 'GhostNode').bvhName === '—');
  check('mapping: xương gốc map được nhờ track position',
    m.rows[0].status === 'mapped');
  check('mapping: bvhName có khoảng trắng -> _',
    buildBoneMapping([{ name: 'Left Upper Arm', parent: null }], ['Left Upper Arm.quaternion']).rows[0].bvhName === 'Left_Upper_Arm');
  check('mapping: clip không track nào -> tất cả no-track',
    buildBoneMapping(bones, []).noTrack === 4);
  check('mapping: xương không phải gốc chỉ có track position thì vẫn no-track',
    buildBoneMapping([{ name: 'Spine', parent: 'Hips' }], ['Spine.position']).rows[0].status === 'no-track');
}

// ---------- frameRangeForClip ----------
{
  const r = frameRangeForClip({ duration: 2, fps: 30, fromFrame: 0, toFrame: 60 });
  check('frameRange: 2 s @30fps = 61 khung (0..60)', r.frameCount === 61 && r.toFrame === 60 && close(r.dt, 1 / 30), `${r.frameCount} khung`);
  const r2 = frameRangeForClip({ duration: 1.5, fps: 24, fromFrame: 10, toFrame: 20 });
  check('frameRange: khoảng giữa giữ nguyên', r2.frameCount === 11 && close(r2.startTime, 10 / 24) && close(r2.endTime, 20 / 24));
  const r3 = frameRangeForClip({ duration: 1, fps: 30, fromFrame: -5, toFrame: 999 });
  check('frameRange: kẹp từ/to vào [0, maxFrame]', r3.fromFrame === 0 && r3.toFrame === 30 && r3.frameCount === 31);
  let threw = false;
  try { frameRangeForClip({ duration: 1, fps: 30, fromFrame: 20, toFrame: 10 }); } catch { threw = true; }
  check('frameRange: đến < từ -> throw', threw);
  threw = false;
  try { frameRangeForClip({ duration: 0, fps: 30, fromFrame: 0, toFrame: 0 }); } catch { threw = true; }
  check('frameRange: duration 0 -> throw', threw);
  threw = false;
  try { frameRangeForClip({ duration: 1, fps: 0, fromFrame: 0, toFrame: 0 }); } catch { threw = true; }
  check('frameRange: fps 0 -> throw', threw);
  check('fps options: 12/24/30/60, mặc định 30',
    FBX_TO_BVH_FPS_OPTIONS.join(',') === '12,24,30,60' && FBX_TO_BVH_DEFAULT_FPS === 30);
}

// ---------- quat -> Euler ZXY + round-trip ----------
{
  const cases = [
    [0, 0, 0], [30, 0, 0], [0, 45, 0], [0, 0, -60],
    [10, 20, 30], [-25, 40, -15], [80, 10, 5], [5, -70, 25],
  ];
  for (const [x, y, z] of cases) {
    const q = eulerToQuatOrdered({ x, y, z }, ['z', 'x', 'y']);
    const e = quatToEulerZXYDeg(q);
    const q2 = eulerToQuatOrdered({ x: e[0], y: e[1], z: e[2] }, ['z', 'x', 'y']);
    const same = q.every((v, i) => close(v, q2[i], 1e-6) || close(v, -q2[i], 1e-6));
    check(`euler ZXY round-trip (${x},${y},${z}) -> (${e.map((v) => v.toFixed(2)).join(',')})`,
      same && close(e[0], x, 1e-4) && close(e[1], y, 1e-4) && close(e[2], z, 1e-4));
  }
  check('quat identity -> Euler 0,0,0',
    quatToEulerZXYDeg([0, 0, 0, 1]).every((v) => close(v, 0)));
  // relative: rest = xoay 30° quanh X, cur = xoay 50° quanh X -> rel = 20° X.
  const rest = eulerToQuatOrdered({ x: 30, y: 0, z: 0 }, ['z', 'x', 'y']);
  const cur = eulerToQuatOrdered({ x: 50, y: 0, z: 0 }, ['z', 'x', 'y']);
  const rel = relativeEulerZXYDeg(rest, cur);
  check('relativeEuler: rest 30°X, cur 50°X -> rel 20°X',
    close(rel[0], 20, 1e-4) && close(rel[1], 0, 1e-4) && close(rel[2], 0, 1e-4),
    `(${rel.map((v) => v.toFixed(3)).join(',')})`);
  check('relativeEuler: rest == cur -> 0,0,0',
    relativeEulerZXYDeg(rest, rest).every((v) => close(v, 0, 1e-4)));
}

// ---------- rootWorldPosToMeters (sửa lỗi scale 100 file Blender) ----------
// FBXLoader đặt file Blender dưới Group scale 100: Hips local [0,-0.03,0.48]
// (mét) nhưng world [0,48,3] — không chia thì BVH gốc ở 48 m, nhún Run
// ±1,5 m thay vì ±1,5 cm. File Mixamo scale 1 nên không đổi.
{
  const p = rootWorldPosToMeters([0, 48, 3], 100);
  check('rootWorldPosToMeters: Blender scale 100 -> [0, 0.48, 0.03] m',
    close(p[0], 0) && close(p[1], 0.48) && close(p[2], 0.03), `[${p.join(', ')}]`);
  const q = rootWorldPosToMeters([0.0017, 0.6071, -0.0001], 1);
  check('rootWorldPosToMeters: Mixamo scale 1 -> không đổi',
    close(q[0], 0.0017) && close(q[1], 0.6071) && close(q[2], -0.0001));
  check('rootWorldPosToMeters: scale 0 -> fallback 1 (không chia)',
    rootWorldPosToMeters([0, 48, 3], 0).join(',') === '0,48,3');
  check('rootWorldPosToMeters: scale NaN -> fallback 1',
    rootWorldPosToMeters([0, 48, 3], NaN).join(',') === '0,48,3');
  check('rootWorldPosToMeters: scale -100 (mirror) -> chia đúng dấu',
    rootWorldPosToMeters([0, -48, -3], -100).every((v, i) => close(v, [0, 0.48, 0.03][i])));
}

// ---------- sampledFramesToBVH + validateBVHText ----------
function makeJoints() {
  return [
    { name: 'Hips', parent: null, position: [0, 1, 0] },
    { name: 'Spine', parent: 'Hips', position: [0, 1.1, 0] },
    { name: 'LeftArm', parent: 'Spine', position: [-0.2, 1.3, 0] },
    { name: 'RightArm', parent: 'Spine', position: [0.2, 1.3, 0] },
  ];
}
function makeFrames(n) {
  const out = [];
  for (let f = 0; f < n; f++) {
    out.push({
      time: f / 30, rootPos: [0, 1 + 0.01 * Math.sin(f), 0],
      rotations: {
        Hips: [0, f, 0], Spine: [5, 0, 0],
        LeftArm: [0, 0, 20 + f], RightArm: [0, 0, -20 - f],
      },
    });
  }
  return out;
}
{
  const joints = makeJoints();
  const frames = makeFrames(31);
  const out = sampledFramesToBVH(joints, frames, 30);
  check('sampledFramesToBVH: 31 frame, 4 khớp, 15 kênh (root 6 + 3×3)',
    out.frames === 31 && out.joints === 4 && out.channels === 15, `${out.frames}f/${out.joints}j/${out.channels}ch`);
  check('sampledFramesToBVH: text có HIERARCHY + MOTION + Frames: 31',
    out.text.startsWith('HIERARCHY') && out.text.includes('MOTION') && out.text.includes('Frames: 31'));
  check('sampledFramesToBVH: bytes > 0 và khớp độ dài text',
    out.bytes > 0 && out.bytes === new TextEncoder().encode(out.text).length, `${out.bytes} B`);
  const v = validateBVHText(out.text, 31, 4);
  check('validateBVHText: parse lại ĐẠT, 31 frame / 4 khớp',
    v.ok === true && v.frames === 31 && v.joints === 4, v.errors.join('; '));
  check('validateBVHText: frameTime ~1/30', close(v.frameTime, 1 / 30, 1e-4), String(v.frameTime));
  const vBadFrames = validateBVHText(out.text, 30, 4);
  check('validateBVHText: sai số frame kỳ vọng -> ok=false + lỗi rõ',
    vBadFrames.ok === false && /số frame BVH/.test(vBadFrames.errors.join(' ')));
  const vBadJoints = validateBVHText(out.text, 31, 5);
  check('validateBVHText: sai số khớp kỳ vọng -> ok=false',
    vBadJoints.ok === false && /số khớp BVH/.test(vBadJoints.errors.join(' ')));
  check('validateBVHText: text rỗng -> ok=false',
    validateBVHText('', 1, 1).ok === false);
  check('validateBVHText: text rác (không parse được) -> ok=false + lỗi parse',
    validateBVHText('HIERARCHY\nROOT X {\n', 1, 1).ok === false);
  // Cảnh báo đơn vị: BVH gốc ở 48 m (lỗi scale 100 chưa chia) thì ok vẫn
  // true (frame/khớp khớp) nhưng notes phải cảnh báo; BVH gốc ~0,5 m thì
  // không có cảnh báo.
  const bigRoot = sampledFramesToBVH(makeJoints(),
    [{ time: 0, rootPos: [0, 48, 3], rotations: { Hips: [0, 0, 0], Spine: [0, 0, 0], LeftArm: [0, 0, 0], RightArm: [0, 0, 0] } }], 30);
  const vBig = validateBVHText(bigRoot.text, 1, 4);
  check('validateBVHText: gốc 48 m -> ok=true nhưng notes cảnh báo đơn vị',
    vBig.ok === true && /cảnh báo: vị trí gốc tối đa 48\.00 m/.test(vBig.notes.join(' ')), vBig.notes.join('; '));
  const vSmall = validateBVHText(out.text, 31, 4);
  check('validateBVHText: gốc ~1 m -> không cảnh báo đơn vị',
    !/vị trí gốc tối đa/.test(vSmall.notes.join(' ')));
  // 1 khớp duy nhất (root) vẫn xuất được.
  const solo = sampledFramesToBVH([{ name: 'Hips', parent: null, position: [0, 1, 0] }],
    [{ time: 0, rootPos: [0, 1, 0], rotations: { Hips: [0, 0, 0] } }], 24);
  check('sampledFramesToBVH: 1 khớp root vẫn xuất được (6 kênh)',
    solo.frames === 1 && solo.joints === 1 && solo.channels === 6);
  let threw = false;
  try { sampledFramesToBVH([], makeFrames(2), 30); } catch { threw = true; }
  check('sampledFramesToBVH: joints rỗng -> throw', threw);
  threw = false;
  try { sampledFramesToBVH(makeJoints(), [], 30); } catch { threw = true; }
  check('sampledFramesToBVH: frames rỗng -> throw', threw);
}

// ---------- bvhFileName / formatBytes ----------
check('bvhFileName: fbx + clip -> <fbx>_<clip>.bvh',
  bvhFileName('nhanvat2_Rigged_Anims.fbx', 'Take 001') === 'nhanvat2_Rigged_Anims_Take_001.bvh');
check('bvhFileName: không có clip -> clip mặc định',
  bvhFileName('model.fbx', '') === 'model_clip.bvh');
check('formatBytes: 2438360 -> 2.33 MB', formatBytes(2438360) === '2.33 MB');
check('formatBytes: 512 -> 512 B', formatBytes(512) === '512 B');
check('formatBytes: 2048 -> 2.0 KB', formatBytes(2048) === '2.0 KB');

// ---------- real FBX: đếm Take + AnimationCurveNode (binary parse tối thiểu) ----------
// FBX binary 7.x: header 'Kaydara FBX Binary', node = endOffset(4/8) +
// numProps + propListLen + nameLen + name + props + nested + 13-byte null.
// Chỉ cần đi qua cây node, đếm node tên 'Take' (clip) và
// 'AnimationCurveNode' (track xương). Không dùng three.js.
function scanFBX(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 20) !== 'Kaydara FBX Binary  ') throw new Error('not binary FBX: ' + filePath);
  const version = buf.readUInt32LE(23);
  const is64 = version >= 7500;
  const offSize = is64 ? 8 : 4;
  // Node header tới nameLen: 32-bit = 4(end)+4(numProps)+4(propLen) = 12;
  // 64-bit (FBX >= 7500, đo thật trên file Mixamo 7700) = 24.
  const headerSize = is64 ? 24 : 12;
  const nullSize = is64 ? 25 : 13; // bản ghi null kết thúc danh sách node
  const readOff = (o) => (is64 ? Number(buf.readBigUInt64LE(o)) : buf.readUInt32LE(o));
  const takes = [];
  let curveNodes = 0;
  const walk = (start, end) => {
    let o = start;
    while (o + headerSize + 1 <= end && o + headerSize + 1 <= buf.length) {
      const endOffset = readOff(o);
      if (endOffset === 0) break;
      // endOffset rác (ngoài vùng node cha / ngoài file) -> dừng, không crash.
      if (endOffset <= o || endOffset > end || endOffset > buf.length) break;
      const numProps = buf.readUInt32LE(o + offSize);
      const propLen = buf.readUInt32LE(o + offSize + 4);
      const nameLen = buf.readUInt8(o + headerSize);
      const name = buf.toString('ascii', o + headerSize + 1, o + headerSize + 1 + nameLen);
      const propsStart = o + headerSize + 1 + nameLen;
      // Prop đầu tiên dạng string (type 'S') thì đọc giá trị (tên Take).
      let firstStr = null;
      if (numProps > 0 && propsStart < endOffset) {
        const t = String.fromCharCode(buf[propsStart]);
        if (t === 'S') {
          const len = buf.readUInt32LE(propsStart + 1);
          firstStr = buf.toString('utf8', propsStart + 5, propsStart + 5 + len);
        }
      }
      if (name === 'Take' && firstStr) takes.push(firstStr);
      if (name === 'AnimationCurveNode') curveNodes++;
      const nestedStart = propsStart + propLen;
      if (endOffset > nestedStart + nullSize) walk(nestedStart, endOffset - nullSize);
      o = endOffset;
      if (endOffset <= start) break;
    }
  };
  walk(27, buf.length);
  return { version, takes, curveNodes, bytes: buf.length };
}
console.log('\n=== real FBX files (read-only) ===');
const realFiles = {};
const candidates = [
  { key: 'nv2_anims', path: path.join(NV2, 'nhanvat2_Rigged_Anims.fbx') },
  { key: 'nv3_anims', path: path.join(NV2, 'nhanvat3_Rigged_Anims.fbx') },
  { key: 'nv2_mixamo', path: path.join(USER_FILES, 'nhanvat2_1_mixamo_202228-28230600.fbx') },
  { key: 'thieulam', path: path.join(USER_FILES, 'thieulam-Mixamo.fbx') },
];
for (const c of candidates) {
  if (!fs.existsSync(c.path)) {
    console.log(`SKIP  ${c.key}: không có file ${c.path}`);
    realFiles[c.key] = { missing: true, path: c.path };
    continue;
  }
  const s = scanFBX(c.path);
  realFiles[c.key] = { path: c.path, bytes: s.bytes, version: s.version, takes: s.takes, curveNodes: s.curveNodes };
  check(`${c.key}: có ít nhất 1 Take (clip)`, s.takes.length >= 1, `takes=${JSON.stringify(s.takes)}`);
  check(`${c.key}: có AnimationCurveNode (>0)`, s.curveNodes > 0, `${s.curveNodes} curve nodes`);
  console.log(`  ${c.key}: ${s.takes.length} take(s), ${s.curveNodes} curve nodes, ${(s.bytes / 1048576).toFixed(2)} MB`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-logic test cho FBX->BVH. Real FBX chỉ đọc (binary scan đếm Take/AnimationCurveNode) để khẳng định file dùng kiểm trình duyệt thật có clip; không copy file vào repo.',
  realFiles,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
