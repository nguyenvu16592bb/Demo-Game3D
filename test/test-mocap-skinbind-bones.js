// test-mocap-skinbind-bones.js — tests for js/mocap-skinbind-bones.js
// (viewport hiện xương trang Motion Capture + Skin Bind Studio).
// Node, không cần DOM/trình duyệt (module pure, không import THREE).
// Run: node test/test-mocap-skinbind-bones.js — writes test/test-mocap-skinbind-bones.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSkeletonOverlayData, classifyBone, weightToColorHex,
  GROUP_COLORS, GROUP_LABELS, BONE_GROUPS, SELECT_COLOR, GHOST_COLOR,
  GHOST_OPACITY, AXIS_COLORS, defaultBonesOptions, jointRadius, boneRadius,
} from '../js/mocap-skinbind-bones.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-mocap-skinbind-bones.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- skeleton mẫu ----------
// Mixamo 41 xương, tư thế T-pose, cao ~1,8 m (Hips y=0,95, Head y=1,70).
function mixamoSkeleton() {
  const B = (name, parent, pos, quat) => ({ name, parent, pos, ...(quat ? { quat } : {}) });
  const bones = [
    B('Hips', null, [0, 0.95, 0]),
    B('Spine', 'Hips', [0, 1.05, 0]),
    B('Spine1', 'Spine', [0, 1.18, 0]),
    B('Spine2', 'Spine1', [0, 1.30, 0]),
    B('Chest', 'Spine2', [0, 1.38, 0]),
    B('Neck', 'Chest', [0, 1.45, 0]),
    B('Head', 'Neck', [0, 1.58, 0]),
  ];
  for (const side of ['Left', 'Right']) {
    const sx = side === 'Left' ? -1 : 1;
    bones.push(
      B(`${side}Shoulder`, 'Spine2', [sx * 0.16, 1.42, 0]),
      B(`${side}Arm`, `${side}Shoulder`, [sx * 0.28, 1.40, 0]),
      B(`${side}ForeArm`, `${side}Arm`, [sx * 0.52, 1.40, 0]),
      B(`${side}Hand`, `${side}ForeArm`, [sx * 0.74, 1.40, 0]),
    );
    // Ngón: Thumb/Index/Middle 3 đốt mỗi ngón (đủ 41 xương tổng).
    for (const [finger, n] of [['Thumb', 3], ['Index', 3], ['Middle', 3]]) {
      let parent = `${side}Hand`;
      for (let i = 1; i <= n; i++) {
        const name = `${side}Hand${finger}${i}`;
        bones.push(B(name, parent, [sx * (0.74 + i * 0.05), 1.40 + (finger === 'Thumb' ? -0.02 * i : 0), 0]));
        parent = name;
      }
    }
    bones.push(
      B(`${side}UpLeg`, 'Hips', [sx * 0.10, 0.90, 0]),
      B(`${side}Leg`, `${side}UpLeg`, [sx * 0.11, 0.50, 0]),
      B(`${side}Foot`, `${side}Leg`, [sx * 0.11, 0.08, 0.02]),
      B(`${side}ToeBase`, `${side}Foot`, [sx * 0.11, 0.05, 0.14]),
    );
  }
  return { bones };
}
// Chibi 21 xương (UniRig-style, tên ngắn, không ngón tay).
function chibiSkeleton() {
  const B = (name, parent, pos) => ({ name, parent, pos });
  const bones = [
    B('Hips', null, [0, 0.92, 0]),
    B('Spine', 'Hips', [0, 1.05, 0]),
    B('Chest', 'Spine', [0, 1.22, 0]),
    B('Neck', 'Chest', [0, 1.38, 0]),
    B('Head', 'Neck', [0, 1.52, 0]),
  ];
  for (const side of ['Left', 'Right']) {
    const sx = side === 'Left' ? -1 : 1;
    bones.push(
      B(`Shoulder_${side[0]}`, 'Chest', [sx * 0.17, 1.34, 0]),
      B(`UpperArm_${side[0]}`, `Shoulder_${side[0]}`, [sx * 0.30, 1.32, 0]),
      B(`ForeArm_${side[0]}`, `UpperArm_${side[0]}`, [sx * 0.52, 1.32, 0]),
      B(`Hand_${side[0]}`, `ForeArm_${side[0]}`, [sx * 0.70, 1.32, 0]),
      B(`Thigh_${side[0]}`, 'Hips', [sx * 0.10, 0.88, 0]),
      B(`Shin_${side[0]}`, `Thigh_${side[0]}`, [sx * 0.11, 0.48, 0]),
      B(`Foot_${side[0]}`, `Shin_${side[0]}`, [sx * 0.11, 0.08, 0.02]),
      B(`Toe_${side[0]}`, `Foot_${side[0]}`, [sx * 0.11, 0.05, 0.13]),
    );
  }
  return { bones };
}

const MIX = mixamoSkeleton();
const CHIBI = chibiSkeleton();
check('mẫu Mixamo đúng 41 xương', MIX.bones.length === 41, `${MIX.bones.length} xương`);
check('mẫu chibi đúng 21 xương', CHIBI.bones.length === 21, `${CHIBI.bones.length} xương`);

// ---------- 1) số khớp / đoạn xương ----------
{
  const d = buildSkeletonOverlayData(MIX);
  check('mixamo: 41 khớp', d.stats.joints === 41 && d.joints.length === 41, `${d.stats.joints} khớp`);
  // 40 đoạn cha->con + 9 stub xương lá (Head, 6 đầu ngón, 2 ToeBase).
  check('mixamo: 49 đoạn (40 cha-con + 9 stub lá)', d.stats.segments === 49 && d.segments.length === 49, `${d.stats.segments} đoạn`);
  check('mixamo: đúng 9 stub xương lá', d.segments.filter((s) => s.stub).length === 9, `${d.segments.filter((s) => s.stub).length} stub`);
  check('mixamo: totals khớp tổng số xương', d.totals.joints === 41 && d.totals.segments === 49, `${d.totals.joints}/${d.totals.segments}`);
  const c = buildSkeletonOverlayData(CHIBI);
  check('chibi: 21 khớp', c.stats.joints === 21 && c.joints.length === 21, `${c.stats.joints} khớp`);
  // 20 đoạn cha->con + 5 stub lá (Head, 2 Hand, 2 Toe).
  check('chibi: 25 đoạn (20 cha-con + 5 stub lá)', c.stats.segments === 25, `${c.stats.segments} đoạn`);
  check('chibi: đúng 5 stub xương lá', c.segments.filter((s) => s.stub).length === 5, `${c.segments.filter((s) => s.stub).length} stub`);
}

// ---------- 2) màu theo nhóm ----------
{
  const d = buildSkeletonOverlayData(MIX);
  const joint = (n) => d.joints.find((j) => j.name === n);
  check('màu: Hips vàng root', joint('Hips').color === GROUP_COLORS.root && joint('Hips').group === 'root', `0x${joint('Hips').color.toString(16)}`);
  check('màu: Spine xanh cột sống', joint('Spine').color === GROUP_COLORS.spine && joint('Spine').group === 'spine', joint('Spine').group);
  check('màu: LeftArm xanh lá tay', joint('LeftArm').color === GROUP_COLORS.arm && joint('LeftArm').group === 'arm', joint('LeftArm').group);
  check('màu: LeftUpLeg cam chân', joint('LeftUpLeg').color === GROUP_COLORS.leg && joint('LeftUpLeg').group === 'leg', joint('LeftUpLeg').group);
  check('màu: LeftHandIndex1 hồng ngón', joint('LeftHandIndex1').color === GROUP_COLORS.finger && joint('LeftHandIndex1').group === 'finger', joint('LeftHandIndex1').group);
  check('màu: LeftToeBase hồng ngón (ngón chân)', joint('LeftToeBase').group === 'finger', joint('LeftToeBase').group);
  check('màu: đoạn xương cùng màu nhóm với xương con', d.segments.find((s) => s.bone === 'LeftForeArm').color === GROUP_COLORS.arm, 'forearm seg');
  check('màu: đủ 5 nhóm, mỗi nhóm có chú thích', BONE_GROUPS.length === 5 && BONE_GROUPS.every((g) => GROUP_LABELS[g] && GROUP_COLORS[g] != null), BONE_GROUPS.join(','));
}

// ---------- 3) phân nhóm tên xương ----------
{
  check('classify: mixamorig:LeftArm -> arm', classifyBone('mixamorig:LeftArm') === 'arm', classifyBone('mixamorig:LeftArm'));
  check('classify: mixamorig:Hips -> root', classifyBone('mixamorig:Hips') === 'root', classifyBone('mixamorig:Hips'));
  check('classify: mixamorig:RightForeArm -> arm', classifyBone('mixamorig:RightForeArm') === 'arm', classifyBone('mixamorig:RightForeArm'));
  check('classify: LeftToeBase -> finger', classifyBone('LeftToeBase') === 'finger', classifyBone('LeftToeBase'));
  check('classify: UpperArm_L -> arm', classifyBone('UpperArm_L') === 'arm', classifyBone('UpperArm_L'));
  check('classify: arm.L (Blender) -> arm', classifyBone('arm.L') === 'arm', classifyBone('arm.L'));
  check('classify: Neck -> spine, Head -> spine', classifyBone('Neck') === 'spine' && classifyBone('Head') === 'spine', 'neck/head');
  check('classify: bone_9 (UniRig, tên lạ) -> spine fallback', classifyBone('bone_9') === 'spine', classifyBone('bone_9'));
  check('classify: LeftFoot -> leg', classifyBone('LeftFoot') === 'leg', classifyBone('LeftFoot'));
}

// ---------- 4) KHÔNG có nhãn chữ trong viewport ----------
// Dữ liệu pure không chứa bất kỳ trường label/text/sprite nào; cờ
// hasTextObjects=false; source không tạo Sprite/TextGeometry/CanvasTexture.
{
  const d = buildSkeletonOverlayData(MIX, { showAxes: true, showGhost: true, restPose: MIX });
  check('no-label: cờ hasTextObjects=false', d.hasTextObjects === false, String(d.hasTextObjects));
  check('no-label: không có key labels trong output', !('labels' in d), Object.keys(d).join(','));
  const hasLabelProp = [...d.joints, ...d.segments, ...d.axes].some((o) => 'label' in o || 'text' in o || 'sprite' in o);
  check('no-label: joint/segment/axis không có trường label/text/sprite', !hasLabelProp, 'clean');
  const json = JSON.stringify(d);
  check('no-label: JSON output không chứa "sprite"', !/sprite/i.test(json), 'json clean');
  const src = fs.readFileSync(path.join(ROOT, 'js', 'mocap-skinbind-bones.js'), 'utf8');
  check('no-label: source không dùng Sprite/TextGeometry/CanvasTexture',
    !src.includes('new THREE.Sprite') && !src.includes('THREE.Sprite(')
    && !src.includes('TextGeometry(') && !src.includes('CanvasTexture('),
    'source clean');
  check('no-label: source không tạo canvas 2d cho chữ',
    !src.includes('getContext(\'2d\')') && !src.includes('fillText'), 'source clean');
}

// ---------- 5) tô sáng xương đang chọn ----------
{
  const d = buildSkeletonOverlayData(MIX, { selectedBone: 'LeftArm' });
  const j = d.joints.find((x) => x.name === 'LeftArm');
  check('select: khớp LeftArm selected + trắng', j.selected === true && j.color === SELECT_COLOR, `0x${j.color.toString(16)}`);
  check('select: khớp LeftArm to hơn (radius x1.6)', approx(j.radius, jointRadius(1.53) * 1.6, 1e-9), `${j.radius}`);
  const segs = d.segments.filter((s) => s.bone === 'LeftArm');
  check('select: đoạn LeftArm selected + trắng + dày x2.5',
    segs.length > 0 && segs.every((s) => s.selected && s.color === SELECT_COLOR && approx(s.thickness, 2.5)),
    `${segs.length} đoạn, thickness ${segs[0] && segs[0].thickness}`);
  check('select: xương khác không bị chọn', d.joints.filter((x) => x.selected).length === 1, `${d.joints.filter((x) => x.selected).length} selected`);
  const none = buildSkeletonOverlayData(MIX, { selectedBone: 'KhongCoXuongNay' });
  check('select: tên không có -> không chọn gì, không crash', none.joints.every((x) => !x.selected) && none.selectedBone === 'KhongCoXuongNay', 'none selected');
}

// ---------- 6) toggle từng nhóm ----------
{
  const d = buildSkeletonOverlayData(MIX, { visibleGroups: { arm: false } });
  check('toggle nhóm: tắt tay -> 0 khớp tay', d.joints.filter((j) => j.group === 'arm').length === 0, `${d.joints.filter((j) => j.group === 'arm').length} khớp tay`);
  check('toggle nhóm: tắt tay -> 0 đoạn tay', d.segments.filter((s) => s.group === 'arm').length === 0, `${d.segments.filter((s) => s.group === 'arm').length} đoạn tay`);
  check('toggle nhóm: tắt tay -> khớp khác còn nguyên', d.stats.joints === 41 - 8, `${d.stats.joints} khớp (41-8 tay)`);
  check('toggle nhóm: totals không đổi khi toggle', d.totals.joints === 41 && d.totals.segments === 49, `${d.totals.joints}/${d.totals.segments}`);
  check('toggle nhóm: groups.arm.visible=false, groups.leg.visible=true',
    d.groups.arm.visible === false && d.groups.leg.visible === true, 'arm off / leg on');
  const d2 = buildSkeletonOverlayData(MIX, { visibleGroups: { finger: false, leg: false } });
  check('toggle nhóm: tắt ngón+chân cùng lúc', d2.joints.every((j) => j.group !== 'finger' && j.group !== 'leg'), `${d2.stats.joints} khớp còn lại`);
}

// ---------- 7) độ dày xương ----------
{
  const base = buildSkeletonOverlayData(MIX, { thickness: 1 });
  const thick = buildSkeletonOverlayData(MIX, { thickness: 2 });
  const s0 = base.segments.find((s) => s.bone === 'LeftArm' && !s.stub);
  const s2 = thick.segments.find((s) => s.bone === 'LeftArm' && !s.stub);
  check('thickness: slider 2x -> radius đoạn xương gấp đôi', approx(s2.radius, s0.radius * 2), `${s0.radius} -> ${s2.radius}`);
  check('thickness: giá trị được echo trong output', thick.thickness === 2 && base.thickness === 1, `${thick.thickness}/${base.thickness}`);
  const thin = buildSkeletonOverlayData(MIX, { thickness: 0.5 });
  check('thickness: slider 0.5x -> radius một nửa', approx(thin.segments.find((s) => s.bone === 'LeftArm' && !s.stub).radius, s0.radius * 0.5), '0.5x');
}

// ---------- 8) trục local XYZ ----------
{
  const off = buildSkeletonOverlayData(MIX);
  check('axes: mặc định tắt (0 trục)', off.axes.length === 0 && off.stats.axes === 0, `${off.axes.length} trục`);
  const on = buildSkeletonOverlayData(MIX, { showAxes: true });
  check('axes: bật -> 3 trục/khớp (41*3)', on.axes.length === 41 * 3, `${on.axes.length} trục`);
  const xAxis = on.axes.find((a) => a.bone === 'Hips' && a.axis === 'x');
  check('axes: màu X đỏ / Y lục / Z lam', AXIS_COLORS.x === 0xff0000 && AXIS_COLORS.y === 0x00ff00 && AXIS_COLORS.z === 0x0000ff, 'RGB');
  check('axes: Hips quat identity -> trục X đi theo +X', approx(xAxis.end[0] - xAxis.origin[0], 0.05 * 1.53) && approx(xAxis.end[1], xAxis.origin[1]), `dx ${xAxis.end[0] - xAxis.origin[0]}`);
  // Quay 90° quanh Z: trục X local -> +Y thế giới.
  const q90z = [0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)];
  const rot = buildSkeletonOverlayData({ bones: [{ name: 'Hips', parent: null, pos: [0, 1, 0], quat: q90z }] }, { showAxes: true });
  const rx = rot.axes.find((a) => a.axis === 'x');
  check('axes: quat 90° quanh Z xoay trục X thành +Y', approx(rx.end[0], rx.origin[0]) && approx(rx.end[1] - rx.origin[1], 0.09), `end ${rx.end}`);
}

// ---------- 9) ghost tư thế nghỉ ----------
{
  const rest = mixamoSkeleton(); // tư thế nghỉ: tay xuôi (A-pose hẹp hơn)
  rest.bones.find((b) => b.name === 'LeftHand').pos = [-0.45, 1.10, 0];
  const d = buildSkeletonOverlayData(MIX, { showGhost: true, restPose: rest });
  check('ghost: bật + có restPose -> ghost đủ 41 khớp', d.ghost && d.ghost.joints.length === 41, `${d.ghost && d.ghost.joints.length} khớp ghost`);
  check('ghost: đủ 49 đoạn', d.ghost && d.ghost.segments.length === 49, `${d.ghost && d.ghost.segments.length} đoạn ghost`);
  check('ghost: màu xám mờ + opacity 0.35', d.ghost.joints.every((j) => j.color === GHOST_COLOR && j.opacity === GHOST_OPACITY && j.ghost === true), 'ghost xám mờ');
  check('ghost: vị trí ghost khác skeleton hiện tại ở tay', d.ghost.joints.find((j) => j.name === 'LeftHand').pos[0] !== d.joints.find((j) => j.name === 'LeftHand').pos[0], 'ghost tay xuôi, live tay ngang');
  const off = buildSkeletonOverlayData(MIX, { showGhost: false, restPose: rest });
  check('ghost: mặc định tắt -> ghost null', off.ghost === null, String(off.ghost));
  const noRest = buildSkeletonOverlayData(MIX, { showGhost: true, restPose: null });
  check('ghost: bật mà không có restPose -> ghost null (không crash)', noRest.ghost === null, String(noRest.ghost));
}

// ---------- 10) heatmap theo weight ----------
{
  const stats = [
    { bone: 'LeftArm', mean: 0.9, max: 1 },
    { bone: 'LeftUpLeg', mean: 0.1, max: 0.3 },
    { bone: 'Spine', mean: 0.5, max: 0.8 },
  ];
  const d = buildSkeletonOverlayData(MIX, { heatmap: true, weightStats: stats });
  check('heatmap: bật + có stats -> heatmap=true', d.heatmap === true, String(d.heatmap));
  const segArm = d.segments.find((s) => s.bone === 'LeftArm' && !s.stub);
  check('heatmap: LeftArm mean 0.9 -> đỏ (weightToColorHex)', segArm.color === weightToColorHex(0.9), `0x${segArm.color.toString(16)}`);
  const segLeg = d.segments.find((s) => s.bone === 'LeftUpLeg' && !s.stub);
  check('heatmap: LeftUpLeg mean 0.1 -> xanh', segLeg.color === weightToColorHex(0.1), `0x${segLeg.color.toString(16)}`);
  check('heatmap: xương không có stats giữ màu nhóm', d.segments.find((s) => s.bone === 'RightArm' && !s.stub).color === GROUP_COLORS.arm, 'RightArm giữ màu nhóm');
  const off = buildSkeletonOverlayData(MIX, { heatmap: false, weightStats: stats });
  check('heatmap: tắt -> heatmap=false, màu nhóm', off.heatmap === false && off.segments.find((s) => s.bone === 'LeftArm' && !s.stub).color === GROUP_COLORS.arm, 'heatmap off');
  check('heatmap: weightToColorHex(0)=xanh dương, (1)=đỏ', weightToColorHex(0) === 0x2233ff && weightToColorHex(1) === 0xff3300, 'thang màu');
}

// ---------- 11) chỉ hiện xương (ẩn mesh) + mặc định ----------
{
  const d = buildSkeletonOverlayData(MIX, { meshVisible: false });
  check('bones-only: meshVisible=false được phản ánh', d.meshVisible === false, String(d.meshVisible));
  const dflt = buildSkeletonOverlayData(MIX);
  check('bones-only: mặc định meshVisible=true', dflt.meshVisible === true, String(dflt.meshVisible));
  const opts = defaultBonesOptions();
  check('mặc định: skeleton+khớp BẬT, axes/ghost/heatmap TẮT, thickness 1',
    opts.showSkeleton === true && opts.showJoints === true && opts.showAxes === false
    && opts.showGhost === false && opts.heatmap === false && opts.thickness === 1,
    JSON.stringify(opts));
  check('mặc định: đủ 5 nhóm đều bật', BONE_GROUPS.every((g) => opts.visibleGroups[g] === true), '5 nhóm bật');
}

// ---------- 12) skeleton rỗng / input mảng ----------
{
  const empty = buildSkeletonOverlayData({ bones: [] });
  check('rỗng: 0 khớp 0 đoạn, không throw', empty.stats.joints === 0 && empty.stats.segments === 0 && empty.ghost === null, 'empty ok');
  const arr = buildSkeletonOverlayData(MIX.bones);
  check('input mảng bones trực tiếp cũng nhận', arr.stats.joints === 41, `${arr.stats.joints} khớp`);
  const orphan = buildSkeletonOverlayData({ bones: [
    { name: 'Hips', parent: null, pos: [0, 1, 0] },
    { name: 'Arm', parent: 'KhongTonTai', pos: [0.3, 1, 0] },
  ] });
  check('parent không tồn tại -> khớp vẫn hiện, không có đoạn cha-con', orphan.stats.joints === 2 && orphan.stats.segments === 0, `${orphan.stats.joints} khớp / ${orphan.stats.segments} đoạn`);
}

// ---------- 13) source-level: trang nối đúng ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'mocap-skinbind-bones.js'), 'utf8');
  check('source: module pure — không import three/DOM', !src.includes("from 'three'") && !src.includes('document.'), 'không import three/DOM');
  check('source: BonesOverlay là wrapper (nhận scene + THREE)', src.includes('class BonesOverlay') && src.includes('constructor(scene, THREE)'), 'wrapper class');
  const page = fs.readFileSync(path.join(ROOT, 'js', 'mocap-skinbind-page.js'), 'utf8');
  check('source: page import module xương', page.includes("from '../js/mocap-skinbind-bones.js'") || page.includes("from './mocap-skinbind-bones.js'"), 'page import');
  check('source: page tạo BonesOverlay từ viewer.scene', page.includes('new BonesOverlay(viewer.scene, THREE)'), 'page tạo overlay');
  check('source: page cập nhật overlay mỗi frame (onTick)', page.includes('bonesOverlay.update()'), 'page update');
  const html = fs.readFileSync(path.join(ROOT, 'tools', 'mocap-skinbind.html'), 'utf8');
  check('source: html có panel Viewport xương + danh sách xương',
    html.includes('id="sec-bones"') && html.includes('id="msb-bone-list"') && html.includes('msb-bones-show'),
    'panel ids');
  check('source: html ghi rõ không vẽ nhãn chữ trong viewport', html.includes('không vẽ tên xương') || html.includes('không nhãn'), 'ghi rõ no-label');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Viewport xương trang Motion Capture + Skin Bind Studio (Node, no browser). Xương tối đa: đoạn cha->con + stub xương lá; chấm khớp tô màu theo 5 nhóm (root/spine/arm/leg/finger); tô sáng xương chọn; toggle trục XYZ / ghost nghỉ / heatmap weight / từng nhóm / độ dày / chỉ hiện xương. TUYỆT ĐỐI KHÔNG vẽ tên xương trong viewport 3D (không text/sprite/label) — tên chỉ hiện trong panel/danh sách bên cạnh.',
  groups: BONE_GROUPS.map((g) => ({ group: g, color: '0x' + GROUP_COLORS[g].toString(16), label: GROUP_LABELS[g] })),
  defaults: defaultBonesOptions(),
  samples: { mixamoBones: MIX.bones.length, chibiBones: CHIBI.bones.length },
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
