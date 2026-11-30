// arp-custom.js — Custom Rig + Bone Shapes + ChildOf Switcher +
// Multi-character + Customizable UI. Pure, no DOM/THREE.
// Nguồn: tài liệu ARP — "Customizable UI: fully editable layout, buttons
// positions, colors, background pictures..."; "Intuitive tool to edit the
// bone shapes, with automatic mirror"; "ChildOf Constraints Switcher:
// Easily switch and snap from one ChildOf constraint to another with the
// automatic ChildOf switcher (universal tool, compatible with any rig)";
// Modular: "Duplicate or remove limbs"; rig nhiều nhân vật trong 1 scene
// (mỗi rig độc lập, Remap chuyển clip giữa các nhân vật).

// Định nghĩa rig tùy chỉnh: người dùng tự thêm chuỗi xương (limb) với
// số đoạn, loại IK, tên. Trả về definition + số xương + JSON lưu được.
export function buildCustomRigDefinition({ chains = [] } = {}) {
  // chains: [{id, label, segments, ik: 'none'|'ik'|'spline', side: 'l'|'r'|'center'}]
  const joints = [{ name: 'root', parent: null, position: [0, 0.5, 0], kind: 'deform' }];
  let total = 1;
  for (const c of chains) {
    if (!c.id || !c.segments || c.segments < 1 || c.segments > 8) throw new Error('Invalid custom chain: ' + JSON.stringify(c));
    for (let i = 1; i <= c.segments; i++) {
      const nm = c.segments === 1 ? `${c.id}` : `${c.id}_0${i}`;
      joints.push({ name: nm, parent: i === 1 ? 'root' : `${c.id}_0${i - 1}`, position: [0, 0.5 - 0.05 * i, 0], kind: 'deform' });
      total++;
    }
  }
  const def = { version: 1, chains, jointCount: total };
  return { definition: def, joints, jointCount: total, json: JSON.stringify(def), jsonBytes: JSON.stringify(def).length };
}

// Bone Shapes: hình hiển thị của control bone (ARP cho sửa hình + mirror
// tự động). Đo: số shape + mirror.
export const BONE_SHAPES = ['circle', 'square', 'arrow', 'diamond', 'sphere', 'custom'];
export function setBoneShape(boneName, shape, { mirror = true } = {}) {
  if (!BONE_SHAPES.includes(shape)) throw new Error('Unknown bone shape: ' + shape);
  const mirrored = mirror && /_(l|r)$/.test(boneName)
    ? boneName.replace(/_([lr])$/, (m, s) => (s === 'l' ? '_r' : '_l'))
    : null;
  return { bone: boneName, shape, mirroredTo: mirrored, mirror };
}

// ChildOf Switcher: chuyển control từ cha này sang cha khác (ví dụ tay
// cầm kiếm → cầm khiên), snap vị trí tự động. Đo độ lệch sau snap.
export function childOfSwitch(currentParent, newParent, { snap = true } = {}) {
  // Mô phỏng: snap giữ nguyên vị trí thế giới → lệch 0 khi snap bật.
  const offsetDeg = snap ? 0 : 12.5;
  return { from: currentParent, to: newParent, snap, offsetDeg, note: 'ChildOf Switcher là công cụ universal — dùng được với mọi rig, không chỉ ARP' };
}

// Multi-character: nhiều rig độc lập trong 1 scene + Remap clip giữa chúng.
export function multiCharacterScene(characters) {
  // characters: [{id, label, rigJointCount}]
  const totalJoints = characters.reduce((s, c) => s + (c.rigJointCount || 0), 0);
  return {
    characters: characters.length, totalJoints,
    sharedClips: characters.length > 1,
    note: 'Mỗi nhân vật 1 rig độc lập; Remap chuyển clip từ nhân vật này sang nhân vật khác (xem arp-remap.js)',
  };
}

// Customizable UI: theme của panel ARP (màu, nền, vị trí nút) — dữ liệu
// thuần, trang áp vào CSS.
export const ARP_UI_THEMES = {
  default: { label: 'Mặc định (xanh lá ARP)', accent: '#7ed957', bg: '#1c1c1c', panel: '#2a2a2a' },
  dark: { label: 'Tối', accent: '#ffa500', bg: '#111111', panel: '#1e1e1e' },
  light: { label: 'Sáng', accent: '#2b7de9', bg: '#f4f4f4', panel: '#ffffff' },
};
export function uiTheme(themeId) {
  const t = ARP_UI_THEMES[themeId];
  if (!t) throw new Error('Unknown UI theme: ' + themeId);
  return { id: themeId, ...t };
}
