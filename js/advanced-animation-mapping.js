// advanced-animation-mapping.js — chọn cách map xương khi nhập file.
// Pure, no THREE, no DOM — Node-testable.
// VẤN ĐỀ (audit e4): rig UniRig đặt tên bone_0..bone_33 nên autoMap
// (khớp theo tên) map 0/23. js/mapping.js autoMapByTopology (map theo
// cây xương + vị trí) đã có sẵn nhưng trang này chưa nối. KHÔNG SỬA
// mapping.js (test cũ assert autoMap strict 23/23 Standard 64,
// 19/23 Mixamo — hành vi đó phải giữ). Trang này chọn ở LỚP CỦA MÌNH:
// chỉ khi MỌI tên xương đều dạng bone_N và có vị trí khớp (joints)
// thì dùng topology, còn lại dùng autoMap theo tên như cũ.
import { autoMap, autoMapByTopology } from './mapping.js';

const BONE_N_RE = /^bone_\d+$/;

export function isBoneNNames(boneNames) {
  return Array.isArray(boneNames) && boneNames.length >= 10
    && boneNames.every((n) => BONE_N_RE.test(String(n)));
}

// joints: [{name, parent, position:[x,y,z]}] (worldJoints của trang).
// Trả kết quả như autoMap + {method: 'topology' | 'name'}.
export function chooseRigMapping(boneNames, joints) {
  if (isBoneNNames(boneNames) && Array.isArray(joints) && joints.length) {
    const topo = autoMapByTopology(joints);
    if (topo && topo.mapped > 0) return { ...topo, method: 'topology' };
  }
  return { ...autoMap(boneNames), method: 'name' };
}
