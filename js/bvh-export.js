// bvh-export.js — export a retargeted/applied clip as .BVH (pure, no THREE/DOM).
// Rokoko Studio exports FBX/BVH/CSV; FBX export cannot be done in a browser
// (no FBX writer — already documented), but BVH is plain text and works.
// Format (Biovision Hierarchy, the form every mocap tool reads):
//   HIERARCHY: ROOT <name> { OFFSET x y z  CHANNELS 6 Xposition Yposition
//   Zposition Zrotation Xrotation Yrotation  JOINT ... { ... }  End Site { OFFSET ... } }
//   MOTION: Frames: N  Frame Time: <dt>  <channel values per frame...>
// Channel order per joint: Zrotation Xrotation Yrotation (BVH convention).
// CONTRACT — input rotations are Euler XYZ degrees [x, y, z] (the repo-wide
// convention: THREE.Euler 'XYZ', quatToEulerXYZ, solveClip localEuler, the
// 7-key clip tracks, procClip tracks). buildBVH converts each rotation to
// ZXY Euler before writing it into the Z/X/Y slots.
// VIDEOMOCAP-ALLPAGES 2026-12-01: the old code wrote the XYZ values RAW
// into the ZXY slots (vals z=r[2], x=r[0], y=r[1]), so a re-import composing
// Rz*Rx*Ry got a different rotation — measured joint-angle error up to
// 81,6° (MonkForm knee_L), mean 4,6–9,1° on all 5 video-mocap clips
// (sweep ~/workspace/video-mocap-allpages-test/deform/measurements-before.json).
// Callers that already produced ZXY Euler (videomocap-mixer clipToBVHFrames,
// fbx-to-bvh sampledFrames) were converted to XYZ at their boundary so this
// single contract holds for every caller.
// Root position comes from the hips 'm' track (vertical bob) added to the
// root joint's rest position; rotations come from the clip tracks sampled
// per frame. Units are metres (BVH itself is unit-less; most tools read it
// as centimetres — the docs say to scale x100 on import if the tool expects
// cm). The clip is never mutated.

import { eulerToQuatXYZ, quatToEulerZXY } from './clip-tracks.js';

export function procClipToBVHFrames(procClip, roleBoneMap, joints) {
  // roleBoneMap: {role: boneName} (state.mapping.map). Track bone keys are
  // generic (hips/spine/armL/armR/legL/legR/head); keyToRole mirrors
  // js/export.js so the same clip maps the same way in both exporters.
  // Lỗi đầu vào báo rõ bằng Error có message (không để caller nhận
  // frames undefined rồi crash khó hiểu ở buildBVH).
  if (!procClip || !Array.isArray(procClip.tracks)) {
    throw new Error('procClipToBVHFrames: clip thiếu tracks (cần clip procedural/mocap đã phát/chọn)');
  }
  if (!Array.isArray(joints) || !joints.length) {
    throw new Error('procClipToBVHFrames: cần ít nhất 1 khớp để xuất BVH');
  }
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR',
    legL: 'thighL', legR: 'thighR', head: 'head' };
  const byBone = new Map(); // boneName -> {axis: {times, values}}
  for (const tr of procClip.tracks) {
    const role = keyToRole[tr.bone];
    const boneName = role ? roleBoneMap[role] : null;
    if (!boneName) continue;
    if (!byBone.has(boneName)) byBone.set(boneName, {});
    byBone.get(boneName)[tr.axis] = tr;
  }
  const sample = (tr, t) => {
    if (!tr || !Array.isArray(tr.times) || !tr.times.length || !Array.isArray(tr.values) || !tr.values.length) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
    return values[i] + (values[i + 1] - values[i]) * u;
  };
  const frames = [];
  const n = Math.max(2, procClip.frames || 24);
  // duration thiếu/không hợp lệ thì mặc định 24 fps thay vì dt = NaN.
  const dur = (typeof procClip.duration === 'number' && procClip.duration > 0) ? procClip.duration : n / 24;
  const dt = dur / n;
  const rootJoint = joints.find((j) => !j.parent) || joints[0];
  const hipsBob = procClip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
  for (let f = 0; f < n; f++) {
    const t = f * dt;
    const rootPos = [...(rootJoint ? rootJoint.position : [0, 0, 0])];
    if (hipsBob) rootPos[1] += sample(hipsBob, t);
    const rotations = {};
    for (const j of joints) {
      const trs = byBone.get(j.name) || {};
      rotations[j.name] = [sample(trs.x, t), sample(trs.y, t), sample(trs.z, t)];
    }
    frames.push({ time: t, rootPos, rotations });
  }
  return { frames, dt, rootJoint: rootJoint ? rootJoint.name : null };
}

// joints: [{name, parent|null, position:[x,y,z]}] (already in export names —
// the caller renames via a skeleton preset first). frames: from
// procClipToBVHFrames — either the frame ARRAY, or the whole {frames, dt,
// rootJoint} object it returns (callers used to pass the object by mistake
// and crashed with "frames is not iterable"). Returns
// {text, frames, joints, channels}.
export function buildBVH(joints, frames, opts = {}) {
  if (!Array.isArray(joints) || !joints.length) {
    throw new Error('buildBVH: cần ít nhất 1 khớp (joints rỗng hoặc thiếu)');
  }
  // Chấp nhận cả 2 dạng frames: mảng frame, hoặc object {frames, dt} mà
  // procClipToBVHFrames trả về.
  let frameList = frames;
  let sampledDt = null;
  if (!Array.isArray(frameList) && frameList && Array.isArray(frameList.frames)) {
    sampledDt = frameList.dt;
    frameList = frameList.frames;
  }
  if (!Array.isArray(frameList) || !frameList.length) {
    throw new Error('buildBVH: frames rỗng hoặc thiếu — chưa có clip/frame nào để xuất (phát 1 clip trước)');
  }
  const finitePos = (v) => (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;
  // Đơn vị xuất (ĐỘI 3, mục 11): opts.unit === 'cm' nhân mọi vị trí (OFFSET,
  // End Site, root motion) với 100; mặc định 'm' (unitScale 1) nên mọi caller
  // cũ không đổi hành vi. Trước sửa này trang video-mocap-cmu gọi buildBVH
  // không kèm unit dù user chọn cm → BVH Mixamo vẫn ghi mét trong khi
  // round-trip kiểm với unitScale 100 → lệch ~0,94 m → khóa hết nút tải.
  const unitScale = opts.unit === 'cm' ? 100 : 1;
  const dt = finitePos(opts.dt) ?? finitePos(opts.frameTime) ?? finitePos(sampledDt)
    ?? (finitePos(opts.fps) ? 1 / opts.fps : null)
    ?? finitePos(frameList.length > 1 ? (frameList[1].time - frameList[0].time) : null)
    ?? 1 / 24;
  // Tên khớp trong BVH phải là 1 token (không khoảng trắng): preset Unity
  // dùng tên có khoảng trắng ('Left Upper Arm') — hợp lệ cho Unity Avatar
  // và script Blender, nhưng parser BVH chuẩn đọc tên là token sau JOINT
  // nên sẽ đọc sai. In ra dạng gạch dưới ('Left_Upper_Arm'); tra rotations
  // vẫn dùng tên gốc nên motion không đổi. Tên in ra cũng phải duy nhất.
  const cleanName = (n) => String(n).replace(/\s+/g, '_') || 'Joint';
  const displayName = new Map(); // joint object -> tên in ra duy nhất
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
  // byName giữ khớp ĐẦU TIÊN khi trùng tên (trước đây Map ghi đè bằng khớp
  // cuối — không xác định).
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
  if (!root) throw new Error('buildBVH: no root joint');
  const fmt = (v) => (Math.round(v * 10000) / 10000).toFixed(4);
  const lines = ['HIERARCHY'];
  // Chống đệ quy vô hạn: tên trùng/self-parent (vd preset Unity đổi cả
  // spine và spine2 thành 'Spine') từng làm emitJoint lặp mãi tới
  // "Maximum call stack size exceeded". seen theo object + chặn depth.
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
      ? `${pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation`
      : `${pad}  CHANNELS 3 Zrotation Xrotation Yrotation`);
    const kids = (children.get(joint.name) || []).filter((k) => k !== joint && !seen.has(k));
    for (const k of kids) emitJoint(k, depth + 1, false);
    if (!kids.length) {
      // End Site: a short forward offset so viewers draw the limb tip.
      // (ĐỘI 3: cũng nhân unitScale — trước đây luôn 0,05 dù xuất cm.)
      lines.push(`${pad}  End Site`);
      lines.push(`${pad}  {`);
      lines.push(`${pad}    OFFSET 0.0000 ${(0.05 * unitScale).toFixed(4)} 0.0000`);
      lines.push(`${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  emitJoint(root, 0, true);
  lines.push('MOTION');
  lines.push(`Frames: ${frameList.length}`);
  lines.push(`Frame Time: ${dt.toFixed(6)}`);
  // Channel order: root position + root rotation, then each joint's rotation
  // in hierarchy order (pre-order traversal).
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
      // Contract: r is Euler XYZ degrees. The file's Z/X/Y slots need ZXY
      // Euler — convert via quaternion (writing XYZ values raw into ZXY
      // slots recomposed to a different rotation, up to 81,6° joint error
      // measured 2026-12-01; see header).
      const zxy = quatToEulerZXY(eulerToQuatXYZ([r[0] || 0, r[1] || 0, r[2] || 0]));
      vals.push(fmt(zxy[2]), fmt(zxy[0]), fmt(zxy[1])); // Z X Y
    }
    lines.push(vals.join(' '));
  }
  const channels = 6 + (order.length - 1) * 3;
  return { text: lines.join('\n') + '\n', frames: frameList.length, joints: order.length, channels, channelOrder: 'zxy', unitScale, root: root.name };
}
