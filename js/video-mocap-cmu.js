// video-mocap-cmu.js — Video Mocap -> BVH chuẩn CMU (+ Mixamo) core.
// Pure module (no THREE, no DOM): works in Node + browser.
// Built for tools/video-mocap-cmu.html. Reuses (import — never re-implements):
//   js/clip-tracks.js — euler/quat conversions (quatToEulerOrdered is the
//     exact inverse of eulerToQuatOrdered; CMU files use order ZYX).
//   js/videomocap-mixer.js — savgolSmoothQuats (SG7 on sign-continuous
//     quaternions; the Euler-SG7 of the Studio smears across yaw breaks).
//   js/mocap-ai-fixer.js — parseBVHRaw (reads CHANNELS, never assumes an
//     order) for the export round-trip check.
//   js/video-to-bvh-solve.js — solveClip output shape (the input of every
//     function here): { name, fps, duration, frames: [{time, rootPos,
//     rotations: {joint: [x,y,z] Euler XYZ deg}}], joints: [{name, parent,
//     position}], audit, stats }.
//
// Decisions (VIDEO-MOCAP-CMU §4.4, settled by the coordinator 2026-12-03):
//   1. BVH CMU channels are ZYX (Zrotation Yrotation Xrotation), like the
//      real CMU files (cmu-mocap-full/data/001/01_01.bvh). buildBVH
//      (js/bvh-export.js) is NOT changed — it stays ZXY for its old
//      callers; this module has its own emitter buildBVHOrdered().
//   2. Default target fps = the video's fps (24 for the user's clip);
//      120 fps is an explicit resample (slerp), labelled as interpolation.
//   3. FBX Mixamo = monster-mocap/fbx_writer.py skeleton="mixamo65"
//      (vendored at Demo-Game3D/py/fbx_writer.py), run via Pyodide in
//      the page — never a fake .fbx in the browser.
//   4. BVH Mixamo channels are ZXY — verified on REAL Mixamo exports
//      (Primary_Melee_A_Slow-mixamo.bvh + nhanvat2_1_mixamo..._mixamo.com.bvh:
//      every JOINT declares "Zrotation Xrotation Yrotation"), NOT ZYX.
//      So the Mixamo BVH reuses buildBVH unchanged; only the CMU BVH
//      needs the new ZYX emitter.
//   5. Tripo/retarget preview is LOCKED in the page (rest-quat fold bug,
//      ALLPAGES §4b) — this module never plays a clip on a character rig.
//   6. Bone map foundation = MOCAP_PRESETS "cmu31-mixamo41"
//      (js/fbx-retarget-app.js:296-372), extended 41 -> 65 here.
//   7. A Mixamo .fbx uploaded as target is read for its bone names and
//      mapped with applyMocapPreset (page glue, not this module).
//
// Honesty rules (same as the rest of the repo): fingers are NOT real
// mocap (MediaPipe Pose has no finger joints — solveClip derives them
// from the palm vector); the 24 Middle/Pinky/Ring finger joints + the 3
// end joints keep rest rotation and say so; no number is invented.

import {
  eulerToQuatXYZ, quatToEulerXYZ, quatToEulerOrdered, eulerToQuatOrdered,
  quatMultiply, quatInverse, quatNormalize, quatFromUnitVectors,
} from './clip-tracks.js';
import { savgolSmoothQuats } from './videomocap-mixer.js';
import { parseBVHRaw, FLAG_TARGET_JOINT, LIMITS } from './mocap-ai-fixer.js';

// ---------- CMU 31 -> Mixamo 65 map ----------
// Same 28 pairs as MOCAP_PRESETS "cmu31-mixamo41"
// (js/fbx-retarget-app.js:296-372). Unmapped CMU joints (dropped):
// LHipJoint, RHipJoint (intermediate CMU joints, no Mixamo equivalent),
// Neck1 (CMU has 2 neck segments, Mixamo has 1).
export const CMU_TO_MIXAMO65 = {
  Hips: 'Hips',
  LeftUpLeg: 'LeftUpLeg', LeftLeg: 'LeftLeg',
  LeftFoot: 'LeftFoot', LeftToeBase: 'LeftToeBase',
  RightUpLeg: 'RightUpLeg', RightLeg: 'RightLeg',
  RightFoot: 'RightFoot', RightToeBase: 'RightToeBase',
  LowerBack: 'Spine', Spine: 'Spine1', Spine1: 'Spine2',
  Neck: 'Neck', Head: 'Head',
  LeftShoulder: 'LeftShoulder', LeftArm: 'LeftArm',
  LeftForeArm: 'LeftForeArm', LeftHand: 'LeftHand',
  LeftFingerBase: 'LeftHandIndex1', LeftHandIndex1: 'LeftHandIndex2',
  LThumb: 'LeftHandThumb1',
  RightShoulder: 'RightShoulder', RightArm: 'RightArm',
  RightForeArm: 'RightForeArm', RightHand: 'RightHand',
  RightFingerBase: 'RightHandIndex1', RightHandIndex1: 'RightHandIndex2',
  RThumb: 'RightHandThumb1',
};
export const CMU_UNMAPPED = ['LHipJoint', 'RHipJoint', 'Neck1'];

// 65 bare Mixamo joint names (no "mixamorig:" prefix — added at export).
// Verified against tripo_rigged_5clips_2_187v.glb: 65 skin joints, all
// "mixamorig:*". 65 = 41 (preset) + 24 (Middle/Pinky/Ring fingers).
export const MIXAMO65_JOINT_ORDER = [
  'Hips',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'LeftToe_End',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase', 'RightToe_End',
  'Spine', 'Spine1', 'Spine2',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3', 'LeftHandIndex4',
  'LeftHandMiddle1', 'LeftHandMiddle2', 'LeftHandMiddle3', 'LeftHandMiddle4',
  'LeftHandPinky1', 'LeftHandPinky2', 'LeftHandPinky3', 'LeftHandPinky4',
  'LeftHandRing1', 'LeftHandRing2', 'LeftHandRing3', 'LeftHandRing4',
  'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3', 'LeftHandThumb4',
  'Neck', 'Head', 'HeadTop_End',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'RightHandIndex1', 'RightHandIndex2', 'RightHandIndex3', 'RightHandIndex4',
  'RightHandMiddle1', 'RightHandMiddle2', 'RightHandMiddle3', 'RightHandMiddle4',
  'RightHandPinky1', 'RightHandPinky2', 'RightHandPinky3', 'RightHandPinky4',
  'RightHandRing1', 'RightHandRing2', 'RightHandRing3', 'RightHandRing4',
  'RightHandThumb1', 'RightHandThumb2', 'RightHandThumb3', 'RightHandThumb4',
];
export const MIXAMO65_PARENT = {
  Hips: null,
  LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg',
  LeftToeBase: 'LeftFoot', LeftToe_End: 'LeftToeBase',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg',
  RightToeBase: 'RightFoot', RightToe_End: 'RightToeBase',
  Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1',
  LeftShoulder: 'Spine2', LeftArm: 'LeftShoulder',
  LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  LeftHandIndex1: 'LeftHand', LeftHandIndex2: 'LeftHandIndex1',
  LeftHandIndex3: 'LeftHandIndex2', LeftHandIndex4: 'LeftHandIndex3',
  LeftHandMiddle1: 'LeftHand', LeftHandMiddle2: 'LeftHandMiddle1',
  LeftHandMiddle3: 'LeftHandMiddle2', LeftHandMiddle4: 'LeftHandMiddle3',
  LeftHandPinky1: 'LeftHand', LeftHandPinky2: 'LeftHandPinky1',
  LeftHandPinky3: 'LeftHandPinky2', LeftHandPinky4: 'LeftHandPinky3',
  LeftHandRing1: 'LeftHand', LeftHandRing2: 'LeftHandRing1',
  LeftHandRing3: 'LeftHandRing2', LeftHandRing4: 'LeftHandRing3',
  LeftHandThumb1: 'LeftHand', LeftHandThumb2: 'LeftHandThumb1',
  LeftHandThumb3: 'LeftHandThumb2', LeftHandThumb4: 'LeftHandThumb3',
  Neck: 'Spine2', Head: 'Neck', HeadTop_End: 'Head',
  RightShoulder: 'Spine2', RightArm: 'RightShoulder',
  RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  RightHandIndex1: 'RightHand', RightHandIndex2: 'RightHandIndex1',
  RightHandIndex3: 'RightHandIndex2', RightHandIndex4: 'RightHandIndex3',
  RightHandMiddle1: 'RightHand', RightHandMiddle2: 'RightHandMiddle1',
  RightHandMiddle3: 'RightHandMiddle2', RightHandMiddle4: 'RightHandMiddle3',
  RightHandPinky1: 'RightHand', RightHandPinky2: 'RightHandPinky1',
  RightHandPinky3: 'RightHandPinky2', RightHandPinky4: 'RightHandPinky3',
  RightHandRing1: 'RightHand', RightHandRing2: 'RightHandRing1',
  RightHandRing3: 'RightHandRing2', RightHandRing4: 'RightHandRing3',
  RightHandThumb1: 'RightHand', RightHandThumb2: 'RightHandThumb1',
  RightHandThumb3: 'RightHandThumb2', RightHandThumb4: 'RightHandThumb3',
};
// Mixamo joints with no CMU source — they keep rest rotation (identity).
export const MIXAMO65_REST_JOINTS = MIXAMO65_JOINT_ORDER.filter(
  (j) => !Object.values(CMU_TO_MIXAMO65).includes(j));
export const MIXAMO_PREFIX = 'mixamorig:';

// ---------- small vector / quat helpers ----------
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a); return l < 1e-12 ? [0, 0, 0] : vscale(a, 1 / l); }
function quatApply(q, v) {
  const [x, y, z, w] = quatNormalize(q);
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
export function quatSlerp(a, b, t) {
  let [ax, ay, az, aw] = quatNormalize(a);
  let [bx, by, bz, bw] = quatNormalize(b);
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot; }
  if (dot > 0.9995) {
    return quatNormalize([ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, aw + (bw - aw) * t]);
  }
  const th = Math.acos(Math.min(1, dot));
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb];
}
function quatAngleDeg(a, b) {
  const d = Math.abs(
    quatNormalize(a)[0] * quatNormalize(b)[0] + quatNormalize(a)[1] * quatNormalize(b)[1]
    + quatNormalize(a)[2] * quatNormalize(b)[2] + quatNormalize(a)[3] * quatNormalize(b)[3]);
  return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
}

// ---------- map table (for the UI: which joint maps, which does not) ----------
export function cmuToMixamoMapRows() {
  const rows = [];
  for (const [cmu, mix] of Object.entries(CMU_TO_MIXAMO65)) {
    rows.push({ cmu, mixamo: mix, status: 'mapped', note: '' });
  }
  for (const cmu of CMU_UNMAPPED) {
    rows.push({
      cmu, mixamo: null, status: 'no-pair',
      note: cmu === 'Neck1'
        ? 'CMU có 2 đốt cổ (Neck, Neck1), Mixamo chỉ có 1 (Neck) — bỏ qua Neck1.'
        : 'Khớp nối trung gian của CMU, không có xương tương đương trên Mixamo — bỏ qua.',
    });
  }
  for (const mix of MIXAMO65_REST_JOINTS) {
    rows.push({
      cmu: null, mixamo: mix, status: 'rest',
      note: mix.endsWith('_End')
        ? 'Đầu mút, không nhận xoay — giữ tư thế nghỉ.'
        : 'Không có dữ liệu CMU (ngón giữa/áp út/út, đốt ngón thừa) — giữ tư thế nghỉ, không copy xoay từ ngón khác.',
    });
  }
  return rows;
}

// ---------- Mixamo-65 joints + frames from a solved CMU clip ----------
// Rest positions: mapped joints reuse the solved clip's absolute rest
// positions (measured from the video). Extra joints are DERIVED from the
// nearest measured segment (same rule as fbx_writer.py cmu_to_mixamo65):
// finger segments continue the index-finger direction with the measured
// index segment length; thumb segments continue the measured thumb
// direction/length; toe ends go forward by the measured toe length;
// HeadTop_End goes up by the measured head segment length.
export function buildMixamo65Joints(solved) {
  if (!solved || !Array.isArray(solved.joints)) {
    throw new Error('buildMixamo65Joints: cần solved clip (solveClip) có joints');
  }
  // Lỗi 3: sửa OFFSET template trước khi dựng khớp Mixamo (idempotent).
  solved = fixTemplateRestOffsets(solved).solved;
  const posOf = new Map(solved.joints.map((j) => [j.name, j.position]));
  // P reads derived joints from `out` first: chained joints (Index3/4,
  // Middle2/3/4, Thumb2/3/4) hang off joints that only exist in the
  // Mixamo skeleton, so their parent position is the derived one.
  // NOTE: the initial map pass below must NOT use P — CMU source names
  // collide with Mixamo target names (LeftHandIndex1 is both a CMU joint
  // and a Mixamo joint), so it reads straight from posOf.
  const P = (n) => out.get(n) || posOf.get(n) || [0, 0, 0];
  const seg = (a, b) => vsub(P(b), P(a));
  const out = new Map(); // bare Mixamo name -> absolute rest position
  for (const [cmu, mix] of Object.entries(CMU_TO_MIXAMO65)) {
    out.set(mix, [...(posOf.get(cmu) || [0, 0, 0])]);
  }
  for (const side of ['Left', 'Right']) {
    const fb = `${side}FingerBase`;
    // Segment lengths/directions are measured on the CMU rest pose
    // (reader C, never P — P already carries Mixamo-mapped positions
    // where e.g. LeftHandIndex1 means the Mixamo joint at the CMU
    // FingerBase position).
    const C = (n) => posOf.get(n) || [0, 0, 0];
    const cseg = (a, b) => vsub(C(b), C(a));
    const idxLen = vlen(cseg(fb, `${side}HandIndex1`)) || 0.05;
    const idxDir = vnorm(cseg(fb, `${side}HandIndex1`));
    const handDir = vnorm(cseg(`${side}Hand`, fb));
    const thumbLen = vlen(cseg(fb, side === 'Left' ? 'LThumb' : 'RThumb')) || 0.05;
    const thumbDir = vnorm(cseg(fb, side === 'Left' ? 'LThumb' : 'RThumb'));
    const toeLen = vlen(cseg(`${side}Foot`, `${side}ToeBase`)) || 0.05;
    out.set(`${side}HandIndex3`, vadd(P(`${side}HandIndex2`), vscale(idxDir, idxLen)));
    out.set(`${side}HandIndex4`, vadd(P(`${side}HandIndex3`), vscale(idxDir, idxLen)));
    for (const finger of ['Middle', 'Pinky', 'Ring']) {
      out.set(`${side}Hand${finger}1`, vadd(P(`${side}Hand`), vscale(handDir, idxLen)));
      for (let k = 1; k <= 3; k++) {
        out.set(`${side}Hand${finger}${k + 1}`,
          vadd(P(`${side}Hand${finger}${k}`), vscale(idxDir, idxLen)));
      }
    }
    for (let k = 1; k <= 3; k++) {
      out.set(`${side}HandThumb${k + 1}`,
        vadd(P(`${side}HandThumb${k}`), vscale(thumbDir, thumbLen)));
    }
    out.set(`${side}Toe_End`, vadd(P(`${side}ToeBase`), [0, 0, toeLen]));
  }
  const headLen = vlen(seg('Neck1', 'Head')) || 0.05;
  out.set('HeadTop_End', vadd(P('Head'), [0, headLen, 0]));
  // --- Lỗi 3 (Fix2): Mixamo Spine KHÔNG được trùng Hips. ---
  // Map 1:1 cũ: Spine = CMU LowerBack = đúng vị trí Hips (LowerBack trùng
  // Hips cả trong template CMU thật) -> OFFSET Hips>Spine = 0, sai template
  // Mixamo thật (Primary_Melee-mixamo.bvh: Hips>Spine 0,078 m; Tripo GLB:
  // 0,012 m — đều khác 0). Chia đều đoạn Hips→Spine2(CMU Spine1) thành 3
  // đoạn cho Spine/Spine1/Spine2: tổng chiều dài thân giữ nguyên, Neck
  // (con của Spine2) giữ đúng vị trí CMU Neck. Chỉ đổi rest position —
  // rotations map 1:1 như cũ nên FK của Neck/đầu không đổi.
  {
    const hipsPos = out.get('Hips') || [0, 0, 0];
    const topPos = out.get('Spine2') || hipsPos;
    const total = vsub(topPos, hipsPos);
    if (vlen(total) > 1e-6) {
      out.set('Spine', vadd(hipsPos, vscale(total, 1 / 3)));
      out.set('Spine1', vadd(hipsPos, vscale(total, 2 / 3)));
    }
  }
  const joints = MIXAMO65_JOINT_ORDER.map((name) => ({
    name: MIXAMO_PREFIX + name,
    parent: MIXAMO65_PARENT[name] ? MIXAMO_PREFIX + MIXAMO65_PARENT[name] : null,
    position: out.get(name) || [0, 0, 0],
  }));
  return { joints, mapRows: cmuToMixamoMapRows() };
}

// Frames for the Mixamo BVH/FBX: same root trajectory, rotations mapped
// through CMU_TO_MIXAMO65, rest joints [0,0,0]. Input rotations are Euler
// XYZ degrees (the solveClip contract).
// Lỗi 3: áp fixTemplateRestOffsets() trước khi dựng khớp (idempotent —
// trang đã sửa ở stepSolve thì gọi lại không đổi gì), để BVH/FBX Mixamo
// luôn có OFFSET cánh tay/đùi đúng template dù caller quên sửa.
export function solvedToMixamo65Frames(solved) {
  if (!solved || !Array.isArray(solved.frames)) {
    throw new Error('solvedToMixamo65Frames: cần solved clip có frames');
  }
  solved = fixTemplateRestOffsets(solved).solved;
  const frames = solved.frames.map((f) => {
    const rotations = {};
    for (const [cmu, mix] of Object.entries(CMU_TO_MIXAMO65)) {
      rotations[MIXAMO_PREFIX + mix] = [...(f.rotations[cmu] || [0, 0, 0])];
    }
    for (const rest of MIXAMO65_REST_JOINTS) rotations[MIXAMO_PREFIX + rest] = [0, 0, 0];
    return { time: f.time, rootPos: [...f.rootPos], rotations };
  });
  return { frames, joints: buildMixamo65Joints(solved).joints };
}

// ---------- Lỗi 3 (Fix2): rest OFFSET theo template CMU thật + root XZ ----------
// Gốc lỗi: jointPositions() (video-to-bvh-solve.js) map LeftUpLeg về đúng
// landmark hông và LeftArm về đúng landmark vai, nên lens của 2 đoạn
// LHipJoint>LeftUpLeg và LeftShoulder>LeftArm = 0 -> OFFSET 0 trong BVH.
// File CMU thật (cmu-mocap-full/data/001/01_01.bvh — kiểm trên 6 file, cùng
// 1 skeleton nên tỉ lệ giống hệt nhau) KHÔNG có 2 đoạn 0 này:
//   LHipJoint>LeftUpLeg 2,40 | LeftUpLeg>LeftLeg 7,16  -> tỉ lệ 0,251
//   LeftShoulder>LeftArm 3,58 | LeftArm>LeftForeArm 4,98 -> tỉ lệ 0,418
// (đơn vị CMU ~×20 so với mét; chỉ tỉ lệ mới dùng được.)
// Sửa: đặt khớp trung gian vào đúng tỉ lệ template trên đoạn thẳng
// hip->knee / shoulder->elbow của T-pose (tổng độ dài giữ nguyên).
// FK GIỮ NGUYÊN CHÍNH XÁC vì local(LeftUpLeg) = local(LeftArm) = identity
// trong solveFrame (worldR[upJ] = worldR[hipJ], worldR[armJ] = worldR[shJ]):
// pos(knee) = hip + W(hipJ)*(off1+off2) với off1+off2 = off cũ, dù tách.
// Các OFFSET 0 còn lại là ĐÚNG template CMU thật (khớp trùng vị trí):
// Hips>LHipJoint, Hips>RHipJoint, Hips>LowerBack, Spine1>Neck,
// Spine1>LeftShoulder, Spine1>RightShoulder, Hand>FingerBase, FingerBase>
// Thumb — xem CMU_ZERO_GENUINE. Root Hips không tính (OFFSET của root là
// vị trí tuyệt đối, không phải đoạn xương).
export const CMU_TEMPLATE_SPLIT = { thigh: 0.251, upperArm: 0.418 };
export const CMU_ZERO_GENUINE = new Set([
  'Hips>LHipJoint', 'Hips>RHipJoint', 'Hips>LowerBack',
  'Spine1>Neck', 'Spine1>LeftShoulder', 'Spine1>RightShoulder',
  'LeftHand>LeftFingerBase', 'RightHand>RightFingerBase',
  'LeftFingerBase>LThumb', 'RightFingerBase>RThumb',
]);

export function countZeroOffsets(joints) {
  const posOf = new Map((joints || []).map((j) => [j.name, j.position]));
  const out = { zero: [], zeroGenuine: [], zeroWrong: [] };
  for (const j of joints || []) {
    if (!j || !j.parent || !posOf.has(j.parent)) continue;
    const p = posOf.get(j.parent), c = posOf.get(j.name);
    if (!p || !c) continue;
    const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    if (d < 1e-9) {
      const key = `${j.parent}>${j.name}`;
      out.zero.push(key);
      if (CMU_ZERO_GENUINE.has(key)) out.zeroGenuine.push(key);
      else out.zeroWrong.push(key);
    }
  }
  return out;
}

// Đặt LeftUpLeg/RightUpLeg và LeftArm/RightArm vào tỉ lệ template.
// Idempotent: khớp đã ở đúng tỉ lệ (±0,05) thì giữ nguyên.
export function fixTemplateRestOffsets(solved) {
  if (!solved || !Array.isArray(solved.joints)) {
    throw new Error('fixTemplateRestOffsets: cần solved clip có joints');
  }
  const posOf = new Map(solved.joints.map((j) => [j.name, [...j.position]]));
  const moved = [];
  const split = (parent, mid, end, ratio, label) => {
    const p = posOf.get(parent), m = posOf.get(mid), e = posOf.get(end);
    if (!p || !m || !e) return;
    const total = [e[0] - p[0], e[1] - p[1], e[2] - p[2]];
    const totalLen = Math.hypot(total[0], total[1], total[2]);
    if (totalLen < 1e-6) return;
    const curLen = Math.hypot(m[0] - p[0], m[1] - p[1], m[2] - p[2]);
    const curRatio = curLen / totalLen;
    if (Math.abs(curRatio - ratio) <= 0.05) return; // đã đúng tỉ lệ
    posOf.set(mid, [p[0] + total[0] * ratio, p[1] + total[1] * ratio, p[2] + total[2] * ratio]);
    moved.push({ joint: mid, label, fromRatio: Math.round(curRatio * 1000) / 1000, toRatio: ratio });
  };
  split('LHipJoint', 'LeftUpLeg', 'LeftLeg', CMU_TEMPLATE_SPLIT.thigh, 'thigh-L');
  split('RHipJoint', 'RightUpLeg', 'RightLeg', CMU_TEMPLATE_SPLIT.thigh, 'thigh-R');
  split('LeftShoulder', 'LeftArm', 'LeftForeArm', CMU_TEMPLATE_SPLIT.upperArm, 'upperArm-L');
  split('RightShoulder', 'RightArm', 'RightForeArm', CMU_TEMPLATE_SPLIT.upperArm, 'upperArm-R');
  const joints = solved.joints.map((j) => ({
    ...j, position: posOf.get(j.name) || j.position,
  }));
  const zeroAfter = countZeroOffsets(joints);
  return {
    solved: {
      ...solved, joints,
      stats: {
        ...(solved.stats || {}),
        restOffsetsFixed: { moved, zeroWrongAfter: zeroAfter.zeroWrong, zeroGenuineAfter: zeroAfter.zeroGenuine },
      },
    },
    moved, zeroAfter,
  };
}

// Root motion XZ từ landmark ẢNH (image, chuẩn hóa 0..1) — KHÔNG từ world
// landmarks: MediaPipe world landmarks lấy hông làm gốc nên hipsXZ của
// solveClip luôn ≈ 0 (đó là lý do BVH cũ root XZ = 0, nhân vật đi tại chỗ).
//   X(t): hông dịch ngang trong khung hình × tỉ lệ mét/pixel.
//     tỉ lệ = chiều cao ước lượng (m) / chiều cao pixel TRUNG VỊ cả clip
//     (trung vị để cúi/xoay không làm tỉ lệ nhảy).
//   Z(t) — ƯỚC LƯỢNG theo cỡ hình (zMode 'estimate', mặc định): người tiến
//     lại gần camera thì cao pixel tăng; D0 = khoảng cách camera ước lượng
//     từ tiêu cự giả định HFOV 60° (điện thoại thường 60–70°). Z(t) =
//     D0*(medH/H(t) − 1). Ghi rõ là ước lượng trong report/manifest;
//     zMode 'off' thì Z = 0 (chỉ X chắc chắn).
//   Y giữ nguyên rootPos Y của solveClip (từ mắt cá). X/Z làm mượt SG7.
// landmarkFrames: [{time, image: [{x, y, ...} x33]}]; videoWidth/Height px.
export function applyImageRootMotion(solved, landmarkFrames, opts = {}) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('applyImageRootMotion: cần solved clip có frames');
  }
  const { videoWidth, videoHeight, heightM, zMode = 'estimate', hfovDeg = 60 } = opts;
  if (!(videoWidth > 0) || !(videoHeight > 0)) {
    throw new Error('applyImageRootMotion: cần videoWidth/videoHeight (px) của video gốc');
  }
  if (!(heightM > 0)) {
    throw new Error('applyImageRootMotion: cần heightM (chiều cao ước lượng, m) — lấy từ solved.stats.estimated_height_m');
  }
  if (!Array.isArray(landmarkFrames) || landmarkFrames.length < 8) {
    throw new Error('applyImageRootMotion: cần ít nhất 8 frame landmark có image');
  }
  const hipImg = (f) => {
    const im = f && f.image;
    if (!Array.isArray(im) || im.length < 33 || !im[23] || !im[24]) return null;
    return [(im[23].x + im[24].x) / 2, (im[23].y + im[24].y) / 2];
  };
  const pixHeight = (f) => {
    const im = f && f.image;
    if (!Array.isArray(im) || im.length < 33 || !im[0] || !im[27] || !im[28]) return null;
    const ankleY = (im[27].y + im[28].y) / 2;
    const h = Math.abs(im[0].y - ankleY) * videoHeight;
    return h > 10 ? h : null;
  };
  const hs = landmarkFrames.map(pixHeight).filter((v) => v != null);
  if (hs.length < 8) {
    throw new Error('applyImageRootMotion: quá ít frame có đủ landmark ảnh (mũi + 2 mắt cá) để đo cỡ hình');
  }
  const sorted = [...hs].sort((a, b) => a - b);
  const medH = sorted[Math.floor(sorted.length / 2)];
  const scale = heightM / medH; // m / px
  const n = Math.min(solved.frames.length, landmarkFrames.length);
  const hips0 = hipImg(landmarkFrames[0]);
  if (!hips0) throw new Error('applyImageRootMotion: frame đầu thiếu landmark hông (ảnh)');
  const focalPx = videoWidth / (2 * Math.tan(((hfovDeg * Math.PI) / 180) / 2));
  const cameraDistanceM = (focalPx * heightM) / medH;
  const rawX = [], rawZ = [];
  for (let i = 0; i < n; i++) {
    const h = hipImg(landmarkFrames[i]);
    if (!h) { rawX.push(rawX.length ? rawX[rawX.length - 1] : 0); rawZ.push(rawZ.length ? rawZ[rawZ.length - 1] : 0); continue; }
    // Dấu X: image x tăng sang phải ảnh = world +X (vai trái subject ở
    // +X trong quy ước solve — syntheticTPoseLandmarks lm[11] x=+0,21),
    // nên không đảo dấu.
    rawX.push((h[0] - hips0[0]) * videoWidth * scale);
    if (zMode === 'estimate') {
      const ph = pixHeight(landmarkFrames[i]);
      const r = ph ? medH / ph : 1;
      // Tiến về camera (cao pixel tăng, r < 1) = +Z (nhân vật quay mặt +Z,
      // mũi chân/bàn chân nghỉ hướng +Z — xem REST_DIR trong solve).
      rawZ.push(Math.max(-2, Math.min(2, cameraDistanceM * (1 - r))));
    } else rawZ.push(0);
  }
  const SG7 = [-2, 3, 6, 7, 6, 3, -2];
  const sg7 = (vals) => {
    const out = [...vals];
    for (let i = 3; i < vals.length - 3; i++) {
      let s = 0;
      for (let k = 0; k < 7; k++) s += SG7[k] * vals[i - 3 + k];
      out[i] = s / 21;
    }
    return out;
  };
  const smX = sg7(rawX), smZ = sg7(rawZ);
  const frames = solved.frames.map((f, i) => ({
    ...f,
    rootPos: i < n ? [smX[i], f.rootPos[1], smZ[i]] : [...f.rootPos],
    rotations: f.rotations,
  }));
  const report = {
    xRangeM: [Math.round(Math.min(...smX) * 1000) / 1000, Math.round(Math.max(...smX) * 1000) / 1000],
    zRangeM: [Math.round(Math.min(...smZ) * 1000) / 1000, Math.round(Math.max(...smZ) * 1000) / 1000],
    zEstimated: zMode === 'estimate',
    zNote: zMode === 'estimate'
      ? `Z ước lượng theo cỡ hình, giả định HFOV ${hfovDeg}° (D0 ≈ ${Math.round(cameraDistanceM * 100) / 100} m) — không phải đo depth thật.`
      : 'Z = 0 (zMode off — chỉ X từ ảnh là chắc chắn).',
    cameraDistanceM: Math.round(cameraDistanceM * 100) / 100,
    medianPixelHeightPx: Math.round(medH * 10) / 10,
    scaleMPerPx: Math.round(scale * 100000) / 100000,
    framesUsed: n,
  };
  return {
    solved: { ...solved, frames, stats: { ...(solved.stats || {}), rootMotion: report } },
    report,
  };
}
// ---------- CMU 31 -> UniRig 34 map (ĐỘI 3, 2026-12-03) ----------
// Preset MOCAP_PRESETS "cmu31-unirig34" (js/fbx-retarget-app.js:410-448),
// 28 cặp map + 3 null (LHipJoint, RHipJoint, Neck1 — giống Mixamo).
// Parent chain bone_0..bone_33 ĐO THẬT từ GLB v9
// (~/workspace/UniRig/results/mixamo_new_run_fixed_v9/
//  nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb — 34 skin joints):
//   bone_0 root, con: bone_1 (spine), bone_26 (chân A), bone_30 (chân B);
//   bone_3 con: bone_4 (cổ), bone_6 (tay A), bone_16 (tay B);
//   bone_9 con: bone_10 (ngón trỏ A), bone_13 (ngón cái A) — bên B tương tự.
// TRÁI/PHẢI CHƯA KHẲNG ĐỊNH: GLB không ghi hướng mặt nhân vật nên bên A
// (x+, bone_6..15) / bên B (x−, bone_16..25) chưa biết bên nào là trái —
// preset ghi A = Left, B = Right (như fbx-retarget-app), trang có nút
// "Đổi bên trái/phải" (swapSides) để đảo khi kiểm bằng mắt thấy ngược.
// Kênh BVH UniRig: ZYX như BVH CMU nguồn (UniRig không có quy ước BVH
// riêng — ghi rõ trong manifest; khớp không map giữ xoay nghỉ).
export const CMU_TO_UNIRIG34 = {
  Hips: 'bone_0',
  LowerBack: 'bone_1', Spine: 'bone_2', Spine1: 'bone_3',
  Neck: 'bone_4', Head: 'bone_5',
  LeftShoulder: 'bone_6', LeftArm: 'bone_7',
  LeftForeArm: 'bone_8', LeftHand: 'bone_9',
  LeftFingerBase: 'bone_10', LeftHandIndex1: 'bone_11', LThumb: 'bone_13',
  RightShoulder: 'bone_16', RightArm: 'bone_17',
  RightForeArm: 'bone_18', RightHand: 'bone_19',
  RightFingerBase: 'bone_20', RightHandIndex1: 'bone_21', RThumb: 'bone_23',
  LeftUpLeg: 'bone_26', LeftLeg: 'bone_27',
  LeftFoot: 'bone_28', LeftToeBase: 'bone_29',
  RightUpLeg: 'bone_30', RightLeg: 'bone_31',
  RightFoot: 'bone_32', RightToeBase: 'bone_33',
};
export const CMU_UNIRIG34_UNMAPPED = ['LHipJoint', 'RHipJoint', 'Neck1'];
export const UNIRIG34_JOINT_ORDER = Array.from({ length: 34 }, (_, i) => `bone_${i}`);
export const UNIRIG34_PARENT = {
  bone_0: null,
  bone_1: 'bone_0', bone_2: 'bone_1', bone_3: 'bone_2',
  bone_4: 'bone_3', bone_5: 'bone_4',
  bone_6: 'bone_3', bone_7: 'bone_6', bone_8: 'bone_7', bone_9: 'bone_8',
  bone_10: 'bone_9', bone_11: 'bone_10', bone_12: 'bone_11',
  bone_13: 'bone_9', bone_14: 'bone_13', bone_15: 'bone_14',
  bone_16: 'bone_3', bone_17: 'bone_16', bone_18: 'bone_17', bone_19: 'bone_18',
  bone_20: 'bone_19', bone_21: 'bone_20', bone_22: 'bone_21',
  bone_23: 'bone_19', bone_24: 'bone_23', bone_25: 'bone_24',
  bone_26: 'bone_0', bone_27: 'bone_26', bone_28: 'bone_27', bone_29: 'bone_28',
  bone_30: 'bone_0', bone_31: 'bone_30', bone_32: 'bone_31', bone_33: 'bone_32',
};
// UniRig joints with no CMU source — they keep rest rotation (identity):
// đốt ngón trỏ thứ 3 + đốt ngón cái thứ 2/3, mỗi bên.
export const UNIRIG34_REST_JOINTS = ['bone_12', 'bone_14', 'bone_15', 'bone_22', 'bone_24', 'bone_25'];
// Bên A = bone_6..15 (x+), bên B = bone_16..25 (x−). Đổi bên: A ↔ B (+10 / −10).
export function swapUnirigSide(bone) {
  const m = /^bone_(\d+)$/.exec(String(bone || ''));
  if (!m) return bone;
  const n = Number(m[1]);
  if (n >= 6 && n <= 15) return `bone_${n + 10}`;
  if (n >= 16 && n <= 25) return `bone_${n - 10}`;
  return bone;
}
export function unirigMapFor({ swapSides = false } = {}) {
  if (!swapSides) return { ...CMU_TO_UNIRIG34 };
  return Object.fromEntries(Object.entries(CMU_TO_UNIRIG34)
    .map(([cmu, bone]) => [cmu, swapUnirigSide(bone)]));
}
function unirigSideOf(bone) {
  const m = /^bone_(\d+)$/.exec(String(bone || ''));
  if (!m) return null;
  const n = Number(m[1]);
  if (n >= 6 && n <= 15) return 'A';
  if (n >= 16 && n <= 25) return 'B';
  return null;
}
export function cmuToUnirig34MapRows({ swapSides = false } = {}) {
  const map = unirigMapFor({ swapSides });
  const rows = [];
  for (const [cmu, bone] of Object.entries(map)) {
    const side = unirigSideOf(bone);
    rows.push({
      cmu, unirig: bone, status: 'mapped', side,
      note: side ? `Bên ${side} (x${side === 'A' ? '+' : '−'}) — trái/phải chưa khẳng định, bấm "Đổi bên" nếu ngược.` : '',
    });
  }
  for (const cmu of CMU_UNIRIG34_UNMAPPED) {
    rows.push({
      cmu, unirig: null, status: 'no-pair', side: null,
      note: cmu === 'Neck1'
        ? 'CMU có 2 đốt cổ (Neck, Neck1), UniRig chỉ có 1 (bone_4) — bỏ qua Neck1.'
        : 'Khớp nối trung gian của CMU, không có xương tương đương trên UniRig — bỏ qua.',
    });
  }
  for (const bone of UNIRIG34_REST_JOINTS) {
    rows.push({
      cmu: null, unirig: bone, status: 'rest', side: unirigSideOf(bone),
      note: 'Không có dữ liệu CMU (đốt ngón trỏ thứ 3 / đốt ngón cái thứ 2–3) — giữ tư thế nghỉ, không copy xoay từ ngón khác.',
    });
  }
  return rows;
}

// Rest positions for the UniRig-34 skeleton, same rules as Mixamo-65:
// mapped joints reuse the solved clip's absolute rest positions; the 6
// rest joints continue the measured finger/thumb direction with the
// measured segment length (never copied from another finger).
export function buildUnirig34Joints(solved, { swapSides = false } = {}) {
  if (!solved || !Array.isArray(solved.joints)) {
    throw new Error('buildUnirig34Joints: cần solved clip (solveClip) có joints');
  }
  const map = unirigMapFor({ swapSides });
  const posOf = new Map(solved.joints.map((j) => [j.name, j.position]));
  const out = new Map();
  for (const [cmu, bone] of Object.entries(map)) {
    out.set(bone, [...(posOf.get(cmu) || [0, 0, 0])]);
  }
  for (const side of ['Left', 'Right']) {
    const fb = `${side}FingerBase`;
    const C = (n) => posOf.get(n) || [0, 0, 0];
    const cseg = (a, b) => vsub(C(b), C(a));
    const idxLen = vlen(cseg(fb, `${side}HandIndex1`)) || 0.05;
    const idxDir = vnorm(cseg(fb, `${side}HandIndex1`));
    const thumb = side === 'Left' ? 'LThumb' : 'RThumb';
    const thumbLen = vlen(cseg(fb, thumb)) || 0.05;
    const thumbDir = vnorm(cseg(fb, thumb));
    const idx1 = map[`${side}HandIndex1`];
    const thumb1 = map[thumb];
    const boneNum = (b) => Number(String(b).replace(/^bone_/, ''));
    // Đốt ngón trỏ thứ 3 = tiếp nối đốt 2 theo hướng + độ dài ngón trỏ đo được.
    out.set(`bone_${boneNum(idx1) + 1}`,
      vadd(out.get(idx1) || [0, 0, 0], vscale(idxDir, idxLen)));
    // Đốt ngón cái thứ 2/3 = tiếp nối theo hướng + độ dài ngón cái đo được.
    out.set(`bone_${boneNum(thumb1) + 1}`,
      vadd(out.get(thumb1) || [0, 0, 0], vscale(thumbDir, thumbLen)));
    out.set(`bone_${boneNum(thumb1) + 2}`,
      vadd(out.get(`bone_${boneNum(thumb1) + 1}`) || [0, 0, 0], vscale(thumbDir, thumbLen)));
  }
  const joints = UNIRIG34_JOINT_ORDER.map((name) => ({
    name,
    parent: UNIRIG34_PARENT[name],
    position: out.get(name) || [0, 0, 0],
  }));
  return { joints, mapRows: cmuToUnirig34MapRows({ swapSides }) };
}

// Frames for the UniRig BVH/FBX: same root trajectory, rotations mapped
// through CMU_TO_UNIRIG34 (or the side-swapped map), rest joints [0,0,0].
export function solvedToUnirig34Frames(solved, { swapSides = false } = {}) {
  if (!solved || !Array.isArray(solved.frames)) {
    throw new Error('solvedToUnirig34Frames: cần solved clip có frames');
  }
  const map = unirigMapFor({ swapSides });
  const frames = solved.frames.map((f) => {
    const rotations = {};
    for (const [cmu, bone] of Object.entries(map)) {
      rotations[bone] = [...(f.rotations[cmu] || [0, 0, 0])];
    }
    for (const rest of UNIRIG34_REST_JOINTS) rotations[rest] = [0, 0, 0];
    return { time: f.time, rootPos: [...f.rootPos], rotations };
  });
  return { frames, joints: buildUnirig34Joints(solved, { swapSides }).joints };
}


// ---------- BVH emitter with an explicit channel order ----------
// buildBVH (js/bvh-export.js) always writes Zrotation Xrotation Yrotation
// (ZXY). This emitter writes the order the caller asks for, so the CMU
// file can be ZYX like the real CMU files. Input rotations are Euler XYZ
// degrees (same contract as buildBVH); conversion goes through the
// quaternion, never by re-labelling raw values (the old bug, §2.2).
// unitScale multiplies positions only (rotations are unit-less):
//   'm' -> 1, 'cm' -> 100.
// Returns {text, frames, joints, channels, channelOrder, unitScale, root}.
export function buildBVHOrdered(joints, frames, opts = {}) {
  const channelOrder = opts.channelOrder === 'zxy' ? 'zxy' : 'zyx';
  const unitScale = opts.unit === 'cm' ? 100 : 1;
  if (!Array.isArray(joints) || !joints.length) {
    throw new Error('buildBVHOrdered: cần ít nhất 1 khớp (joints rỗng hoặc thiếu)');
  }
  let frameList = frames;
  let sampledDt = null;
  if (!Array.isArray(frameList) && frameList && Array.isArray(frameList.frames)) {
    sampledDt = frameList.dt;
    frameList = frameList.frames;
  }
  if (!Array.isArray(frameList) || !frameList.length) {
    throw new Error('buildBVHOrdered: frames rỗng hoặc thiếu — chưa có clip/frame nào để xuất');
  }
  const finitePos = (v) => (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;
  const dt = finitePos(opts.dt) ?? finitePos(opts.frameTime) ?? finitePos(sampledDt)
    ?? (finitePos(opts.fps) ? 1 / opts.fps : null)
    ?? finitePos(frameList.length > 1 ? (frameList[1].time - frameList[0].time) : null)
    ?? 1 / 24;
  const cleanName = (n) => String(n).replace(/\s+/g, '_') || 'Joint';
  const displayName = new Map();
  const usedDisplay = new Set();
  for (const j of joints) {
    if (!j || !j.name) continue;
    let d = cleanName(j.name);
    if (usedDisplay.has(d)) {
      let k = 2;
      while (usedDisplay.has(`${d}.${String(k).padStart(3, '0')}`)) k++;
      d = `${d}.${String(k).padStart(3, '0')}`;
    }
    usedDisplay.add(d);
    if (!displayName.has(j)) displayName.set(j, d);
  }
  const posOf = (j) => {
    const p = Array.isArray(j.position) ? j.position : null;
    return (p && p.length >= 3 && p.slice(0, 3).every((v) => typeof v === 'number' && isFinite(v)))
      ? [p[0], p[1], p[2]] : [0, 0, 0];
  };
  const byName = new Map();
  for (const j of joints) if (j && j.name && !byName.has(j.name)) byName.set(j.name, j);
  const children = new Map();
  for (const j of joints) {
    if (!j || !j.name) continue;
    if (j.parent && byName.has(j.parent) && j.parent !== j.name) {
      if (!children.has(j.parent)) children.set(j.parent, []);
      children.get(j.parent).push(j);
    }
  }
  const roots = joints.filter((j) => j && (!j.parent || !byName.has(j.parent) || j.parent === j.name));
  const root = roots[0];
  if (!root) throw new Error('buildBVHOrdered: no root joint');
  const fmt = (v) => (Math.round(v * 10000) / 10000).toFixed(4);
  const chanLine = channelOrder === 'zyx'
    ? 'Zrotation Yrotation Xrotation' : 'Zrotation Xrotation Yrotation';
  const orderAxes = channelOrder === 'zyx' ? ['z', 'y', 'x'] : ['z', 'x', 'y'];
  const lines = ['HIERARCHY'];
  const seen = new Set();
  const maxDepth = joints.length + 2;
  const emitJoint = (joint, depth, isRoot) => {
    if (!joint || seen.has(joint) || depth > maxDepth) return;
    seen.add(joint);
    const pad = '  '.repeat(depth);
    const jp = posOf(joint);
    const parent = joint.parent && byName.has(joint.parent) ? byName.get(joint.parent) : null;
    const off = parent
      ? [jp[0] - posOf(parent)[0], jp[1] - posOf(parent)[1], jp[2] - posOf(parent)[2]]
      : jp;
    lines.push(`${pad}${isRoot ? 'ROOT' : 'JOINT'} ${displayName.get(joint) || cleanName(joint.name)}`);
    lines.push(`${pad}{`);
    lines.push(`${pad}  OFFSET ${fmt(off[0] * unitScale)} ${fmt(off[1] * unitScale)} ${fmt(off[2] * unitScale)}`);
    lines.push(isRoot
      ? `${pad}  CHANNELS 6 Xposition Yposition Zposition ${chanLine}`
      : `${pad}  CHANNELS 3 ${chanLine}`);
    const kids = (children.get(joint.name) || []).filter((k) => k !== joint && !seen.has(k));
    for (const k of kids) emitJoint(k, depth + 1, false);
    if (!kids.length) {
      lines.push(`${pad}  End Site`);
      lines.push(`${pad}  {`);
      // (ĐỘI 3, mục 11: End Site cũng nhân unitScale — trước đây luôn 0,05
      // dù xuất cm, làm file cm không nhất quán về đơn vị.)
      lines.push(`${pad}    OFFSET 0.0000 ${(0.05 * unitScale).toFixed(4)} 0.0000`);
      lines.push(`${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  emitJoint(root, 0, true);
  lines.push('MOTION');
  lines.push(`Frames: ${frameList.length}`);
  lines.push(`Frame Time: ${dt.toFixed(6)}`);
  const order = [];
  const seenWalk = new Set();
  const walk = (j) => {
    if (!j || seenWalk.has(j)) return;
    seenWalk.add(j);
    order.push(j);
    for (const k of children.get(j.name) || []) walk(k);
  };
  walk(root);
  for (const fr of frameList) {
    const vals = [];
    const rp = (fr && Array.isArray(fr.rootPos) && fr.rootPos.length >= 3) ? fr.rootPos : [0, 0, 0];
    vals.push(fmt(rp[0] * unitScale), fmt(rp[1] * unitScale), fmt(rp[2] * unitScale));
    for (const j of order) {
      const r = (fr && fr.rotations && fr.rotations[j.name]) || [0, 0, 0];
      const q = eulerToQuatXYZ([r[0] || 0, r[1] || 0, r[2] || 0]);
      const e = quatToEulerOrdered(q, orderAxes);
      // Slots are written in the declared channel order: ZYX -> z,y,x;
      // ZXY -> z,x,y.
      if (channelOrder === 'zyx') vals.push(fmt(e.z), fmt(e.y), fmt(e.x));
      else vals.push(fmt(e.z), fmt(e.x), fmt(e.y));
    }
    lines.push(vals.join(' '));
  }
  const channels = 6 + (order.length - 1) * 3;
  return {
    text: lines.join('\n') + '\n', frames: frameList.length, joints: order.length,
    channels, channelOrder, unitScale, root: root.name,
  };
}

// CMU export of a solved clip: 31 joints, ZYX channels, fps from the
// clip itself (resample FIRST with resampleSolved if 120 fps is wanted).
// Lỗi 3: áp fixTemplateRestOffsets() trước khi xuất (idempotent).
export function solvedToBVHCMU(solved, { unit = 'm' } = {}) {
  if (!solved || !Array.isArray(solved.joints) || !Array.isArray(solved.frames)) {
    throw new Error('solvedToBVHCMU: cần solved clip (joints + frames)');
  }
  solved = fixTemplateRestOffsets(solved).solved;
  return buildBVHOrdered(solved.joints, solved.frames, { channelOrder: 'zyx', unit });
}

// UniRig export of a solved clip: 34 bones bone_0..bone_33, ZYX channels
// (same as the CMU source — UniRig has no native BVH convention),
// fps from the clip itself. swapSides mirrors the A/B side mapping.
export function solvedToBVHUnirig34(solved, { unit = 'm', swapSides = false } = {}) {
  if (!solved || !Array.isArray(solved.joints) || !Array.isArray(solved.frames)) {
    throw new Error('solvedToBVHUnirig34: cần solved clip (joints + frames)');
  }
  const uni = solvedToUnirig34Frames(solved, { swapSides });
  return buildBVHOrdered(uni.joints, uni.frames, { channelOrder: 'zyx', unit });
}

// ---------- resample (target fps) ----------
// Slerp on local quats + linear root position. The result is labelled
// resampled — new frames are interpolation, not new measurements.
// Audit/stats from the source clip do NOT carry over (frame indices
// change); the caller re-runs auditFromFK + meanAbsAngularStep.
export function resampleSolved(solved, targetFps) {
  if (!solved || !Array.isArray(solved.frames) || solved.frames.length < 2) {
    throw new Error('resampleSolved: cần solved clip có ít nhất 2 frame');
  }
  if (!(targetFps > 0)) throw new Error('resampleSolved: fps đích phải > 0');
  const srcFps = solved.fps || 24;
  if (Math.abs(targetFps - srcFps) < 1e-9) return { ...solved, resampled: false };
  const duration = solved.duration ?? solved.frames[solved.frames.length - 1].time;
  const n = Math.max(2, Math.round(duration * targetFps) + 1);
  const joints = solved.joints.map((j) => j.name);
  const srcQuats = {};
  for (const j of joints) {
    srcQuats[j] = solved.frames.map((f) => eulerToQuatXYZ(f.rotations[j] || [0, 0, 0]));
  }
  const sample = (t) => {
    const pos = Math.max(0, Math.min(solved.frames.length - 1, t * srcFps));
    const f0 = Math.floor(pos);
    const f1 = Math.min(solved.frames.length - 1, f0 + 1);
    const u = pos - f0;
    const rotations = {};
    for (const j of joints) {
      const q = u === 0 ? srcQuats[j][f0] : quatSlerp(srcQuats[j][f0], srcQuats[j][f1], u);
      rotations[j] = quatToEulerXYZ(q);
    }
    const rp0 = solved.frames[f0].rootPos, rp1 = solved.frames[f1].rootPos;
    const rootPos = [0, 1, 2].map((a) => rp0[a] + (rp1[a] - rp0[a]) * u);
    return { rotations, rootPos };
  };
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = i / targetFps;
    const s = sample(t);
    frames.push({ time: t, rootPos: s.rootPos, rotations: s.rotations });
  }
  return {
    name: solved.name, fps: targetFps, duration,
    frames, joints: solved.joints,
    audit: null,
    stats: {
      ...(solved.stats || {}),
      resampled: true, resampledFromFps: srcFps, resampledToFps: targetFps,
      resampledNote: `Nội suy ${srcFps} -> ${targetFps} fps (slerp quaternion + tuyến tính root) — frame mới là nội suy, không phải dữ liệu đo mới.`,
    },
  };
}

// ---------- smooth on quaternions (SG7, sign-continuous) ----------
// Never SG7 on Euler (yaw-break smear, §2.4). Uses savgolSmoothQuats
// (js/videomocap-mixer.js:377). Root position: SG7 per axis on the raw
// values (same window). Returns a new solved object; audit is stale
// (caller re-runs auditFromFK).
export function smoothSolvedQuats(solved) {
  if (!solved || !Array.isArray(solved.frames) || solved.frames.length < 8) {
    throw new Error('smoothSolvedQuats: cần ít nhất 8 frame để làm mượt SG7');
  }
  const n = solved.frames.length;
  const frames = solved.frames.map((f) => ({
    time: f.time, rootPos: [...f.rootPos],
    rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
  }));
  for (const j of solved.joints.map((x) => x.name)) {
    const arr = new Float32Array(n * 4);
    solved.frames.forEach((f, i) => {
      const q = eulerToQuatXYZ(f.rotations[j] || [0, 0, 0]);
      arr[i * 4] = q[0]; arr[i * 4 + 1] = q[1]; arr[i * 4 + 2] = q[2]; arr[i * 4 + 3] = q[3];
    });
    const sm = savgolSmoothQuats(arr, n);
    for (let i = 0; i < n; i++) {
      frames[i].rotations[j] = quatToEulerXYZ([sm[i * 4], sm[i * 4 + 1], sm[i * 4 + 2], sm[i * 4 + 3]]);
    }
  }
  // Root: SG7 per axis (window 7, poly 2 — same coefficients as solveClip).
  const SG7 = [-2, 3, 6, 7, 6, 3, -2];
  const sg7 = (vals) => {
    const out = [...vals];
    for (let i = 3; i < vals.length - 3; i++) {
      let s = 0;
      for (let k = 0; k < 7; k++) s += SG7[k] * vals[i - 3 + k];
      out[i] = s / 21;
    }
    return out;
  };
  for (let a = 0; a < 3; a++) {
    const sm = sg7(solved.frames.map((f) => f.rootPos[a]));
    for (let i = 0; i < n; i++) frames[i].rootPos[a] = sm[i];
  }
  return {
    ...solved, frames,
    audit: null,
    stats: { ...(solved.stats || {}), smoothedQuat: true },
  };
}

// ---------- fix isolated spikes (single-frame, from solved.audit.spikes) ----------
// A spike frame's joint quat is replaced by the slerp of its neighbours.
// Persistent flags are NOT touched (they are real motion, not glitches).
export function fixIsolatedSpikes(solved) {
  if (!solved || !Array.isArray(solved.frames)) {
    throw new Error('fixIsolatedSpikes: cần solved clip có frames');
  }
  const spikes = (solved.audit && solved.audit.spikes) || [];
  const n = solved.frames.length;
  const frames = solved.frames.map((f) => ({
    time: f.time, rootPos: [...f.rootPos],
    rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
  }));
  let fixed = 0;
  const fixedList = [];
  for (const s of spikes) {
    const f = s.frame, j = s.joint;
    if (!Number.isInteger(f) || f <= 0 || f >= n - 1) continue;
    if (!frames[f] || !frames[f].rotations[j]) continue;
    const q0 = eulerToQuatXYZ(frames[f - 1].rotations[j]);
    const q1 = eulerToQuatXYZ(frames[f + 1].rotations[j]);
    frames[f].rotations[j] = quatToEulerXYZ(quatSlerp(q0, q1, 0.5));
    fixed++;
    fixedList.push({ frame: f, joint: j, deg_per_sec: s.deg_per_sec });
  }
  return {
    solved: { ...solved, frames, audit: null, stats: { ...(solved.stats || {}), spikesFixed: fixed } },
    fixed, fixedList,
  };
}

// ---------- trim (cut a time range) ----------
// Slice frames to [startSec, endSec], rebase times to 0. Audit flags are
// filtered to the kept range and re-indexed; spikes are dropped (caller
// re-runs the checks if it needs fresh spikes).
export function trimSolved(solved, startSec, endSec) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('trimSolved: cần solved clip có frames');
  }
  const t0 = Math.max(0, startSec || 0);
  const t1 = Math.min(solved.duration ?? Infinity, endSec == null ? Infinity : endSec);
  if (!(t1 > t0)) throw new Error('trimSolved: khoảng cắt không hợp lệ (cần end > start)');
  const kept = [];
  const indexMap = new Map();
  solved.frames.forEach((f, i) => {
    if (f.time >= t0 - 1e-9 && f.time <= t1 + 1e-9) { indexMap.set(i, kept.length); kept.push(f); }
  });
  if (kept.length < 2) throw new Error('trimSolved: khoảng cắt còn dưới 2 frame');
  const frames = kept.map((f) => ({
    time: f.time - kept[0].time,
    rootPos: [...f.rootPos],
    rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
  }));
  let audit = null;
  if (solved.audit) {
    const flags = (solved.audit.flags || [])
      .filter((fl) => indexMap.has(fl.frame))
      .map((fl) => ({ ...fl, frame: indexMap.get(fl.frame), time_s: Math.round((fl.time_s - t0) * 1000) / 1000 }));
    audit = { ...solved.audit, flags, flagCount: flags.length, spikes: [], spikeCount: 0 };
  }
  return {
    ...solved, frames, duration: frames[frames.length - 1].time, audit,
    stats: { ...(solved.stats || {}), trimmed: true, trimStartSec: t0, trimEndSec: t1 },
  };
}

// ---------- forward kinematics (world joint positions per frame) ----------
// Local quats are relative to the rest pose (same convention as
// exportSolvedGLB): child world pos = parent world pos +
// parentWorldQuat * (restPos[child] - restPos[parent]).
export function fkJointPositions(solved, frameIndex) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames[frameIndex]) {
    throw new Error('fkJointPositions: frame không tồn tại');
  }
  const fr = solved.frames[frameIndex];
  const rest = new Map(solved.joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(solved.joints.map((j) => [j.name, j.parent]));
  const pos = new Map();
  const quat = new Map();
  const visit = (name) => {
    if (pos.has(name)) return;
    const parent = parentOf.get(name);
    const localQ = eulerToQuatXYZ(fr.rotations[name] || [0, 0, 0]);
    if (!parent) {
      pos.set(name, [...fr.rootPos]);
      quat.set(name, localQ);
      return;
    }
    visit(parent);
    const off = vsub(rest.get(name) || [0, 0, 0], rest.get(parent) || [0, 0, 0]);
    pos.set(name, vadd(pos.get(parent), quatApply(quat.get(parent), off)));
    quat.set(name, quatNormalize(quatMultiply(quat.get(parent), localQ)));
  };
  for (const j of solved.joints) visit(j.name);
  return Object.fromEntries(pos);
}

// ---------- joint-angle audit from FK positions (re-audit after a fix) ----------
// Same LIMITS and same angle definitions as solveClip.auditAngles, but
// measured on FK joint positions instead of landmarks (no nose/ears in
// the solved skeleton — shoulder/hip angles use the torso axis, which
// only needs hips + shoulders). Returns {summary, flags, flagCount}
// in the solved.audit shape (no spikes).
export function auditFromFK(solved) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('auditFromFK: cần solved clip có frames');
  }
  const angleBetween = (a, b) => {
    const na = vlen(a), nb = vlen(b);
    if (na < 1e-9 || nb < 1e-9) return NaN;
    return Math.acos(Math.max(-1, Math.min(1,
      (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)))) * 180 / Math.PI;
  };
  const perFrame = solved.frames.map((_, fi) => {
    const p = fkJointPositions(solved, fi);
    const mid = (a, b) => [(p[a][0] + p[b][0]) / 2, (p[a][1] + p[b][1]) / 2, (p[a][2] + p[b][2]) / 2];
    const flex = (a, b, c) => 180 - angleBetween(vsub(p[a], p[b]), vsub(p[c], p[b]));
    const torsoUp = vsub(mid('LeftShoulder', 'RightShoulder'), mid('LHipJoint', 'RHipJoint'));
    return {
      elbow_L: flex('LeftShoulder', 'LeftForeArm', 'LeftHand'),
      elbow_R: flex('RightShoulder', 'RightForeArm', 'RightHand'),
      knee_L: flex('LHipJoint', 'LeftLeg', 'LeftFoot'),
      knee_R: flex('RHipJoint', 'RightLeg', 'RightFoot'),
      wrist_L: 180 - angleBetween(vsub(p.LeftForeArm, p.LeftHand), vsub(p.LeftFingerBase, p.LeftHand)),
      wrist_R: 180 - angleBetween(vsub(p.RightForeArm, p.RightHand), vsub(p.RightFingerBase, p.RightHand)),
      ankle_L: angleBetween(vsub(p.LeftLeg, p.LeftFoot), vsub(p.LeftToeBase, p.LeftFoot)),
      ankle_R: angleBetween(vsub(p.RightLeg, p.RightFoot), vsub(p.RightToeBase, p.RightFoot)),
      shoulder_L: angleBetween(vsub(p.LeftForeArm, p.LeftShoulder), torsoUp),
      shoulder_R: angleBetween(vsub(p.RightForeArm, p.RightShoulder), torsoUp),
      hip_L: angleBetween(vsub(p.LeftLeg, p.LHipJoint), torsoUp),
      hip_R: angleBetween(vsub(p.RightLeg, p.RHipJoint), torsoUp),
    };
  });
  const summary = {};
  const flags = [];
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    const vals = perFrame.map((a) => a[key]).filter((v) => Number.isFinite(v));
    summary[key] = {
      min: vals.length ? Math.round(Math.min(...vals) * 10) / 10 : null,
      max: vals.length ? Math.round(Math.max(...vals) * 10) / 10 : null,
      mean: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null,
    };
    perFrame.forEach((a, i) => {
      const v = a[key];
      if (Number.isFinite(v) && (v < lo || v > hi)) {
        flags.push({
          frame: i, time_s: Math.round(solved.frames[i].time * 1000) / 1000,
          joint: key, value_deg: Math.round(v * 10) / 10, limit: [lo, hi],
          targetJoint: FLAG_TARGET_JOINT[key] || null,
        });
      }
    });
  }
  return { summary, flags, flagCount: flags.length, source: 'fk' };
}

// Mean |angular step| per joint (deg/frame), same definition as solveClip.
export function meanAbsAngularStep(solved) {
  if (!solved || !Array.isArray(solved.frames) || solved.frames.length < 2) return null;
  const n = solved.frames.length;
  const jerk = {};
  for (const j of solved.joints.map((x) => x.name)) {
    const qs = solved.frames.map((f) => eulerToQuatXYZ(f.rotations[j] || [0, 0, 0]));
    let s = 0;
    for (let f = 1; f < n; f++) s += quatAngleDeg(qs[f], qs[f - 1]);
    jerk[j] = Math.round((s / (n - 1)) * 100) / 100;
  }
  const all = Object.values(jerk);
  return {
    perJoint: jerk,
    mean: Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100,
  };
}

// ---------- foot slide + limb travel (FK measurements) ----------
// Foot slide: ankle world Y, contact = within 3 cm of the clip's lowest
// ankle height; a contact RUN is >= 3 consecutive contact frames; slide
// of a run = max horizontal distance of the ankle from the run's first
// frame. (Same idea as rmFootSlide, but measured on the solved 31-joint
// FK instead of the procedural leg-track model — rmFootSlide only works
// on procClip {bone:'legL'} tracks.)
// Đo trượt chân từ mảng vị trí từng frame (Map hoặc object thường).
// Dùng chung cho cả clip nguồn (fkJointPositions) và clip đích
// (retargetWorlds) — KHÔNG dùng fkJointPositions cho clip đích vì nó
// cộng hiệu vị trí nghỉ theo world, sai khi rest rotation ≠ identity.
export function measureFootSlideFromPositions(allPos, footL, footR) {
  const get = (P, k) => (P instanceof Map ? P.get(k) : P[k]);
  const out = {};
  for (const foot of [footL, footR]) {
    const positions = allPos.map((P) => get(P, foot));
    const ys = positions.map((p) => p[1]);
    const minY = Math.min(...ys);
    const contact = ys.map((y) => y <= minY + 0.03);
    const runs = [];
    let run = [];
    contact.forEach((c, i) => {
      if (c) run.push(i);
      else { if (run.length >= 3) runs.push(run); run = []; }
    });
    if (run.length >= 3) runs.push(run);
    const slides = runs.map((r) => {
      const p0 = positions[r[0]];
      let m = 0;
      for (const i of r) {
        m = Math.max(m, Math.hypot(positions[i][0] - p0[0], positions[i][2] - p0[2]));
      }
      return m;
    });
    out[foot] = {
      minAnkleHeightM: Math.round(minY * 1000) / 1000,
      contactFrames: contact.filter(Boolean).length,
      runs: runs.length,
      maxSlideMm: slides.length ? Math.round(Math.max(...slides) * 1000) : 0,
      meanSlideMm: slides.length
        ? Math.round((slides.reduce((a, b) => a + b, 0) / slides.length) * 1000) : 0,
    };
  }
  return out;
}

export function measureFootSlide(solved, { prefix = '' } = {}) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('measureFootSlide: cần solved clip có frames');
  }
  const allPos = solved.frames.map((_, fi) => fkJointPositions(solved, fi));
  return measureFootSlideFromPositions(allPos, `${prefix}LeftFoot`, `${prefix}RightFoot`);
}

// ---------- Lỗi 5 (Fix2): khóa chân IK + gỡ xuyên tay/thân ----------
// Khóa chân cũ (rmApplyFootLock) chỉ làm việc trên clip procedural
// (track chân sine) — không áp được clip solve 31 khớp. Hai hàm dưới làm
// việc TRỰC TIẾP trên solved clip (FK + local quat), dùng chung 1 bộ giải
// IK 2 xương (hip->knee->ankle, shoulder->elbow->wrist).
//
// Quy ước chuỗi (sau fix Lỗi 3, khớp trung gian giữ local identity):
//   chân: rootJ=LHipJoint/RHipJoint, midJ=LeftUpLeg/RightUpLeg,
//         endJ=LeftLeg/RightLeg, tipJ=LeftFoot/RightFoot
//   tay:  rootJ=LeftShoulder/RightShoulder, midJ=LeftArm/RightArm,
//         endJ=LeftForeArm/RightForeArm, tipJ=LeftHand/RightHand
// IK đặt W(rootJ) và W(midJ) cùng hướng đoạn 1 theo midDir (local(midJ)
// giữ identity như solve gốc), W(endJ) hướng đoạn 2 theo endDir.
// Pole (mặt phẳng gập) giữ theo vị trí khớp giữa hiện tại — gối/khuỷu
// không đổi chiều gập đột ngột.
export function fkWorldQuats(joints, frame) {
  const fr = frame;
  const rest = new Map(joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(joints.map((j) => [j.name, j.parent]));
  const pos = new Map();
  const world = new Map();
  const local = new Map();
  const visit = (name) => {
    if (pos.has(name)) return;
    const parent = parentOf.get(name);
    const lq = eulerToQuatXYZ(fr.rotations[name] || [0, 0, 0]);
    local.set(name, lq);
    if (!parent) {
      pos.set(name, [...fr.rootPos]);
      world.set(name, lq);
      return;
    }
    visit(parent);
    const off = vsub(rest.get(name) || [0, 0, 0], rest.get(parent) || [0, 0, 0]);
    pos.set(name, vadd(pos.get(parent), quatApply(world.get(parent), off)));
    world.set(name, quatNormalize(quatMultiply(world.get(parent), lq)));
  };
  for (const j of joints) visit(j.name);
  return { pos, world, local };
}

function firstChildDir(solved, joint) {
  const rest = new Map(solved.joints.map((j) => [j.name, j.position]));
  const child = solved.joints.find((j) => j.parent === joint);
  if (!child) return null;
  const d = vsub(rest.get(child.name) || [0, 0, 0], rest.get(joint) || [0, 0, 0]);
  const l = vlen(d);
  return l < 1e-9 ? null : vscale(d, 1 / l);
}

// Giải IK 2 xương: trả {midDir, endDir} (hướng thế giới của 2 đoạn).
// rootPos/midPos/tipPos: vị trí FK hiện tại; target: vị trí đích của tip.
// L1, L2: độ dài nghỉ của 2 đoạn.
function solveTwoBoneIK(rootPos, midPos, tipPos, target, L1, L2) {
  const toTarget = vsub(target, rootPos);
  const dOrig = vlen(toTarget);
  const dMax = L1 + L2 - 0.001, dMin = Math.abs(L1 - L2) + 0.001;
  const reachable = dOrig >= dMin && dOrig <= dMax;
  const d = Math.max(dMin, Math.min(dMax, dOrig));
  // dir PHẢI là vector đơn vị (bug cũ: vscale(toTarget, clamped/d) cho
  // |dir| = d ≠ 1, làm pole không vuông góc và midDir sai hướng).
  const dir = dOrig < 1e-9 ? [0, -1, 0] : vscale(toTarget, 1 / dOrig);
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  // Pole: thành phần của (mid - root) vuông góc với dir; fallback: trục Y.
  let pole = vsub(midPos, rootPos);
  pole = vsub(pole, vscale(dir, pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2]));
  if (vlen(pole) < 1e-6) {
    pole = vsub([0, 1, 0], vscale(dir, dir[1]));
    if (vlen(pole) < 1e-6) pole = vsub([0, 0, 1], vscale(dir, dir[2]));
  }
  pole = vnorm(pole);
  const midDir = vnorm(vadd(vscale(dir, cosA), vscale(pole, sinA)));
  const midPosNew = vadd(rootPos, vscale(midDir, L1));
  const endDir = vnorm(vsub(target, midPosNew));
  return { midDir, endDir, reachable };
}

// Áp IK cho 1 chuỗi trong 1 frame. localQuats: Map(name->quat) sẽ bị sửa
// tại chỗ (đã là bản copy của frame). weight 0..1 (slerp về nghiệm IK).
export function applyChainIK(solved, fk, localQuats, chain, target, weight) {
  const { rootJ, midJ, endJ, tipJ } = chain;
  const rest = new Map(solved.joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(solved.joints.map((j) => [j.name, j.parent]));
  const segLen = (a, b) => vlen(vsub(rest.get(b) || [0, 0, 0], rest.get(a) || [0, 0, 0]));
  const L1 = segLen(rootJ, endJ); // hip->knee / shoulder->elbow (nghỉ)
  const L2 = segLen(endJ, tipJ); // knee->ankle / elbow->wrist (nghỉ)
  if (L1 < 1e-6 || L2 < 1e-6) return false;
  const rootPos = fk.pos.get(rootJ);
  const { midDir, endDir } = solveTwoBoneIK(
    rootPos, fk.pos.get(endJ), fk.pos.get(tipJ), target, L1, L2);
  const alignTo = (joint, dir) => {
    const restDir = firstChildDir(solved, joint);
    if (!restDir) return fk.world.get(joint);
    const curDir = quatApply(fk.world.get(joint), restDir);
    return quatNormalize(quatMultiply(quatFromUnitVectors(curDir, dir), fk.world.get(joint)));
  };
  const wRootNew = alignTo(rootJ, midDir);
  const wMidNew = wRootNew; // local(midJ) giữ identity như solve gốc
  const wEndNew = alignTo(endJ, endDir);
  const parentW = (joint) => {
    const p = parentOf.get(joint);
    return p ? fk.world.get(p) : [0, 0, 0, 1];
  };
  // World của cha đã đổi khi sửa rootJ: tính local mới theo world mới.
  // parent(rootJ) = Hips (không đổi); parent(midJ) = rootJ (mới);
  // parent(endJ) = midJ (mới).
  const q = (wNew, wParent) => quatNormalize(quatMultiply(quatInverse(wParent), wNew));
  const lRootNew = q(wRootNew, parentW(rootJ));
  const lMidNew = q(wMidNew, wRootNew);
  const lEndNew = q(wEndNew, wMidNew);
  const blend = (oldQ, newQ) => (weight >= 1 ? newQ : quatSlerp(oldQ, newQ, weight));
  localQuats.set(rootJ, blend(localQuats.get(rootJ), lRootNew));
  localQuats.set(midJ, blend(localQuats.get(midJ), lMidNew));
  localQuats.set(endJ, blend(localQuats.get(endJ), lEndNew));
  return true;
}

// Chuỗi IK theo prefix tên xương ('' = clip CMU nguồn, 'mixamorig:' =
// clip đã retarget lên đích Mixamo/Tripo — cùng cấu trúc chuỗi).
const legChain = (prefix, side) => (side === 'Left'
  ? { rootJ: `${prefix}LHipJoint`, midJ: `${prefix}LeftUpLeg`, endJ: `${prefix}LeftLeg`, tipJ: `${prefix}LeftFoot` }
  : { rootJ: `${prefix}RHipJoint`, midJ: `${prefix}RightUpLeg`, endJ: `${prefix}RightLeg`, tipJ: `${prefix}RightFoot` });
const armChain = (prefix, side) => (side === 'Left'
  ? { rootJ: `${prefix}LeftShoulder`, midJ: `${prefix}LeftArm`, endJ: `${prefix}LeftForeArm`, tipJ: `${prefix}LeftHand` }
  : { rootJ: `${prefix}RightShoulder`, midJ: `${prefix}RightArm`, endJ: `${prefix}RightForeArm`, tipJ: `${prefix}RightHand` });

// Khóa chân IK cho clip solve 31 khớp: trong mỗi đoạn chạm đất (mắt cá
// trong 3 cm so với mắt cá thấp nhất clip, ≥ 3 frame liên tiếp — cùng
// định nghĩa với measureFootSlide), ghim mắt cá về vị trí (X, Z) lúc bắt
// đầu chạm đất + mặt đất Y = mắt cá thấp nhất clip. Trọng số IK tăng
// dần 3 frame đầu / giảm dần 3 frame cuối đoạn để không pop.
// Trả {solved, report:{before, after, runs, framesAdjusted}}.
export function lockFeetIK(solved, { groundY = null, prefix = '' } = {}) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('lockFeetIK: cần solved clip có frames');
  }
  const before = measureFootSlide(solved);
  const n = solved.frames.length;
  const positions = {};
  for (const foot of [`${prefix}LeftFoot`, `${prefix}RightFoot`]) {
    positions[foot] = solved.frames.map((_, fi) => fkJointPositions(solved, fi)[foot]);
  }
  const allY = [...positions[`${prefix}LeftFoot`], ...positions[`${prefix}RightFoot`]].map((p) => p[1]);
  const floorY = groundY != null ? groundY : Math.min(...allY);
  const frames = solved.frames.map((f) => ({
    time: f.time, rootPos: [...f.rootPos],
    rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
  }));
  let runsTotal = 0, framesAdjusted = 0;
  for (const foot of [`${prefix}LeftFoot`, `${prefix}RightFoot`]) {
    const pos = positions[foot];
    const ys = pos.map((p) => p[1]);
    const minY = Math.min(...ys);
    const contact = ys.map((y) => y <= minY + 0.03);
    const runs = [];
    let run = [];
    contact.forEach((c, i) => {
      if (c) run.push(i);
      else { if (run.length >= 3) runs.push(run); run = []; }
    });
    if (run.length >= 3) runs.push(run);
    runsTotal += runs.length;
    for (const r of runs) {
      // Neo theo mặt đất RIÊNG của chân này (minY của chân): 2 chân trong
      // clip nguồn có min khác nhau (L 0,011 m / R 0,077 m — do solve) nên
      // neo chung 1 mặt đất sẽ bắt chân R với quá tầm rồi chìm/không tới.
      const anchor = [pos[r[0]][0], minY, pos[r[0]][2]];
      for (let k = 0; k < r.length; k++) {
        const fi = r[k];
        const w = Math.min(1, (k + 1) / 3, (r.length - k) / 3);
        // Blend ĐÍCH (vị trí mắt cá), không blend quat: slerp quat ở
        // biên đoạn làm mắt cá võng xuống dưới cả 2 đầu (đo thật: frame
        // 64–65 chìm tới 0,031 m trong khi neo 0,077 m). IK với đích đã
        // blend thì mắt cá nằm đúng trên đoạn old→anchor, không võng.
        const oldAnkle = pos[fi];
        const blendedTarget = [
          oldAnkle[0] + (anchor[0] - oldAnkle[0]) * w,
          oldAnkle[1] + (anchor[1] - oldAnkle[1]) * w,
          oldAnkle[2] + (anchor[2] - oldAnkle[2]) * w,
        ];
        const localQuats = new Map(solved.joints.map((j) => [
          j.name, eulerToQuatXYZ(frames[fi].rotations[j.name] || [0, 0, 0]),
        ]));
        // FK theo local quats hiện tại của frame này (mỗi frame độc lập).
        const fkNow = fkWorldQuats(solved.joints, frames[fi]);
        const side = foot.endsWith('LeftFoot') ? 'Left' : 'Right';
        if (applyChainIK(solved, fkNow, localQuats, legChain(prefix, side), blendedTarget, 1)) {
          frames[fi].rotations = Object.fromEntries([...localQuats.entries()].map(([kk, qq]) => [kk, quatToEulerXYZ(qq)]));
          framesAdjusted++;
        }
      }
    }
  }
  const out = { ...solved, frames, audit: null, stats: { ...(solved.stats || {}), footLockIK: true } };
  const after = measureFootSlide(out);
  return {
    solved: out,
    report: { before, after, runs: runsTotal, framesAdjusted, floorY: Math.round(floorY * 1000) / 1000 },
  };
}

// ---------- đo / gỡ xuyên tay-thân (capsule thân, không cần mesh) ----------
// Thân = capsule trục Hips→Spine1 (FK), bán kính torsoRadiusM; cổ tay là
// hình cầu bán kính wristRadiusM. torsoRadiusM mặc định 0,12 m: nửa rộng
// thân người lớn ~0,15 m (vai 0,31 m) trừ độ sâu ngực ~0,10 m — lấy giữa;
// Tripo mesh đo thật: nửa rộng ngực 0,133 m ở y 0,6–0,7 m (quy theo tỉ lệ
// chiều cao về clip nguồn ≈ 0,12–0,15 m). Đây là proxy — kiểm cuối vẫn là
// nhóm Y của bộ test frozen trên GLB Tripo (đo mật độ đỉnh mesh thật).
export function measureHandBodyPenetration(solved, { torsoRadiusM = 0.12, wristRadiusM = 0.03, prefix = '' } = {}) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('measureHandBodyPenetration: cần solved clip có frames');
  }
  const R = torsoRadiusM + wristRadiusM;
  const perSide = {};
  let penFrames = 0, maxDepth = 0;
  const n = solved.frames.length;
  for (const hand of [`${prefix}LeftHand`, `${prefix}RightHand`]) {
    let frames = 0, sideMax = 0;
    for (let fi = 0; fi < n; fi++) {
      const p = fkJointPositions(solved, fi);
      const a = p[`${prefix}Hips`], b = p[`${prefix}Spine1`], w = p[hand];
      const ab = vsub(b, a);
      const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * ab[0] + (w[1] - a[1]) * ab[1] + (w[2] - a[2]) * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1)));
      const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
      const dist = Math.hypot(w[0] - closest[0], w[1] - closest[1], w[2] - closest[2]);
      const depth = R - dist;
      if (depth > 0) { frames++; sideMax = Math.max(sideMax, depth); maxDepth = Math.max(maxDepth, depth); }
    }
    perSide[hand] = { frames, pct: Math.round((frames / n) * 1000) / 10, maxDepthMm: Math.round(sideMax * 1000) };
  }
  const anyPen = new Set();
  for (let fi = 0; fi < n; fi++) {
    const p = fkJointPositions(solved, fi);
    const a = p[`${prefix}Hips`], b = p[`${prefix}Spine1`];
    for (const hand of [`${prefix}LeftHand`, `${prefix}RightHand`]) {
      const w = p[hand];
      const ab = vsub(b, a);
      const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * ab[0] + (w[1] - a[1]) * ab[1] + (w[2] - a[2]) * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1)));
      const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
      if (Math.hypot(w[0] - closest[0], w[1] - closest[1], w[2] - closest[2]) < R) { anyPen.add(fi); break; }
    }
  }
  penFrames = anyPen.size;
  return {
    framesPenetrated: penFrames, pctFrames: Math.round((penFrames / n) * 1000) / 10,
    maxDepthMm: Math.round(maxDepth * 1000), perSide, radiusM: R, totalFrames: n,
  };
}

// Đẩy cổ tay ra khỏi capsule thân theo pháp tuyến (hướng xuyên tâm), bằng
// IK 2 xương tay (shoulder->elbow->wrist), 2 lượt. Chỉ sửa frame có xuyên
// (depth > 0); độ đẩy = depth + 20 mm biên. Khớp khuỷu/vai sau sửa được
// kiểm lại bằng auditFromFK ở caller.
export function fixHandBodyPenetration(solved, opts = {}) {
  if (!solved || !Array.isArray(solved.frames) || !solved.frames.length) {
    throw new Error('fixHandBodyPenetration: cần solved clip có frames');
  }
  const { torsoRadiusM = 0.12, wristRadiusM = 0.03, marginM = 0.02, prefix = '' } = opts;
  const R = torsoRadiusM + wristRadiusM;
  const before = measureHandBodyPenetration(solved, { torsoRadiusM, wristRadiusM, prefix });
  let cur = solved;
  let framesAdjusted = 0;
  for (let pass = 0; pass < 2; pass++) {
    const frames = cur.frames.map((f) => ({
      time: f.time, rootPos: [...f.rootPos],
      rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
    }));
    let adjustedThisPass = 0;
    for (let fi = 0; fi < frames.length; fi++) {
      const p = fkJointPositions(cur, fi);
      const a = p[`${prefix}Hips`], b = p[`${prefix}Spine1`];
      const ab = vsub(b, a);
      const abLen2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
      for (const hand of [`${prefix}LeftHand`, `${prefix}RightHand`]) {
        const w = p[hand];
        const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * ab[0] + (w[1] - a[1]) * ab[1] + (w[2] - a[2]) * ab[2]) / abLen2));
        const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
        const radial = vsub(w, closest);
        const dist = vlen(radial);
        const depth = R - dist;
        if (depth <= 0 || dist < 1e-6) continue;
        const target = vadd(w, vscale(vnorm(radial), depth + marginM));
        const localQuats = new Map(cur.joints.map((j) => [
          j.name, eulerToQuatXYZ(frames[fi].rotations[j.name] || [0, 0, 0]),
        ]));
        const fkNow = fkWorldQuats(cur.joints, frames[fi]);
        const side = hand.endsWith('LeftHand') ? 'Left' : 'Right';
        if (applyChainIK(cur, fkNow, localQuats, armChain(prefix, side), target, 1)) {
          frames[fi].rotations = Object.fromEntries([...localQuats.entries()].map(([kk, qq]) => [kk, quatToEulerXYZ(qq)]));
          adjustedThisPass++;
        }
      }
    }
    framesAdjusted += adjustedThisPass;
    cur = { ...cur, frames, audit: null };
    if (!adjustedThisPass) break;
  }
  cur = { ...cur, stats: { ...(cur.stats || {}), handDepenetrated: true } };
  const after = measureHandBodyPenetration(cur, { torsoRadiusM, wristRadiusM, prefix });
  return { solved: cur, report: { before, after, framesAdjusted } };
}

// ---------- Lỗi 4 (Fix2): retarget khớp hướng (direction-match) ----------
// Vì sao v1/v2 xoắn: v1 copy góc local thô (T-pose -> A-pose sai khung);
// v2 (X_j = RW_parent^-1 * S_j * RW_j, "parent-before-child") giữ NGUYÊN
// xoay tương đối so với rest — tức là giữ góc KHỚP, nhưng hướng xương thế
// giới lệch đúng bằng hiệu rest T→A (~45° ở cánh tay + twist khung nghỉ
// của Tripo). Khuỷu đo từ hướng xương thế giới nên lật θ=-179°, cổ tay
// xoắn 161°, vai ROM 180°. Đo lại trên BVH nguồn: khuỷu KHÔNG hề lật
// (20–99°, bước góc TB 2,5°/frame) — lỗi do retarget, không phải do solve.
// Sửa tận gốc: khớp HƯỚNG XƯƠNG thế giới, twist tối thiểu quanh trục xương:
//   W^T_j = W^S_j * Align(d^T_j -> d^S_j)   (Align = quatFromUnitVectors)
//   X_j   = (W^T_parent)^-1 * W^T_j          (tính cha-trước-con-sau)
// với d^S/d^T = hướng đoạn xương nghỉ (con − khớp, chuẩn hóa) của nguồn /
// đích. Khi đó W^T_j * d^T_j = W^S_j * d^S_j: xương đích chỉ đúng hướng
// xương nguồn — góc khuỷu/gối giữ đúng góc nguồn, twist quanh trục xương
// về tối thiểu (Align là cung ngắn nhất). Hướng lòng bàn tay không được
// giữ (đánh đổi có chủ ý: xoắn cổ tay 161° tệ hơn lòng bàn tay lệch).
// Hips (root, nhiều con) giữ nguyên hướng thế giới nguồn (A = identity);
// các con của nó vẫn khớp hướng riêng nhờ W^T của chính chúng.
// Co giãn: chỉ tỉ lệ xương mới đổi — góc không copy thô; root translation
// nhân rootScale = chiều cao hông đích / chiều cao hông nguồn frame 0
// (Tripo 0,30994 m / BVH frame 0). Độ dài xương đích KHÔNG ép theo nguồn:
// hướng khớp, vị trí khớp tự theo xương đích.
// Cần OFFSET nguồn khác 0 (fix Lỗi 3) — khớp UpLeg/Arm trùng vị trí thì
// d^S không định nghĩa được, retarget rơi về identity cho đoạn đó.

// Đọc rest của đích từ GLB JSON (nodes): [{name, parent, translation}].
// parent = tên node cha (null nếu cha không phải xương / là Armature).
export function targetRestFromGLBNodes(nodes) {
  if (!Array.isArray(nodes) || !nodes.length) {
    throw new Error('targetRestFromGLBNodes: cần mảng nodes của GLB JSON');
  }
  const byIndex = new Map(nodes.map((n, i) => [i, n]));
  const parentOf = new Map();
  nodes.forEach((n, i) => {
    for (const c of n.children || []) parentOf.set(c, i);
  });
  const joints = nodes
    .map((n, i) => {
      if (!n || typeof n.name !== 'string' || !n.name.startsWith('mixamorig:')) return null;
      const pIdx = parentOf.get(i);
      const pName = pIdx != null && byIndex.get(pIdx) && byIndex.get(pIdx).name
        && byIndex.get(pIdx).name.startsWith('mixamorig:') ? byIndex.get(pIdx).name : null;
      return { name: n.name, parent: pName, translation: [...(n.translation || [0, 0, 0])],
               rotation: [...(n.rotation || [0, 0, 0, 1])] };
    })
    .filter(Boolean);
  if (!joints.length) throw new Error('targetRestFromGLBNodes: không thấy xương mixamorig:* nào trong GLB');
  const hips = joints.find((j) => j.name === 'mixamorig:Hips');
  const hipHeightM = hips ? hips.translation[1] : null;
  return { joints, hipHeightM };
}

// Quat từ trục + góc (rad) — dùng cho căn trục hinge (xoay twist quanh
// trục xương) và dịch twist cổ tay.
function quatFromAxisAngle(axis, angleRad) {
  const a = vnorm(axis);
  const s = Math.sin(angleRad / 2);
  return quatNormalize([a[0] * s, a[1] * s, a[2] * s, Math.cos(angleRad / 2)]);
}

// Rest world quat của đích: tích chuỗi rotation đã lưu trên node GLB
// (cha-trước-con-sau). Q_j là hướng nghỉ thế giới của xương j.
export function targetRestWorldQuats(targetRest) {
  if (!targetRest || !Array.isArray(targetRest.joints)) {
    throw new Error('targetRestWorldQuats: cần targetRest (targetRestFromGLBNodes)');
  }
  const order = topoOrder(targetRest.joints);
  const parentOf = new Map(targetRest.joints.map((j) => [j.name, j.parent]));
  const stored = new Map(targetRest.joints.map((j) => [j.name, j.rotation || [0, 0, 0, 1]]));
  const out = new Map();
  for (const j of order) {
    const r = stored.get(j.name);
    // glTF rotation ĐÃ là [x,y,z,w] — đúng quy ước quat của file này
    // (clip-tracks.js: [x,y,z,w], THREE). Không đảo thứ tự.
    const q = quatNormalize([...r]);
    const p = parentOf.get(j.name);
    out.set(j.name, p && out.has(p) ? quatNormalize(quatMultiply(out.get(p), q)) : quatNormalize(q));
  }
  return out;
}

// ---------- Lỗi 4 (Fix2 v4): retarget giữ xoay-từ-nghỉ + căn trục hinge ----------
function topoOrder(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const order = [];
  const seen = new Set();
  const visit = (j) => {
    if (!j || seen.has(j.name)) return;
    seen.add(j.name);
    if (j.parent && byName.has(j.parent)) visit(byName.get(j.parent));
    order.push(j);
  };
  for (const j of joints) visit(j);
  return order;
}

export function retargetDirectionMatch(mixamoFrames, mixamoJoints, targetRest, opts = {}) {
  if (!mixamoFrames || !Array.isArray(mixamoFrames.frames) || !mixamoFrames.frames.length) {
    throw new Error('retargetDirectionMatch: cần mixamoFrames (solvedToMixamo65Frames) có frames');
  }
  if (!Array.isArray(mixamoJoints) || !mixamoJoints.length) {
    throw new Error('retargetDirectionMatch: cần mixamoJoints (buildMixamo65Joints)');
  }
  if (!targetRest || !Array.isArray(targetRest.joints) || !targetRest.joints.length) {
    throw new Error('retargetDirectionMatch: cần targetRest (targetRestFromGLBNodes)');
  }
  const srcFrames = mixamoFrames.frames;
  const srcOrder = topoOrder(mixamoJoints.map((j) => ({ name: j.name, parent: j.parent })));
  const srcRest = new Map(mixamoJoints.map((j) => [j.name, j.position]));
  const srcChildren = new Map();
  for (const j of mixamoJoints) {
    if (j.parent && !srcChildren.has(j.parent)) srcChildren.set(j.parent, j.name);
  }
  const srcDir = new Map();
  for (const j of mixamoJoints) {
    const c = srcChildren.get(j.name);
    if (!c) { srcDir.set(j.name, null); continue; }
    const d = vsub(srcRest.get(c) || [0, 0, 0], srcRest.get(j.name) || [0, 0, 0]);
    srcDir.set(j.name, vlen(d) < 1e-9 ? null : vnorm(d));
  }
  const tgtOrder = topoOrder(targetRest.joints);
  const tgtTrans = new Map(targetRest.joints.map((j) => [j.name, j.translation]));
  const tgtParent = new Map(targetRest.joints.map((j) => [j.name, j.parent]));
  const tgtChildren = new Map();
  for (const j of targetRest.joints) {
    if (j.parent && !tgtChildren.has(j.parent)) tgtChildren.set(j.parent, j.name);
  }
  const tgtDir = new Map();
  for (const j of targetRest.joints) {
    const c = tgtChildren.get(j.name);
    if (!c) { tgtDir.set(j.name, null); continue; }
    const d = tgtTrans.get(c) || [0, 0, 0];
    tgtDir.set(j.name, vlen(d) < 1e-9 ? null : vnorm(d));
  }
  const srcY0 = srcFrames[0].rootPos[1];
  const rootScale = opts.rootScale
    || (targetRest.hipHeightM != null && srcY0 > 1e-6 ? targetRest.hipHeightM / srcY0 : 1);
  const srcRot = (fr, name) => fr.rotations[name] || [0, 0, 0];
  const frames = [];
  const dirErrSamples = [];
  const missingInTarget = [];
  const missingInSource = [];
  for (const j of srcOrder) if (!tgtTrans.has(j.name)) missingInTarget.push(j.name);
  for (const j of tgtOrder) if (!srcRest.has(j.name)) missingInSource.push(j.name);
  srcFrames.forEach((fr, fi) => {
    // World quat nguồn (chuỗi local quat).
    const wS = new Map();
    for (const j of srcOrder) {
      const lq = eulerToQuatXYZ(srcRot(fr, j.name));
      const p = j.parent;
      wS.set(j.name, p && wS.has(p) ? quatNormalize(quatMultiply(wS.get(p), lq)) : lq);
    }
    // World quat đích (khớp hướng, twist tối thiểu).
    const wT = new Map();
    for (const j of tgtOrder) {
      const s = wS.get(j.name);
      if (!s) { wT.set(j.name, [0, 0, 0, 1]); continue; }
      if (j.name === 'mixamorig:Hips') { wT.set(j.name, s); continue; }
      const ds = srcDir.get(j.name), dt = tgtDir.get(j.name);
      const a = (ds && dt) ? quatFromUnitVectors(dt, ds) : [0, 0, 0, 1];
      wT.set(j.name, quatNormalize(quatMultiply(s, a)));
    }
    // Local đích, cha-trước-con-sau.
    const quats = {};
    for (const j of tgtOrder) {
      const p = tgtParent.get(j.name);
      const wP = p && wT.has(p) ? wT.get(p) : [0, 0, 0, 1];
      quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), wT.get(j.name)));
    }
    const rotations = {};
    for (const [name, q] of Object.entries(quats)) rotations[name] = quatToEulerXYZ(q);
    frames.push({
      time: fr.time,
      rootPos: [fr.rootPos[0] * rootScale, fr.rootPos[1] * rootScale, fr.rootPos[2] * rootScale],
      rotations, quats,
    });
    // Kiểm FK hướng xương (mẫu mỗi 12 frame): đích vs nguồn.
    // Hips (root) KHÔNG có 1 hướng xương duy nhất (3 con: 2 chân + cột
    // sống) nên loại khỏi mẫu — hướng của từng con đã khớp riêng.
    if (fi % 12 === 0) {
      for (const j of tgtOrder) {
        if (j.name === 'mixamorig:Hips') continue;
        const ds = srcDir.get(j.name), dt = tgtDir.get(j.name);
        if (!ds || !dt || !wS.has(j.name)) continue;
        const dirS = quatApply(wS.get(j.name), ds);
        const dirT = quatApply(wT.get(j.name), dt);
        const dot = Math.max(-1, Math.min(1, dirS[0] * dirT[0] + dirS[1] * dirT[1] + dirS[2] * dirT[2]));
        dirErrSamples.push(Math.acos(dot) * 180 / Math.PI);
      }
    }
  });
  dirErrSamples.sort((a, b) => a - b);
  const report = {
    frames: frames.length,
    jointsRetargeted: tgtOrder.length,
    missingInTarget, missingInSource,
    rootScale: Math.round(rootScale * 10000) / 10000,
    sourceHipHeightM: Math.round(srcY0 * 10000) / 10000,
    targetHipHeightM: targetRest.hipHeightM != null ? Math.round(targetRest.hipHeightM * 10000) / 10000 : null,
    dirErrorDeg: {
      max: dirErrSamples.length ? Math.round(Math.max(...dirErrSamples) * 1000) / 1000 : null,
      p95: dirErrSamples.length ? Math.round(dirErrSamples[Math.floor(dirErrSamples.length * 0.95)] * 1000) / 1000 : null,
      mean: dirErrSamples.length ? Math.round((dirErrSamples.reduce((a, b) => a + b, 0) / dirErrSamples.length) * 1000) / 1000 : null,
    },
  };
  // Vị trí nghỉ tuyệt đối của đích (chuỗi translation từ Hips) — để clip
  // retarget dùng được như 1 solved clip (FK, đo xuyên, IK) ở không gian đích.
  const absPos = targetRestAbsPositions(targetRest);
  return {
    frames, joints: tgtOrder.map((j) => ({ name: j.name, parent: j.parent, translation: tgtTrans.get(j.name), position: absPos.get(j.name) })),
    report,
  };
}

// Vị trí nghỉ TUYỆT ĐỐI của đích: P[con] = P[cha] + Q[cha] @ t_con.
// (Cộng trực tiếp translation là SAI khi node nghỉ có xoay lưu sẵn —
// vd node UpLeg xoay ~176° X làm translation của Leg đảo dấu Y: mắt cá
// tính ra 0,448 m thay vì 0,049 m đúng, kéo theo groundY khóa chân sai.)
export function targetRestAbsPositions(targetRest) {
  if (!targetRest || !Array.isArray(targetRest.joints)) {
    throw new Error('targetRestAbsPositions: cần targetRest (targetRestFromGLBNodes)');
  }
  const Q = targetRestWorldQuats(targetRest);
  const order = topoOrder(targetRest.joints);
  const parentOf = new Map(targetRest.joints.map((j) => [j.name, j.parent]));
  const transOf = new Map(targetRest.joints.map((j) => [j.name, j.translation || [0, 0, 0]]));
  const absPos = new Map();
  for (const j of order) {
    const p = parentOf.get(j.name);
    const t = transOf.get(j.name);
    if (!p || !absPos.has(p)) { absPos.set(j.name, [...t]); continue; }
    absPos.set(j.name, vadd(absPos.get(p), quatApply(Q.get(p), t)));
  }
  return absPos;
}

// ---------- Lỗi 4 (Fix2 v4): retarget giữ xoay-từ-nghỉ (công thức v2) ----------
// W^T_j(t) = W^S_j(t) @ Q_j, Q_j = rest world quat của đích.
// (Đội kiểm chứng minh công thức này đúng ở mức 0,000° cho hướng xoay;
// công thức cũ rest^-1 @ src_world sai 77–161° ở xương con.)
//
// Vì sao KHÔNG dùng retargetDirectionMatch (v3) làm mặc định: v3 khớp
// hướng xương thế giới chính xác (dirError 0°) nhưng phá các metric
// giải phẫu của bộ test trên rig Tripo (đo bằng bộ test frozen, clip
// VideoMocap): strain 6,07% (v2) -> 19,35% (v3), flip 2,30% -> 10,05%,
// slide 12,14% -> 21,91%, penetration 56,9% -> 88,9%, qflip 18 -> 276,
// điểm mới 64 -> 62. Nguyên nhân: v3 ép hướng xương theo nguồn nên xoay
// từ-nghỉ của vai/khuỷu lớn hơn nhiều (da giãn, tam giác lật, tay xuyên
// thân rộng — thân Tripo chibi rộng 0,133 m nửa ngực trong khi tay chỉ
// dài 0,181 m). v2 bảo toàn local rotation (xoay-từ-nghỉ) nên các metric
// đó tốt hơn; trục hinge + twist được sửa riêng ở alignHingeAxes /
// centerWristTwist dưới đây (không đổi hướng xương).
// Local: X_j = (W^T_parent)^-1 @ W^T_j, tính cha-trước-con-sau.
export function retargetRestAware(mixamoFrames, mixamoJoints, targetRest, opts = {}) {
  if (!mixamoFrames || !Array.isArray(mixamoFrames.frames) || !mixamoFrames.frames.length) {
    throw new Error('retargetRestAware: cần mixamoFrames (solvedToMixamo65Frames) có frames');
  }
  if (!Array.isArray(mixamoJoints) || !mixamoJoints.length) {
    throw new Error('retargetRestAware: cần mixamoJoints (buildMixamo65Joints)');
  }
  if (!targetRest || !Array.isArray(targetRest.joints) || !targetRest.joints.length) {
    throw new Error('retargetRestAware: cần targetRest (targetRestFromGLBNodes)');
  }
  const srcFrames = mixamoFrames.frames;
  const srcOrder = topoOrder(mixamoJoints.map((j) => ({ name: j.name, parent: j.parent })));
  const tgtOrder = topoOrder(targetRest.joints);
  const tgtTrans = new Map(targetRest.joints.map((j) => [j.name, j.translation]));
  const tgtParent = new Map(targetRest.joints.map((j) => [j.name, j.parent]));
  const Q = targetRestWorldQuats(targetRest);
  const srcY0 = srcFrames[0].rootPos[1];
  const rootScale = opts.rootScale
    || (targetRest.hipHeightM != null && srcY0 > 1e-6 ? targetRest.hipHeightM / srcY0 : 1);
  const srcRot = (fr, name) => fr.rotations[name] || [0, 0, 0];
  const missingInTarget = [];
  const missingInSource = [];
  for (const j of srcOrder) if (!tgtTrans.has(j.name)) missingInTarget.push(j.name);
  for (const j of tgtOrder) if (!srcOrder.some((s) => s.name === j.name)) missingInSource.push(j.name);
  const frames = [];
  for (const fr of srcFrames) {
    const wS = new Map();
    for (const j of srcOrder) {
      const lq = eulerToQuatXYZ(srcRot(fr, j.name));
      const p = j.parent;
      wS.set(j.name, p && wS.has(p) ? quatNormalize(quatMultiply(wS.get(p), lq)) : lq);
    }
    const wT = new Map();
    for (const j of tgtOrder) {
      const s = wS.get(j.name);
      const q = Q.get(j.name) || [0, 0, 0, 1];
      wT.set(j.name, s ? quatNormalize(quatMultiply(s, q)) : q);
    }
    const quats = {};
    for (const j of tgtOrder) {
      const p = tgtParent.get(j.name);
      const wP = p && wT.has(p) ? wT.get(p) : [0, 0, 0, 1];
      quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), wT.get(j.name)));
    }
    const rotations = {};
    for (const [name, q] of Object.entries(quats)) rotations[name] = quatToEulerXYZ(q);
    frames.push({
      time: fr.time,
      rootPos: [fr.rootPos[0] * rootScale, fr.rootPos[1] * rootScale, fr.rootPos[2] * rootScale],
      rotations, quats,
    });
  }
  const absPos = targetRestAbsPositions(targetRest);
  return {
    frames,
    joints: tgtOrder.map((j) => ({ name: j.name, parent: j.parent, translation: tgtTrans.get(j.name), position: absPos.get(j.name) })),
    report: {
      method: 'rest-aware-v2',
      frames: frames.length,
      jointsRetargeted: tgtOrder.length,
      missingInTarget, missingInSource,
      rootScale: Math.round(rootScale * 10000) / 10000,
      sourceHipHeightM: Math.round(srcY0 * 10000) / 10000,
      targetHipHeightM: targetRest.hipHeightM != null ? Math.round(targetRest.hipHeightM * 10000) / 10000 : null,
    },
  };
}

// ---------- FK (quat) + đo hinge/twist theo đúng công thức bộ test ----------
// retargeted: {frames:[{time,rootPos,rotations,quats}], joints:[{name,parent,translation,position}]}.
export function retargetWorlds(retargeted, frame) {
  const joints = retargeted.joints;
  const parentOf = new Map(joints.map((j) => [j.name, j.parent]));
  const transOf = new Map(joints.map((j) => [j.name, j.translation || [0, 0, 0]]));
  const local = new Map(Object.entries(frame.quats || {}));
  const pos = new Map(), world = new Map();
  const visit = (name) => {
    if (pos.has(name)) return;
    const p = parentOf.get(name);
    const lq = local.get(name) || [0, 0, 0, 1];
    if (!p) { pos.set(name, [...frame.rootPos]); world.set(name, quatNormalize(lq)); return; }
    visit(p);
    pos.set(name, vadd(pos.get(p), quatApply(world.get(p), transOf.get(name))));
    world.set(name, quatNormalize(quatMultiply(world.get(p), lq)));
  };
  for (const j of joints) visit(j.name);
  return { pos, world };
}

export const HINGES_V4 = [
  { name: 'khuỷu L', u: 'mixamorig:LeftArm', l: 'mixamorig:LeftForeArm', e: 'mixamorig:LeftHand', axisSign: 1 },
  { name: 'khuỷu R', u: 'mixamorig:RightArm', l: 'mixamorig:RightForeArm', e: 'mixamorig:RightHand', axisSign: 1 },
  { name: 'gối L', u: 'mixamorig:LeftUpLeg', l: 'mixamorig:LeftLeg', e: 'mixamorig:LeftFoot', axisSign: -1 },
  { name: 'gối R', u: 'mixamorig:RightUpLeg', l: 'mixamorig:RightLeg', e: 'mixamorig:RightFoot', axisSign: -1 },
];

// θ/φ của 1 hinge theo đúng công thức rigclaude_test.hinge_state:
// θ = góc gập có dấu trong mặt phẳng (x, a), a = Ru @ (Ru0^T @ [0,0,±1])
// (khuỷu +Z, gối −Z — test giả định nhân vật nhìn +Z); φ = lệch ngang.
export function hingeStateJS(W, P, h, Q) {
  const pu = P.get(h.u), pl = P.get(h.l), pe = P.get(h.e);
  if (!pu || !pl || !pe || !W.get(h.u)) return { th: 0, phi: 0 };
  const x = vnorm(vsub(pl, pu));
  const v = vnorm(vsub(pe, pl));
  const Ru = W.get(h.u);
  const axisLocal = quatApply(quatInverse(Q.get(h.u) || [0, 0, 0, 1]), [0, 0, h.axisSign]);
  let a = quatApply(Ru, axisLocal);
  const ax = a[0] * x[0] + a[1] * x[1] + a[2] * x[2];
  a = vsub(a, vscale(x, ax));
  const al = vlen(a);
  if (al < 1e-9) return { th: 0, phi: 0 };
  a = vscale(a, 1 / al);
  const side = [x[1] * a[2] - x[2] * a[1], x[2] * a[0] - x[0] * a[2], x[0] * a[1] - x[1] * a[0]];
  const th = Math.atan2(v[0] * a[0] + v[1] * a[1] + v[2] * a[2], v[0] * x[0] + v[1] * x[1] + v[2] * x[2]) * 180 / Math.PI;
  const phi = Math.asin(Math.max(-1, Math.min(1, v[0] * side[0] + v[1] * side[1] + v[2] * side[2]))) * 180 / Math.PI;
  return { th, phi };
}

// Đo θ/φ mọi hinge trên clip retarget (để báo cáo + kiểm alignHingeAxes).
export function measureHinges(retargeted, targetRest) {
  const Q = targetRestWorldQuats(targetRest);
  const absPos = new Map(retargeted.joints.map((j) => [j.name, j.position]));
  const out = {};
  for (const h of HINGES_V4) {
    const rest = hingeStateJS(Q, absPos, h, Q);
    let thMin = Infinity, thMax = -Infinity, phiMax = 0;
    for (const fr of retargeted.frames) {
      const { pos, world } = retargetWorlds(retargeted, fr);
      const { th, phi } = hingeStateJS(world, pos, h, Q);
      thMin = Math.min(thMin, th); thMax = Math.max(thMax, th);
      phiMax = Math.max(phiMax, Math.abs(phi - rest.phi));
    }
    out[h.name] = {
      th0: Math.round(rest.th * 10) / 10,
      phi0: Math.round(rest.phi * 10) / 10,
      thMin: Math.round(thMin * 10) / 10,
      thMax: Math.round(thMax * 10) / 10,
      hyper: Math.round(Math.max(0, Math.min(rest.th, 0) - thMin) * 10) / 10,
      phiMax: Math.round(phiMax * 10) / 10,
    };
  }
  return out;
}

// ---------- Căn trục hinge (khuỷu/gối) về hướng gập giải phẫu ----------
// Vấn đề: test đo θ/φ quanh trục a = Ru @ (Ru0^T @ [0,0,±1]) — giả định
// nhân vật nhìn +Z. Rig Tripo nhìn +X, tư thế nghỉ A-pose: trục a của
// test lệch ~90° so với hướng gập thật của khuỷu/gối, nên gập trước
// 60° đọc thành θ ≈ 0° + φ ≈ −61° (v2: khuỷu L θ=−179°). Sửa bằng cách
// xoay TWIST của xương trên (LeftArm/LeftUpLeg...) quanh đúng trục xương
// của nó một góc δ sao cho a (sau khi trực giao hoá với x) trùng hướng
// gập giải phẫu a_anat = normalize(v − (v·x)x) — hướng cẳng tay/cẳng
// chân thật sự di chuyển khỏi đoạn trên. Xoay quanh trục xương KHÔNG
// đổi hướng xương (x, v giữ nguyên — FK vị trí không đổi), chỉ đổi
// twist vai/hông (xoay trong/ngoài — bậc tự do có thật của khớp), và
// các xương con giữ nguyên world quat (local tự bù). δ được làm mượt
// theo thời gian; frame gập < 5° giữ δ nội suy (trục gập không xác định
// khi tay/chân duỗi thẳng).
export function alignHingeAxes(retargeted, targetRest, opts = {}) {
  if (!retargeted || !Array.isArray(retargeted.frames) || !retargeted.frames.length) {
    throw new Error('alignHingeAxes: cần clip retarget có frames');
  }
  const Q = targetRestWorldQuats(targetRest);
  const parentOf = new Map(retargeted.joints.map((j) => [j.name, j.parent]));
  const order = topoOrder(retargeted.joints.map((j) => ({ name: j.name, parent: j.parent })));
  const before = measureHinges(retargeted, targetRest);
  const minFlexDeg = opts.minFlexDeg ?? 5;
  const smoothWin = opts.smoothWin ?? 5;
  // δ thô từng hinge từng frame.
  const rawDelta = {};
  for (const h of HINGES_V4) {
    const arr = [];
    for (const fr of retargeted.frames) {
      const { pos, world } = retargetWorlds(retargeted, fr);
      const pu = pos.get(h.u), pl = pos.get(h.l), pe = pos.get(h.e);
      if (!pu || !pl || !pe) { arr.push(null); continue; }
      const x = vnorm(vsub(pl, pu));
      const v = vnorm(vsub(pe, pl));
      const flex = Math.acos(Math.max(-1, Math.min(1, v[0] * x[0] + v[1] * x[1] + v[2] * x[2]))) * 180 / Math.PI;
      if (flex < minFlexDeg) { arr.push(null); continue; }
      const vx = v[0] * x[0] + v[1] * x[1] + v[2] * x[2];
      let aAnat = vsub(v, vscale(x, vx));
      const al = vlen(aAnat);
      if (al < 1e-6) { arr.push(null); continue; }
      aAnat = vscale(aAnat, 1 / al);
      const Ru = world.get(h.u);
      const axisLocal = quatApply(quatInverse(Q.get(h.u) || [0, 0, 0, 1]), [0, 0, h.axisSign]);
      let a = quatApply(Ru, axisLocal);
      const ax = a[0] * x[0] + a[1] * x[1] + a[2] * x[2];
      a = vsub(a, vscale(x, ax));
      const aal = vlen(a);
      if (aal < 1e-6) { arr.push(null); continue; }
      a = vscale(a, 1 / aal);
      const cross = [a[1] * aAnat[2] - a[2] * aAnat[1], a[2] * aAnat[0] - a[0] * aAnat[2], a[0] * aAnat[1] - a[1] * aAnat[0]];
      const s = cross[0] * x[0] + cross[1] * x[1] + cross[2] * x[2];
      const c = Math.max(-1, Math.min(1, a[0] * aAnat[0] + a[1] * aAnat[1] + a[2] * aAnat[2]));
      arr.push(Math.atan2(s, c) * 180 / Math.PI);
    }
    rawDelta[h.name] = arr;
  }
  // Nội suy frame thiếu + làm mượt δ (trung bình trượt) để không pop.
  const delta = {};
  const stats = {};
  for (const h of HINGES_V4) {
    const arr = rawDelta[h.name];
    const n = arr.length;
    let last = null;
    for (let i = 0; i < n; i++) if (arr[i] != null) { last = arr[i]; break; }
    if (last == null) last = 0;
    const filled = arr.map((v) => (v == null ? last : (last = v, v)));
    // điền ngược đầu clip nếu frame đầu null (last đã là giá trị đầu tiên khác null)
    let next = filled[n - 1];
    for (let i = n - 1; i >= 0; i--) { if (arr[i] != null) next = arr[i]; else filled[i] = next; }
    // Unwrap δ trước khi làm mượt: δ nhảy qua ±180° (vd +179° -> -179°)
    // mà trung bình trực tiếp sẽ ra ~0° (sai hẳn). Gỡ quấn rồi mới mượt.
    const unwrapped = [filled[0]];
    for (let i = 1; i < n; i++) {
      let v = filled[i];
      while (v - unwrapped[i - 1] > 180) v -= 360;
      while (v - unwrapped[i - 1] < -180) v += 360;
      unwrapped.push(v);
    }
    const half = Math.floor(smoothWin / 2);
    const sm = unwrapped.map((_, i) => {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) { s += unwrapped[k]; c++; }
      return s / c;
    });
    delta[h.name] = sm;
    const wrapped = sm.map((v) => ((v + 180) % 360 + 360) % 360 - 180);
    const abs = wrapped.map(Math.abs);
    stats[h.name] = {
      maxAbsDeg: Math.round(Math.max(...abs) * 10) / 10,
      meanAbsDeg: Math.round((abs.reduce((a, b) => a + b, 0) / abs.length) * 10) / 10,
      framesAdjusted: arr.filter((v) => v != null).length,
    };
  }
  // Áp twist: W[u]_new = Rot(x, δ) @ W[u]; con cháu giữ world quat.
  const frames = retargeted.frames.map((fr, fi) => {
    const { world } = retargetWorlds(retargeted, fr);
    const W = new Map(world);
    const { pos } = retargetWorlds(retargeted, fr);
    for (const h of HINGES_V4) {
      const d = delta[h.name][fi];
      if (Math.abs(d) < 1e-9) continue;
      const pu = pos.get(h.u), pl = pos.get(h.l);
      if (!pu || !pl) continue;
      const x = vnorm(vsub(pl, pu));
      const rot = quatFromAxisAngle(x, (d * Math.PI) / 180);
      W.set(h.u, quatNormalize(quatMultiply(rot, W.get(h.u))));
    }
    const quats = {};
    for (const j of order) {
      const p = parentOf.get(j.name);
      const wP = p && W.has(p) ? W.get(p) : [0, 0, 0, 1];
      quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), W.get(j.name) || [0, 0, 0, 1]));
    }
    const rotations = {};
    for (const [name, q] of Object.entries(quats)) rotations[name] = quatToEulerXYZ(q);
    return { time: fr.time, rootPos: [...fr.rootPos], rotations, quats };
  });
  const out = { ...retargeted, frames };
  const after = measureHinges(out, targetRest);
  return { retargeted: out, report: { hinges: stats, before, after } };
}

// ---------- Đo + dịch twist cổ tay (tránh quấn ±180°) ----------
// Test đo twist cổ tay = góc xoay tương đối Hand/ForeArm quanh trục cẳng
// tay, lấy max−min trong clip (FAIL > 45°). Góc này được bọc về
// [−180°, 180°] từng frame: nếu twist thật dao động quanh ±180° (lòng
// bàn tay xoay gần nửa vòng trong bài quyền), max−min đo được ≈ 360°
// dù chuyển động thật chỉ ~20°. Dịch twist = cộng 1 hằng số (theo từng
// tay) vào twist của cẳng tay — tức chuyển phần xoay đó sang khớp cẳng
// tay (pronation/supination — đúng giải phẫu: xoay cẳng tay thuộc về
// cẳng tay, không phải cổ tay), đồng thời bù local của bàn tay để hướng
// thế giới của bàn tay KHÔNG đổi (tư thế giữ nguyên, chỉ phân bổ twist
// khác đi). Chỉ dịch khi series đã gỡ quấn (unwrap) hẹp hơn hẳn series
// đã bọc — tức biên độ lớn là do quấn, không phải chuyển động thật.
function twistAbout(qRel, qRel0, axis) {
  const dq = quatMultiply(qRel, quatInverse(qRel0));
  const d = dq[0] * axis[0] + dq[1] * axis[1] + dq[2] * axis[2];
  const a = (2 * Math.atan2(d, dq[3]) * 180) / Math.PI;
  return ((a + 180) % 360 + 360) % 360 - 180;
}

export function measureWristTwist(retargeted, targetRest) {
  const Q = targetRestWorldQuats(targetRest);
  const absPos = new Map(retargeted.joints.map((j) => [j.name, j.position]));
  const out = {};
  for (const s of ['Left', 'Right']) {
    const lk = `mixamorig:${s}ForeArm`, hk = `mixamorig:${s}Hand`;
    const dirRest = vnorm(vsub(absPos.get(hk) || [0, 0, 0], absPos.get(lk) || [0, 0, 0]));
    const ax = quatApply(quatInverse(Q.get(lk) || [0, 0, 0, 1]), dirRest);
    const qRel0 = quatMultiply(quatInverse(Q.get(lk) || [0, 0, 0, 1]), Q.get(hk) || [0, 0, 0, 1]);
    const series = [];
    for (const fr of retargeted.frames) {
      const { world } = retargetWorlds(retargeted, fr);
      const qRel = quatMultiply(quatInverse(world.get(lk) || [0, 0, 0, 1]), world.get(hk) || [0, 0, 0, 1]);
      series.push(twistAbout(qRel, qRel0, ax));
    }
    // unwrap: gỡ bước nhảy > 180°.
    const unwrapped = [series[0] ?? 0];
    for (let i = 1; i < series.length; i++) {
      let d = series[i] - series[i - 1];
      let v = series[i];
      if (d > 180) v -= 360; else if (d < -180) v += 360;
      unwrapped.push(unwrapped[i - 1] + (v - series[i - 1]));
    }
    const mn = Math.min(...series), mx = Math.max(...series);
    const umn = Math.min(...unwrapped), umx = Math.max(...unwrapped);
    out[s] = {
      min: Math.round(mn * 10) / 10, max: Math.round(mx * 10) / 10,
      range: Math.round((mx - mn) * 10) / 10,
      unwrappedMin: Math.round(umn * 10) / 10, unwrappedMax: Math.round(umx * 10) / 10,
      unwrappedRange: Math.round((umx - umn) * 10) / 10,
      medianUnwrapped: Math.round(((unwrapped.slice().sort((a, b) => a - b)[Math.floor(unwrapped.length / 2)] || 0)) * 10) / 10,
    };
  }
  return out;
}

export function centerWristTwist(retargeted, targetRest, opts = {}) {
  const before = measureWristTwist(retargeted, targetRest);
  const Q = targetRestWorldQuats(targetRest);
  const absPos = new Map(retargeted.joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(retargeted.joints.map((j) => [j.name, j.parent]));
  const order = topoOrder(retargeted.joints.map((j) => ({ name: j.name, parent: j.parent })));
  const shifts = {};
  for (const s of ['Left', 'Right']) {
    const b = before[s];
    // Chỉ dịch khi quấn làm biên độ phình to (chênh > 60°) và chuyển
    // động thật (unwrapped) hẹp (< 120°): dịch để series nằm giữa
    // khoảng, tránh chạm ±180°.
    if ((b.range - b.unwrappedRange) > 60 && b.unwrappedRange < 120) {
      // Dịch twist đo được về 0: twist_new = twist_old − β với β là góc
      // xoay local thêm vào cẳng tay (W_new = W_old @ Rot(ax, β)), nên
      // β = median của series đã gỡ quấn.
      shifts[s] = b.medianUnwrapped;
    } else {
      shifts[s] = 0;
    }
  }
  if (!shifts.Left && !shifts.Right) {
    return { retargeted, report: { shifts, before, after: before, note: 'không dịch (twist là chuyển động thật hoặc không quấn)' } };
  }
  const frames = retargeted.frames.map((fr) => {
    const { world } = retargetWorlds(retargeted, fr);
    const W = new Map(world);
    for (const s of ['Left', 'Right']) {
      const shift = shifts[s];
      if (!shift) continue;
      const lk = `mixamorig:${s}ForeArm`;
      const dirRest = vnorm(vsub(absPos.get(`mixamorig:${s}Hand`) || [0, 0, 0], absPos.get(lk) || [0, 0, 0]));
      const ax = quatApply(quatInverse(Q.get(lk) || [0, 0, 0, 1]), dirRest);
      // Xoay cẳng tay quanh đúng trục của nó (local): W[lk] @ Rot(ax, β).
      // Tay giữ nguyên world quat (local tự bù) -> tư thế không đổi.
      const cur = W.get(lk) || [0, 0, 0, 1];
      W.set(lk, quatNormalize(quatMultiply(cur, quatFromAxisAngle(ax, (shift * Math.PI) / 180))));
    }
    const quats = {};
    for (const j of order) {
      const p = parentOf.get(j.name);
      const wP = p && W.has(p) ? W.get(p) : [0, 0, 0, 1];
      quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), W.get(j.name) || [0, 0, 0, 1]));
    }
    const rotations = {};
    for (const [name, q] of Object.entries(quats)) rotations[name] = quatToEulerXYZ(q);
    return { time: fr.time, rootPos: [...fr.rootPos], rotations, quats };
  });
  const out = { ...retargeted, frames };
  const after = measureWristTwist(out, targetRest);
  return { retargeted: out, report: { shifts, before, after } };
}

// ---------- Khóa chân IK ở KHÔNG GIAN ĐÍCH (sau retarget) ----------
// lockFeetIK (Lỗi 5) làm việc ở không gian nguồn (rest world = identity,
// chuỗi LHipJoint->UpLeg->Leg->Foot, khớp giữa local identity). Ở đích
// Mixamo/Tripo: không có LHipJoint, chuỗi chân là Hips->LeftUpLeg->
// LeftLeg->LeftFoot; đoạn đùi (UpLeg->Leg) do W(LeftUpLeg) hướng,
// đoạn cẳng (Leg->Foot) do W(LeftLeg) hướng; local nghỉ của các khớp
// KHÔNG phải identity (node UpLeg lưu xoay ~176° X). Vì vậy IK đích
// đặt trực tiếp W(UpLeg) theo midDir và W(Leg) theo endDir (xoay tối
// thiểu từ hướng hiện tại, dùng hướng con local = Q^-1 @ hướng nghỉ
// thế giới), giữ nguyên W(Foot) và W(Hips); local tự bù. Neo: mắt cá
// về vị trí lúc bắt đầu chạm đất, cao độ = groundY (mặc định = cao độ
// mắt cá lúc nghỉ của đích — chân chạm đúng mặt đất đích, không chìm
// dưới đất như khi neo theo minY của clip).
export function lockFeetTargetIK(retargeted, targetRest, opts = {}) {
  if (!retargeted || !Array.isArray(retargeted.frames) || !retargeted.frames.length) {
    throw new Error('lockFeetTargetIK: cần clip retarget có frames');
  }
  const Q = targetRestWorldQuats(targetRest);
  const absPos = new Map(retargeted.joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(retargeted.joints.map((j) => [j.name, j.parent]));
  const order = topoOrder(retargeted.joints.map((j) => ({ name: j.name, parent: j.parent })));
  const restLen = (a, b) => vlen(vsub(absPos.get(b) || [0, 0, 0], absPos.get(a) || [0, 0, 0]));
  const childDirLocal = (joint, child) => {
    const d = vnorm(vsub(absPos.get(child) || [0, 0, 0], absPos.get(joint) || [0, 0, 0]));
    return quatApply(quatInverse(Q.get(joint) || [0, 0, 0, 1]), d);
  };
  // Đo trượt trước/sau bằng retargetWorlds (FK đúng của đích — dùng
  // translation, không phải hiệu vị trí nghỉ như fkJointPositions).
  const before = measureFootSlideFromPositions(
    retargeted.frames.map((fr) => retargetWorlds(retargeted, fr).pos),
    'mixamorig:LeftFoot', 'mixamorig:RightFoot');
  const ankleRestY = Math.min(
    (absPos.get('mixamorig:LeftFoot') || [0, 0, 0])[1],
    (absPos.get('mixamorig:RightFoot') || [0, 0, 0])[1]);
  const groundY = opts.groundY != null ? opts.groundY : ankleRestY;
  const n = retargeted.frames.length;
  const positions = {};
  for (const foot of ['mixamorig:LeftFoot', 'mixamorig:RightFoot']) {
    positions[foot] = retargeted.frames.map((fr) => retargetWorlds(retargeted, fr).pos.get(foot));
  }
  let frames = retargeted.frames.map((f) => ({
    time: f.time, rootPos: [...f.rootPos],
    rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
    quats: Object.fromEntries(Object.entries(f.quats || {}).map(([k, v]) => [k, [...v]])),
  }));
  let runsTotal = 0, framesAdjusted = 0;
  for (const side of ['Left', 'Right']) {
    const foot = `mixamorig:${side}Foot`;
    const upLeg = `mixamorig:${side}UpLeg`, leg = `mixamorig:${side}Leg`;
    const pos = positions[foot];
    const ys = pos.map((p) => p[1]);
    const minY = Math.min(...ys);
    const contact = ys.map((y) => y <= minY + 0.03);
    const runs = [];
    let run = [];
    contact.forEach((c, i) => {
      if (c) run.push(i);
      else { if (run.length >= 3) runs.push(run); run = []; }
    });
    if (run.length >= 3) runs.push(run);
    runsTotal += runs.length;
    const L1 = restLen(upLeg, leg), L2 = restLen(leg, foot);
    if (L1 < 1e-6 || L2 < 1e-6) continue;
    for (const r of runs) {
      const anchor = [pos[r[0]][0], groundY, pos[r[0]][2]];
      for (let k = 0; k < r.length; k++) {
        const fi = r[k];
        const w = Math.min(1, (k + 1) / 3, (r.length - k) / 3);
        const oldAnkle = pos[fi];
        const target = [
          oldAnkle[0] + (anchor[0] - oldAnkle[0]) * w,
          oldAnkle[1] + (anchor[1] - oldAnkle[1]) * w,
          oldAnkle[2] + (anchor[2] - oldAnkle[2]) * w,
        ];
        const { pos: P, world: W } = retargetWorlds({ ...retargeted, frames }, frames[fi]);
        const { midDir, endDir } = solveTwoBoneIK(P.get(upLeg), P.get(leg), P.get(foot), target, L1, L2);
        const alignTo = (joint, child, dir) => {
          const curDir = quatApply(W.get(joint), childDirLocal(joint, child));
          return quatNormalize(quatMultiply(quatFromUnitVectors(curDir, dir), W.get(joint)));
        };
        const W2 = new Map(W);
        W2.set(upLeg, alignTo(upLeg, leg, midDir));
        W2.set(leg, alignTo(leg, foot, endDir));
        const quats = {};
        for (const j of order) {
          const p = parentOf.get(j.name);
          const wP = p && W2.has(p) ? W2.get(p) : [0, 0, 0, 1];
          quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), W2.get(j.name) || [0, 0, 0, 1]));
        }
        frames[fi] = {
          time: frames[fi].time, rootPos: [...frames[fi].rootPos],
          rotations: Object.fromEntries(Object.entries(quats).map(([kk, qq]) => [kk, quatToEulerXYZ(qq)])),
          quats,
        };
        framesAdjusted++;
      }
    }
  }
  const out = { ...retargeted, frames };
  const after = measureFootSlideFromPositions(
    out.frames.map((fr) => retargetWorlds(out, fr).pos),
    'mixamorig:LeftFoot', 'mixamorig:RightFoot');
  return {
    retargeted: out,
    report: { before, after, runs: runsTotal, framesAdjusted, groundY: Math.round(groundY * 1000) / 1000 },
  };
}

// ---------- Lỗi 4 (Fix2 v4): gỡ xuyên tay/thân ở KHÔNG GIAN ĐÍCH ----------
// measureHandBodyPenetration / fixHandBodyPenetration dùng fkJointPositions
// (chỉ đúng khi rest rotation = identity — clip nguồn CMU/Mixamo65).
// Clip retarget lên Tripo có rest rotation ≠ identity (node UpLeg xoay
// ~176° X...) nên phải đo/sửa bằng retargetWorlds (FK dùng translation).
// Thân = capsule trục Hips→Spine1; bán kính mặc định torsoRadiusM 0,11
// (nửa rộng ngực Tripo đo từ mesh 0,133 m) + cổ tay 0,03 = ngưỡng 0,14 m.
export function measureHandBodyPenetrationTarget(retargeted, { torsoRadiusM = 0.11, wristRadiusM = 0.03 } = {}) {
  if (!retargeted || !Array.isArray(retargeted.frames) || !retargeted.frames.length) {
    throw new Error('measureHandBodyPenetrationTarget: cần clip retarget có frames');
  }
  const R = torsoRadiusM + wristRadiusM;
  const n = retargeted.frames.length;
  const perSide = {};
  let maxDepth = 0;
  const anyPen = new Set();
  for (const hand of ['mixamorig:LeftHand', 'mixamorig:RightHand']) {
    let frames = 0, sideMax = 0;
    for (let fi = 0; fi < n; fi++) {
      const P = retargetWorlds(retargeted, retargeted.frames[fi]).pos;
      const a = P.get('mixamorig:Hips'), b = P.get('mixamorig:Spine1'), w = P.get(hand);
      const ab = vsub(b, a);
      const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * ab[0] + (w[1] - a[1]) * ab[1] + (w[2] - a[2]) * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1)));
      const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
      const depth = R - Math.hypot(w[0] - closest[0], w[1] - closest[1], w[2] - closest[2]);
      if (depth > 0) { frames++; sideMax = Math.max(sideMax, depth); maxDepth = Math.max(maxDepth, depth); anyPen.add(fi); }
    }
    perSide[hand] = { frames, pct: Math.round((frames / n) * 1000) / 10, maxDepthMm: Math.round(sideMax * 1000) };
  }
  return {
    framesPenetrated: anyPen.size, pctFrames: Math.round((anyPen.size / n) * 1000) / 10,
    maxDepthMm: Math.round(maxDepth * 1000), perSide, radiusM: R, totalFrames: n,
  };
}

// Đẩy cổ tay ra khỏi capsule thân bằng IK 2 xương tay ở không gian đích
// (Shoulder->Arm->ForeArm->Hand), 2 lượt, biên marginM. Chỉ sửa frame có
// xuyên; hướng xương KHÔNG đổi ngoài việc đẩy cổ tay ra (IK giữ pole theo
// vị trí khuỷu hiện tại), bàn tay giữ nguyên hướng thế giới.
export function fixHandBodyPenetrationTarget(retargeted, targetRest, opts = {}) {
  if (!retargeted || !Array.isArray(retargeted.frames) || !retargeted.frames.length) {
    throw new Error('fixHandBodyPenetrationTarget: cần clip retarget có frames');
  }
  const { torsoRadiusM = 0.11, wristRadiusM = 0.03, marginM = 0.02 } = opts;
  const R = torsoRadiusM + wristRadiusM;
  const Q = targetRestWorldQuats(targetRest);
  const absPos = new Map(retargeted.joints.map((j) => [j.name, j.position]));
  const parentOf = new Map(retargeted.joints.map((j) => [j.name, j.parent]));
  const order = topoOrder(retargeted.joints.map((j) => ({ name: j.name, parent: j.parent })));
  const restLen = (a, b) => vlen(vsub(absPos.get(b) || [0, 0, 0], absPos.get(a) || [0, 0, 0]));
  const childDirLocal = (joint, child) => {
    const d = vnorm(vsub(absPos.get(child) || [0, 0, 0], absPos.get(joint) || [0, 0, 0]));
    return quatApply(quatInverse(Q.get(joint) || [0, 0, 0, 1]), d);
  };
  const before = measureHandBodyPenetrationTarget(retargeted, { torsoRadiusM, wristRadiusM });
  let cur = retargeted;
  let framesAdjusted = 0;
  for (let pass = 0; pass < 2; pass++) {
    const frames = cur.frames.map((f) => ({
      time: f.time, rootPos: [...f.rootPos],
      rotations: Object.fromEntries(Object.entries(f.rotations).map(([k, v]) => [k, [...v]])),
      quats: Object.fromEntries(Object.entries(f.quats || {}).map(([k, v]) => [k, [...v]])),
    }));
    let adjustedThisPass = 0;
    for (let fi = 0; fi < frames.length; fi++) {
      const { pos: P, world: W } = retargetWorlds({ ...cur, frames }, frames[fi]);
      const a = P.get('mixamorig:Hips'), b = P.get('mixamorig:Spine1');
      const ab = vsub(b, a);
      const abLen2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
      const W2 = new Map(W);
      let changed = false;
      for (const side of ['Left', 'Right']) {
        const hand = `mixamorig:${side}Hand`;
        const shoulder = `mixamorig:${side}Shoulder`, arm = `mixamorig:${side}Arm`, fore = `mixamorig:${side}ForeArm`;
        const w = P.get(hand);
        const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * ab[0] + (w[1] - a[1]) * ab[1] + (w[2] - a[2]) * ab[2]) / abLen2));
        const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
        const diff = vsub(w, closest);
        const dist = vlen(diff);
        const depth = R - dist;
        if (depth <= 0) continue;
        const normal = dist < 1e-9 ? [1, 0, 0] : vscale(diff, 1 / dist);
        const target = vadd(closest, vscale(normal, R + marginM));
        const L1 = restLen(arm, fore), L2 = restLen(fore, hand);
        if (L1 < 1e-6 || L2 < 1e-6) continue;
        const { midDir, endDir } = solveTwoBoneIK(P.get(shoulder), P.get(arm), P.get(hand), target, L1, L2);
        const alignTo = (joint, child, dir) => {
          const curDir = quatApply(W.get(joint), childDirLocal(joint, child));
          return quatNormalize(quatMultiply(quatFromUnitVectors(curDir, dir), W.get(joint)));
        };
        W2.set(arm, alignTo(arm, fore, midDir));
        W2.set(fore, alignTo(fore, hand, endDir));
        changed = true;
      }
      if (!changed) continue;
      const quats = {};
      for (const j of order) {
        const p = parentOf.get(j.name);
        const wP = p && W2.has(p) ? W2.get(p) : [0, 0, 0, 1];
        quats[j.name] = quatNormalize(quatMultiply(quatInverse(wP), W2.get(j.name) || [0, 0, 0, 1]));
      }
      frames[fi] = {
        time: frames[fi].time, rootPos: [...frames[fi].rootPos],
        rotations: Object.fromEntries(Object.entries(quats).map(([kk, qq]) => [kk, quatToEulerXYZ(qq)])),
        quats,
      };
      adjustedThisPass++;
    }
    framesAdjusted += adjustedThisPass;
    cur = { ...cur, frames };
    if (adjustedThisPass === 0) break;
  }
  const after = measureHandBodyPenetrationTarget(cur, { torsoRadiusM, wristRadiusM });
  return { retargeted: cur, report: { before, after, framesAdjusted } };
}

// Total path length (m) of wrists + ankles through the clip — "tay chân
// cử động thật" (a still clip has small travel; a form clip has metres).
export function measureLimbTravel(solved) {
  if (!solved || !Array.isArray(solved.frames) || solved.frames.length < 2) {
    throw new Error('measureLimbTravel: cần solved clip có ít nhất 2 frame');
  }
  const out = {};
  for (const joint of ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']) {
    let total = 0;
    let prev = null;
    for (let fi = 0; fi < solved.frames.length; fi++) {
      const p = fkJointPositions(solved, fi)[joint];
      if (prev) total += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
      prev = p;
    }
    out[joint] = Math.round(total * 1000) / 1000;
  }
  return out;
}

// ---------- export round-trip check ----------
// Parse the BVH text back (parseBVHRaw reads the declared CHANNELS) and
// recompose every joint rotation with the file's own channel order; the
// max/median angle vs the source quats must be ~0.00 deg (the
// deform-export test tolerance). Also checks root positions.
// frames: the {rootPos, rotations} list the BVH was built from.
// jointNames: the joint names as written in the file (to match rotations keys).
// unitScale: the scale the BVH was written with (1 = m, 100 = cm).
export function roundTripCheck(bvhText, frames, jointNames, unitScale = 1) {
  const parsed = parseBVHRaw(bvhText, 'roundtrip.bvh');
  if (parsed.frames.length !== frames.length) {
    throw new Error(`roundTripCheck: số frame parse lại (${parsed.frames.length}) khác số frame gốc (${frames.length})`);
  }
  let maxDeg = 0;
  let maxRootDiffM = 0;
  const allDeg = [];
  parsed.frames.forEach((pf, fi) => {
    const src = frames[fi];
    const rpDiff = Math.max(
      Math.abs(pf.rootPos[0] / unitScale - src.rootPos[0]),
      Math.abs(pf.rootPos[1] / unitScale - src.rootPos[1]),
      Math.abs(pf.rootPos[2] / unitScale - src.rootPos[2]));
    if (rpDiff > maxRootDiffM) maxRootDiffM = rpDiff;
    for (const name of jointNames) {
      const e = pf.euler[name];
      if (!e) continue;
      const order = parsed.rotationOrderByJoint[name] || parsed.rotationOrder || ['z', 'x', 'y'];
      const qFile = eulerToQuatOrdered({ x: e[0], y: e[1], z: e[2] }, order);
      const qSrc = eulerToQuatXYZ(src.rotations[name] || [0, 0, 0]);
      const d = quatAngleDeg(qFile, qSrc);
      allDeg.push(d);
      if (d > maxDeg) maxDeg = d;
    }
  });
  allDeg.sort((a, b) => a - b);
  const median = allDeg.length ? allDeg[Math.floor(allDeg.length / 2)] : 0;
  return {
    framesChecked: parsed.frames.length,
    jointsChecked: jointNames.length,
    maxDeg: Math.round(maxDeg * 100) / 100,
    medianDeg: Math.round(median * 100) / 100,
    maxRootDiffM: Math.round(maxRootDiffM * 10000) / 10000,
    channelOrder: parsed.rotationOrder ? parsed.rotationOrder.join('') : null,
    ok: maxDeg <= 1 && maxRootDiffM <= 0.001,
  };
}

// ---------- file names ----------
export function cmuFileNames(base, fps, unit) {
  const b = String(base || 'clip').trim().replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '').replace(/_+/g, '_') || 'clip';
  const safe = b.slice(0, 60);
  const u = unit === 'cm' ? 'cm' : 'm';
  return {
    base: safe,
    cmuBvh: `${safe}_cmu31_${fps}fps_${u}.bvh`,
    mixamoBvh: `${safe}_mixamo65_${fps}fps_${u}.bvh`,
    mixamoFbx: `${safe}_mixamo65.fbx`,
    unirigBvh: `${safe}_unirig34_${fps}fps_${u}.bvh`,
    unirigFbx: `${safe}_unirig34.fbx`,
    glb: `${safe}_cmu31_${fps}fps.glb`,
    report: `${safe}_report.json`,
    landmarks: `${safe}.landmarks.json`,
  };
}

// ---------- manifest / report ----------
export function buildManifest({
  clipName, sourceFile, sourceDurationSec, sourceFps,
  extractFps, extractModel, extraction, gate, path, targetFps, unit,
  solvedStats, auditBefore, auditAfter, footSlideBefore, footSlideAfter,
  travel, roundTripCmu, roundTripMixamo, mapRows, fixes, trimmed,
  fbxStatus, targetInfo,
  // Lỗi 3/4/5 (Fix2) — report tùy chọn, null nếu chưa chạy bước đó.
  restOffsets, rootMotion, footLock, depenetration, retarget,
  roundTripUnirig, mapRowsUnirig, unirigSwapSides,
  fbxUnirigStatus,
}) {
  return {
    tool: 'video-mocap-cmu (Demo-Game3D/tools/video-mocap-cmu.html)',
    version: 1,
    clipName,
    source: {
      file: sourceFile || null,
      durationSec: sourceDurationSec ?? null,
      fps: sourceFps ?? null,
    },
    extraction: {
      fps: extractFps, model: extractModel,
      sampled: extraction ? extraction.sampled : null,
      withPose: extraction ? extraction.withPose : null,
      noPose: extraction ? extraction.noPose : null,
      skippedStatic: extraction ? extraction.skippedStatic : null,
      seekFailed: extraction ? extraction.seekFailed : null,
      delegate: extraction ? extraction.delegate : null,
      probeMs: extraction ? extraction.probeMs : null,
      fromCache: extraction ? extraction.fromCache : null,
    },
    realPersonGate: gate ? {
      verdict: gate.verdict, fails: gate.fails, warns: gate.warns,
      reasons: gate.reasons, stats: gate.stats,
      jointFlagRate: gate.jointFlagRate ?? null,
      note: 'Ngưỡng hiệu chuẩn từ VIDEO-MOCAP-ALLPAGES §3; 0d62 có thể lọt thành real trên audit trình duyệt (audit trình duyệt đếm ít cờ hơn Python).',
    } : null,
    path: path || 'solve-31',
    targetFps, unit,
    unitsNote: unit === 'cm'
      ? 'Vị trí ghi theo cm (×100 so với mét). File CMU gốc dùng tỉ lệ số riêng (~×20 so với mét), KHÔNG phải cm chuẩn — không tự nhận đây là đơn vị CMU gốc.'
      : 'Vị trí ghi theo mét (như BVH repo hiện tại). File CMU gốc dùng tỉ lệ số riêng (~×20 so với mét) — xem docs/VIDEO-MOCAP-CMU.md §2.1 #7.',
    channelOrders: {
      cmuBvh: 'ZYX (Zrotation Yrotation Xrotation) — giống file CMU thật',
      mixamoBvh: 'ZXY (Zrotation Xrotation Yrotation) — giống file BVH Mixamo thật (mixamo.com)',
    },
    restPoseNote: 'Rest pose (OFFSET) = trung vị độ dài đoạn xương đo từ video, hướng T-pose chuẩn — không phải rest pose của subject CMU nào.',
    fingersNote: 'Ngón tay gần như tĩnh / suy từ vector lòng bàn tay (MediaPipe Pose không có khớp ngón). 24 khớp ngón Middle/Pinky/Ring + 3 đầu mút trong file Mixamo giữ xoay nghỉ.',
    solvedStats: solvedStats || null,
    audit: { before: auditBefore || null, after: auditAfter || null },
    footSlideMm: { before: footSlideBefore || null, after: footSlideAfter || null },
    limbTravelM: travel || null,
    roundTripDeg: { cmu: roundTripCmu || null, mixamo: roundTripMixamo || null },
    mapCmuToMixamo65: (mapRows || []).map((r) => ({
      cmu: r.cmu, mixamo: r.mixamo, status: r.status, note: r.note || '',
    })),
    mapCmuToUnirig34: (mapRowsUnirig || []).map((r) => ({
      cmu: r.cmu, unirig: r.unirig, status: r.status, side: r.side || null, note: r.note || '',
    })),
    unirigSwapSides: unirigSwapSides || false,
    unirigChannelOrder: 'ZYX (như BVH CMU nguồn — UniRig không có quy ước BVH riêng)',
    unirigSideNote: 'Bên A (bone_6..15, x+) / bên B (bone_16..25, x−) — trái/phải chưa khẳng định (GLB không ghi hướng mặt); preset A = Left, nút "Đổi bên trái/phải" đảo khi kiểm bằng mắt thấy ngược.',
    roundTripDegUnirig: roundTripUnirig || null,
    fbxUnirig: fbxUnirigStatus || { status: 'not-attempted', note: '' },
    fixes: fixes || [],
    trimmed: trimmed || null,
    fbxMixamo: fbxStatus || { status: 'not-attempted', note: '' },
    target: targetInfo || null,
    // Lỗi 3 (Fix2): OFFSET điền từ template CMU + root motion XZ từ ảnh.
    restOffsetsFixed: restOffsets || null,
    rootMotion: rootMotion || null,
    // Lỗi 5 (Fix2): khóa chân IK + gỡ xuyên tay/thân ở tầng nguồn.
    footLock: footLock || null,
    depenetration: depenetration || null,
    // Lỗi 4 (Fix2): retarget v4 lên đích Tripo/Mixamo (nếu đã chạy ở bước 7).
    retarget: retarget || null,
    limits: 'Chỉ kiểm video ≤ 10 s đã đo thật; video dài hơn chưa kiểm. Video AI/vẽ bị cổng chặn (not-real). Người phải quay mặt vào camera.',
  };
}
