// rigalgo-modular.js — Procedural / Modular rig builder (Rumba-style).
// A rig is assembled from independent Skeleton Modules, each with its
// own joints + controllers. Modules can be added or removed WITHOUT
// rebuilding the whole rig: adding a module only appends its joints
// (existing joint positions never move), removing one only drops its
// joints. Core modules (spine / arms / legs) place their joints from
// js/rig.js generateRig() so they match the rest of the clone; hair and
// skirt modules are computed from the head/hip positions.
// Pure (no DOM, no THREE).
import { generateRig } from './rig.js';

// Each module: id, label, kind, joints(height, rigJoints) -> [{name, parent, position}],
// controllers: [{name, type, target}].
export const MODULES = {
  spine: {
    id: 'spine', label: 'Cột sống', kind: 'core',
    joints: ['Pelvis', 'Spine01', 'Spine02', 'Chest', 'UpperChest', 'Neck01', 'Neck02', 'Head'],
    controllers: [{ name: 'COG', type: 'main', target: 'Pelvis' }, { name: 'Chest_Ctrl', type: 'fk', target: 'Chest' }],
  },
  armL: {
    id: 'armL', label: 'Tay trái', kind: 'core',
    joints: ['Clavicle_L', 'UpperArm_L', 'ForeArm_L', 'Hand_L', 'UpperArmTwist_L', 'ForeArmTwist_L'],
    controllers: [{ name: 'IK_Hand_L', type: 'ik', target: 'Hand_L' }, { name: 'FK_Arm_L', type: 'fk', target: 'UpperArm_L' }],
  },
  armR: {
    id: 'armR', label: 'Tay phải', kind: 'core',
    joints: ['Clavicle_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R', 'UpperArmTwist_R', 'ForeArmTwist_R'],
    controllers: [{ name: 'IK_Hand_R', type: 'ik', target: 'Hand_R' }, { name: 'FK_Arm_R', type: 'fk', target: 'UpperArm_R' }],
  },
  legL: {
    id: 'legL', label: 'Chân trái', kind: 'core',
    joints: ['Thigh_L', 'Calf_L', 'Foot_L', 'Talus_L', 'Calcaneus_L', 'MidFoot_L', 'Ball_L'],
    controllers: [{ name: 'IK_Foot_L', type: 'ik', target: 'Foot_L' }, { name: 'FootRoll_L', type: 'footroll', target: 'Foot_L' }],
  },
  legR: {
    id: 'legR', label: 'Chân phải', kind: 'core',
    joints: ['Thigh_R', 'Calf_R', 'Foot_R', 'Talus_R', 'Calcaneus_R', 'MidFoot_R', 'Ball_R'],
    controllers: [{ name: 'IK_Foot_R', type: 'ik', target: 'Foot_R' }, { name: 'FootRoll_R', type: 'footroll', target: 'Foot_R' }],
  },
  hair: {
    id: 'hair', label: 'Tóc', kind: 'extra',
    joints: ['HairRoot', 'Hair01', 'Hair02', 'Hair03'],
    controllers: [{ name: 'Hair_Ctrl', type: 'spring', target: 'Hair01' }],
  },
  skirt: {
    id: 'skirt', label: 'Váy', kind: 'extra',
    joints: ['SkirtFront', 'SkirtBack', 'Skirt_L', 'Skirt_R', 'SkirtHemFront', 'SkirtHemBack'],
    controllers: [{ name: 'Skirt_Ctrl', type: 'cloth', target: 'SkirtFront' }],
  },
};
export const CORE_MODULES = ['spine', 'armL', 'armR', 'legL', 'legR'];
export const EXTRA_MODULES = ['hair', 'skirt'];

// Positions for the hair/skirt modules, computed from the head/hip
// positions of the core rig (fractions of height H).
function extraJointPositions(name, H, headPos, hipPos) {
  switch (name) {
    case 'HairRoot': return [headPos[0], headPos[1] - 0.02 * H, headPos[2] - 0.01 * H];
    case 'Hair01': return [headPos[0], headPos[1] + 0.02 * H, headPos[2] - 0.03 * H];
    case 'Hair02': return [headPos[0], headPos[1] + 0.01 * H, headPos[2] - 0.07 * H];
    case 'Hair03': return [headPos[0], headPos[1] - 0.03 * H, headPos[2] - 0.10 * H];
    case 'SkirtFront': return [0, hipPos[1] - 0.02 * H, 0.06 * H];
    case 'SkirtBack': return [0, hipPos[1] - 0.02 * H, -0.06 * H];
    case 'Skirt_L': return [0.07 * H, hipPos[1] - 0.02 * H, 0];
    case 'Skirt_R': return [-0.07 * H, hipPos[1] - 0.02 * H, 0];
    case 'SkirtHemFront': return [0, hipPos[1] - 0.22 * H, 0.08 * H];
    case 'SkirtHemBack': return [0, hipPos[1] - 0.22 * H, -0.08 * H];
    default: return null;
  }
}
const EXTRA_PARENTS = {
  HairRoot: 'Head', Hair01: 'HairRoot', Hair02: 'Hair01', Hair03: 'Hair02',
  SkirtFront: 'Pelvis', SkirtBack: 'Pelvis', Skirt_L: 'Pelvis', Skirt_R: 'Pelvis',
  SkirtHemFront: 'SkirtFront', SkirtHemBack: 'SkirtBack',
};

export function buildModularRig(moduleIds, height = 1.0) {
  const H = height;
  const tpl = generateRig('standard64', H);
  const byName = new Map(tpl.joints.map((j) => [j.name, j]));
  const headPos = byName.get('Head')?.position || [0, 0.90 * H, 0];
  const hipPos = byName.get('Pelvis')?.position || [0, 0.52 * H, 0];
  const joints = [];
  const seen = new Set();
  const modules = [];
  for (const id of moduleIds) {
    const mod = MODULES[id];
    if (!mod) continue;
    modules.push(id);
    for (const name of mod.joints) {
      if (seen.has(name)) continue;
      seen.add(name);
      let j = byName.get(name);
      if (j) joints.push({ name, parent: j.parent, position: [...j.position], module: id });
      else {
        const pos = extraJointPositions(name, H, headPos, hipPos);
        if (!pos) continue;
        joints.push({ name, parent: EXTRA_PARENTS[name] || null, position: pos, module: id });
      }
    }
  }
  const controllers = modules.flatMap((id) =>
    MODULES[id].controllers.map((c) => ({ ...c, module: id })));
  return { modules, jointCount: joints.length, joints, controllers, height: H };
}

// Add a module: existing joints are returned UNCHANGED (same objects,
// same positions) — only the new module's joints are appended.
export function addModule(rig, moduleId, height = 1.0) {
  if (rig.modules.includes(moduleId)) return { rig, added: 0, alreadyPresent: true };
  const built = buildModularRig([...rig.modules, moduleId], height);
  return { rig: built, added: built.jointCount - rig.jointCount, alreadyPresent: false };
}

export function removeModule(rig, moduleId) {
  if (!rig.modules.includes(moduleId)) return { rig, removed: 0, missing: true };
  const joints = rig.joints.filter((j) => j.module !== moduleId);
  const modules = rig.modules.filter((m) => m !== moduleId);
  const controllers = rig.controllers.filter((c) => c.module !== moduleId);
  return {
    rig: { modules, jointCount: joints.length, joints, controllers, height: rig.height },
    removed: rig.jointCount - joints.length, missing: false,
  };
}

export function moduleSummary(rig) {
  const byModule = {};
  for (const j of rig.joints) byModule[j.module] = (byModule[j.module] || 0) + 1;
  return {
    modules: [...rig.modules],
    jointCount: rig.jointCount,
    controllers: rig.controllers.length,
    perModule: byModule,
  };
}
