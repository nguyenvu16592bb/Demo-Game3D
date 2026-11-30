// arp-modular.js — Modular Rigging (ARP core, có ở cả Lite lẫn Full).
// Pure, no DOM, no THREE.
// Nguồn: tài liệu ARP (artell.gumroad.com/l/autorigpro; Cinevva 2026):
// "Customize the rig definition in a few clicks: fingers, toes amount,
// spine bones, multiple neck bones, tail, breasts, ears... Duplicate or
// remove limbs to rig spiders, centaurs..." — preset Human, Dog, Horse,
// Bird; module: kilt (váy), spline IK (dây/xúc tu), wings, tail, ears,
// 3-bone IK cho quadruped, bendy-bone chains.
import { generateRig } from './rig.js';

// Mỗi module = danh sách xương (tên ARP-style) + số đoạn + ghi chú.
// bones: tên tương đối; buildCreatureRig sẽ gắn hậu tố phía/bản sao.
export const ARP_MODULES = {
  arm: { id: 'arm', label: 'Tay (arm)', bones: ['upperarm', 'forearm', 'hand'], fingers: true, ik: true, sides: 2, note: 'IK/FK + ngón tay' },
  leg: { id: 'leg', label: 'Chân (leg)', bones: ['thigh', 'calf', 'foot', 'ball', 'toe'], toes: true, ik: true, sides: 2, note: 'IK/FK + ngón chân + Foot Roll' },
  spine: { id: 'spine', label: 'Cột sống (spine)', bones: ['spine_01', 'spine_02', 'spine_03', 'spine_04'], segments: 4, note: 'Số đốt tùy chỉnh 1–5' },
  neck: { id: 'neck', label: 'Cổ nhiều đốt', bones: ['neck_01', 'neck_02'], segments: 2, note: 'Số đốt tùy chỉnh 1–3' },
  head: { id: 'head', label: 'Đầu', bones: ['head'], note: 'Kèm facial rig (xem arp-facial.js)' },
  ear: { id: 'ear', label: 'Tai', bones: ['ear_01', 'ear_02'], sides: 2, note: 'Tai dài (elf/thỏ) hoặc sừng' },
  tail: { id: 'tail', label: 'Đuôi', bones: ['tail_01', 'tail_02', 'tail_03', 'tail_04'], segments: 4, note: 'Số đốt tùy chỉnh 1–6' },
  wing: { id: 'wing', label: 'Cánh', bones: ['wing_01', 'wing_02', 'wing_03', 'wing_04', 'wing_05'], sides: 2, note: 'Cánh lông vũ nâng cao (feather rig)' },
  kilt: { id: 'kilt', label: 'Kilt — váy/áo choàng', bones: ['kilt_01', 'kilt_02', 'kilt_03', 'kilt_04', 'kilt_05', 'kilt_06'], segments: 6, note: 'Rig váy, áo choàng, đầm' },
  spline: { id: 'spline', label: 'Spline IK — dây/xúc tu', bones: ['spline_01', 'spline_02', 'spline_03', 'spline_04', 'spline_05', 'spline_06'], segments: 6, note: 'Dây thừng, xúc tu, cột sống IK' },
  breast: { id: 'breast', label: 'Ngực (breast)', bones: ['breast'], sides: 2, note: 'Xương ngực (tùy chọn)' },
  extraArm: { id: 'extraArm', label: 'Tay phụ (extra arm)', bones: ['upperarm', 'forearm', 'hand'], fingers: true, ik: true, sides: 2, note: 'Nhân đôi tay → quái nhiều tay' },
  extraLeg: { id: 'extraLeg', label: 'Chân phụ (extra leg)', bones: ['thigh', 'calf', 'foot', 'ball', 'toe'], toes: true, ik: true, sides: 2, note: 'Nhân đôi chân → nhện, nhân mã' },
};

// Preset chính thức của ARP: Human, Dog, Horse, Bird.
export const ARP_PRESETS = {
  human: { id: 'human', label: 'Human', modules: { arm: 2, leg: 2, spine: 1, neck: 1, head: 1, ear: 0, tail: 0, wing: 0, kilt: 0, spline: 0 }, fingers: 5, toes: 5 },
  dog: { id: 'dog', label: 'Dog (quadruped)', modules: { arm: 0, leg: 4, spine: 1, neck: 1, head: 1, ear: 2, tail: 1, wing: 0, kilt: 0, spline: 0 }, fingers: 0, toes: 4, ik3: true },
  horse: { id: 'horse', label: 'Horse (quadruped)', modules: { arm: 0, leg: 4, spine: 1, neck: 1, head: 1, ear: 2, tail: 1, wing: 0, kilt: 0, spline: 0 }, fingers: 0, toes: 1, ik3: true },
  bird: { id: 'bird', label: 'Bird (wings)', modules: { arm: 0, leg: 2, spine: 1, neck: 1, head: 1, ear: 0, tail: 1, wing: 2, kilt: 0, spline: 0 }, fingers: 0, toes: 4, ik3: false },
  spider: { id: 'spider', label: 'Nhện (8 chân) — custom', modules: { arm: 0, leg: 8, spine: 1, neck: 0, head: 1, ear: 0, tail: 0, wing: 0, kilt: 0, spline: 0 }, fingers: 0, toes: 1, ik3: true },
  centaur: { id: 'centaur', label: 'Nhân mã (centaur) — custom', modules: { arm: 2, leg: 6, spine: 2, neck: 1, head: 1, ear: 2, tail: 1, wing: 0, kilt: 0, spline: 0 }, fingers: 5, toes: 1, ik3: true },
  dragon: { id: 'dragon', label: 'Rồng (dragon) — custom', modules: { arm: 2, leg: 2, spine: 1, neck: 1, head: 1, ear: 2, tail: 1, wing: 2, kilt: 0, spline: 1 }, fingers: 5, toes: 4, ik3: false },
};

// Xương ngón tay ARP: thumb/index/middle/ring/pinky × 3 đoạn × 2 bên.
export function fingerBones(fingerCount = 5, side = 'l') {
  const names = ['thumb', 'index', 'middle', 'ring', 'pinky'].slice(0, fingerCount);
  const out = [];
  for (const f of names) for (let i = 1; i <= 3; i++) out.push(`${f}_0${i}_${side}`);
  return out;
}
export function toeBones(toeCount = 5, side = 'l') {
  const names = ['toe1', 'toe2', 'toe3', 'toe4', 'toe5'].slice(0, toeCount);
  return names.map((n) => `${n}_${side}`);
}

// Lắp rig sinh vật từ các module: đếm xương, độ sâu chuỗi, module đã chọn.
export function buildCreatureRig(presetId, { height = 1, extraModules = {} } = {}) {
  const t0 = performance.now();
  const preset = ARP_PRESETS[presetId];
  if (!preset) throw new Error('Unknown ARP preset: ' + presetId);
  const modules = { ...preset.modules, ...extraModules };
  const joints = [{ name: 'root', parent: null, position: [0, 0.55 * height, 0], kind: 'deform' }];
  const add = (name, parent, pos) => joints.push({ name, parent, position: pos, kind: 'deform' });
  add('pelvis', 'root', [0, 0.52 * height, 0]);
  const spineN = 2 + (modules.spine - 1);
  for (let i = 1; i <= spineN + 1; i++) add(`spine_0${i}`, i === 1 ? 'pelvis' : `spine_0${i - 1}`, [0, (0.52 + 0.07 * i) * height, 0]);
  if (modules.head) { add('neck_01', `spine_0${spineN + 1}`, [0, 0.82 * height, 0]); add('head', 'neck_01', [0, 0.9 * height, 0]); }
  const limbs = [];
  const sideTag = (i) => (i % 2 === 0 ? 'l' : 'r');
  const addLimb = (kind, idx, baseY) => {
    const s = sideTag(idx);
    const def = ARP_MODULES[kind];
    const isExtra = kind.startsWith('extra');
    const prefix = kind === 'arm' || kind === 'extraArm' ? (isExtra ? 'upperarm2' : 'upperarm') : kind === 'leg' || kind === 'extraLeg' ? (isExtra ? 'thigh2' : 'thigh') : kind;
    const boneName = (b) => (isExtra ? `${b}2_${s}` : `${b}_${s}`);
    let parent = 'pelvis';
    if (kind === 'arm' || kind === 'extraArm') parent = `spine_0${spineN + 1}`;
    def.bones.forEach((b, bi) => {
      add(bi === 0 ? `${prefix}_${s}` : boneName(b), bi === 0 ? parent : boneName(def.bones[bi - 1]), [0.15 * (s === 'l' ? 1 : -1), baseY - 0.12 * bi, 0]);
    });
    limbs.push({ kind, side: s, bones: def.bones.length });
  };
  for (let i = 0; i < (modules.arm || 0) + (modules.extraArm || 0); i++) addLimb(i < (modules.arm || 0) ? 'arm' : 'extraArm', i, 0.78 * height);
  for (let i = 0; i < (modules.leg || 0) + (modules.extraLeg || 0); i++) addLimb(i < (modules.leg || 0) ? 'leg' : 'extraLeg', i, 0.5 * height);
  for (let i = 1; i <= (modules.tail || 0); i++) add(`tail_0${i}`, i === 1 ? 'pelvis' : `tail_0${i - 1}`, [0, 0.5 * height, -0.08 * i]);
  for (const s of ['l', 'r']) {
    if (modules.wing >= (s === 'l' ? 1 : 2) || (modules.wing === 1 && s === 'l')) {
      for (let i = 1; i <= 5; i++) add(`wing_0${i}_${s}`, i === 1 ? `spine_0${spineN + 1}` : `wing_0${i - 1}_${s}`, [0.2 * i, 0.8 * height, 0]);
    }
    if (modules.ear >= (s === 'l' ? 1 : 2) || (modules.ear === 1 && s === 'l')) {
      add(`ear_01_${s}`, 'head', [0.05 * (s === 'l' ? 1 : -1), 0.95 * height, 0]);
      add(`ear_02_${s}`, `ear_01_${s}`, [0.07 * (s === 'l' ? 1 : -1), 1.0 * height, 0]);
    }
  }
  for (let i = 1; i <= (modules.kilt || 0) * 6; i++) add(`kilt_0${i}`, i === 1 ? 'pelvis' : `kilt_0${i - 1}`, [0, (0.5 - 0.05 * i) * height, 0.02]);
  for (let i = 1; i <= (modules.spline || 0) * 6; i++) add(`spline_0${i}`, i === 1 ? 'pelvis' : `spline_0${i - 1}`, [0, (0.5 - 0.04 * i) * height, -0.05 * i]);
  // Ngón tay / ngón chân theo preset.
  let fingerCount = 0;
  if (preset.fingers > 0) { for (const s of ['l', 'r']) { fingerCount += fingerBones(preset.fingers, s).length; fingerBones(preset.fingers, s).forEach((n) => add(n, 'hand_' + s, [0.22 * (s === 'l' ? 1 : -1), 0.45 * height, 0])); } }
  let toeCount = 0;
  if (preset.toes > 0) { for (const s of ['l', 'r']) { toeCount += toeBones(preset.toes, s).length; toeBones(preset.toes, s).forEach((n) => add(n, 'foot_' + s, [0.1 * (s === 'l' ? 1 : -1), 0.03 * height, 0.08])); } }
  return {
    preset: presetId, label: preset.label, height,
    jointCount: joints.length, fingerCount, toeCount,
    limbCount: limbs.length, modules: { ...modules },
    ik3: !!preset.ik3, joints, buildMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}

// Quadruped 26 khớp kiểu soidown (sói 4 chân bọc giáp) — đo theo mẫu đã có:
// root + spine(3) + neck + head + tail(2) + 4 chân × 4 (upper/lower/foot/toe)
// + 2 tai = 26. Smart KHÔNG dùng được cho quadruped (biped-only) — phải
// đặt tay, đúng như tài liệu ARP.
export function buildQuadrupedRig(height = 1, { tailSegments = 2 } = {}) {
  const joints = [];
  const add = (name, parent, pos) => joints.push({ name, parent, position: pos, kind: 'deform' });
  add('root', null, [0, 0.6 * height, 0]);
  add('spine_01', 'root', [0, 0.6 * height, 0.1]);
  add('spine_02', 'spine_01', [0, 0.62 * height, 0.3]);
  add('chest', 'spine_02', [0, 0.62 * height, 0.5]);
  add('neck_01', 'chest', [0, 0.68 * height, 0.6]);
  add('head', 'neck_01', [0, 0.72 * height, 0.72]);
  add('tail_01', 'root', [0, 0.62 * height, -0.15]);
  add('tail_02', 'tail_01', [0, 0.64 * height, -0.3]);
  const legs = [['front_l', 0.45, 1], ['front_r', 0.45, -1], ['hind_l', -0.35, 1], ['hind_r', -0.35, -1]];
  for (const [tag, z, sx] of legs) {
    const parent = tag.startsWith('front') ? 'chest' : 'root';
    add(`thigh_${tag}`, parent, [0.12 * sx, 0.55 * height, z]);
    add(`calf_${tag}`, `thigh_${tag}`, [0.12 * sx, 0.3 * height, z]);
    add(`foot_${tag}`, `calf_${tag}`, [0.12 * sx, 0.05 * height, z]);
    add(`toe_${tag}`, `foot_${tag}`, [0.12 * sx, 0.02 * height, z + 0.06]);
  }
  add('ear_01_l', 'head', [0.05, 0.78 * height, 0.72]);
  add('ear_01_r', 'head', [-0.05, 0.78 * height, 0.72]);
  return { profile: 'arp-quadruped-26', jointCount: joints.length, joints, smartUsable: false, ik3: true, note: 'Smart chỉ dùng cho biped — quadruped đặt xương tay' };
}

// Đo nhanh tất cả preset (dùng cho test + bảng số).
export function measureAllPresets(height = 1) {
  const out = {};
  for (const id of Object.keys(ARP_PRESETS)) out[id] = buildCreatureRig(id, { height });
  out.quadruped26 = buildQuadrupedRig(height);
  return out;
}
