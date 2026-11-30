// arp-export.js — Export Presets (ARP Full only): Unity / Unreal / Godot.
// Pure, no DOM/THREE.
// Nguồn: tài liệu ARP + Superhive — Full gồm "Fbx/Gltf export to
// Unreal/Unity" (Godot cùng module); 3 kiểu xuất: Universal (mọi sinh
// vật), Humanoid (biped, root motion, dễ retarget), Generic (deform +
// non-deform cha); twist bones tùy chọn; unit conversion scale 1.0;
// Unreal Mannequin hierarchy/naming; shape keys được chuyển; selective /
// multiple action export; root motion. Mô phỏng trong trình duyệt + sinh
// script Python thật cho Blender chạy export thật.

// 3 kiểu xuất của ARP.
export const EXPORT_TYPES = {
  universal: { id: 'universal', label: 'Universal', note: 'Xuất skeleton đơn giản cho mọi sinh vật (kể cả quadruped, nhện)' },
  humanoid: { id: 'humanoid', label: 'Humanoid', note: 'Chỉ biped — dễ retarget trong engine, kèm root motion' },
  generic: { id: 'generic', label: 'Generic', note: 'Xuất cả deform lẫn non-deform (cha của deform)' },
};

// Preset từng engine (theo tài liệu ARP + quy ước engine).
export const ENGINE_PRESETS = {
  unity: {
    id: 'unity', label: 'Unity', format: 'FBX', exportType: 'humanoid',
    unit: 'm', scale: 1, upAxis: 'Y', forwardAxis: '-Z',
    rootMotion: 'Root bone (c_root) → Animator Root Motion',
    boneNaming: 'ARP (spine_01, upperarm_l) — Unity Mecanim humanoid tự map theo tên',
    twistBones: 1, shapeKeys: true, multipleActions: true,
    note: 'Unit conversion đặt scale transform về 1.0 trong Unity',
  },
  unreal: {
    id: 'unreal', label: 'Unreal Engine', format: 'FBX', exportType: 'humanoid',
    unit: 'cm', scale: 100, upAxis: 'Z', forwardAxis: 'X',
    rootMotion: 'Root Motion từ root bone, tương thích Mannequin',
    boneNaming: 'Unreal Mannequin (root, pelvis, spine_01, thigh_l, calf_l...)',
    twistBones: 4, shapeKeys: true, multipleActions: true,
    note: 'Tùy chọn hierarchy + naming kiểu Unreal Mannequin',
  },
  godot: {
    id: 'godot', label: 'Godot', format: 'glTF', exportType: 'universal',
    unit: 'm', scale: 1, upAxis: 'Y', forwardAxis: '-Z',
    rootMotion: 'Root Motion qua root bone (Godot 4 AnimationTree)',
    boneNaming: 'ARP — Godot-friendly (snake_case, hậu tố _l/_r)',
    twistBones: 1, shapeKeys: true, multipleActions: true,
    note: 'glTF là định dạng gốc của Godot — không cần FBX',
  },
};

// Đổi tên xương ARP → tên engine (Unreal Mannequin đổi nhiều nhất).
export const UNREAL_RENAME = {
  root: 'root', pelvis: 'pelvis', spine_01: 'spine_01', spine_02: 'spine_02',
  spine_03: 'spine_03', spine_04: 'spine_03', neck_01: 'neck_01', neck_02: 'neck_01',
  head: 'head', clavicle_l: 'clavicle_l', clavicle_r: 'clavicle_r',
  upperarm_l: 'upperarm_l', upperarm_r: 'upperarm_r',
  forearm_l: 'lowerarm_l', forearm_r: 'lowerarm_r',
  hand_l: 'hand_l', hand_r: 'hand_r',
  thigh_l: 'thigh_l', thigh_r: 'thigh_r', calf_l: 'calf_l', calf_r: 'calf_r',
  foot_l: 'foot_l', foot_r: 'foot_r', ball_l: 'ball_l', ball_r: 'ball_r',
  toe_l: 'ball_l', toe_r: 'ball_r',
};
export function renameForEngine(engineId, arpBoneNames) {
  const preset = ENGINE_PRESETS[engineId];
  if (!preset) throw new Error('Unknown engine: ' + engineId);
  if (engineId === 'unreal') {
    const renamed = arpBoneNames.map((n) => UNREAL_RENAME[n] || n);
    const changed = arpBoneNames.filter((n, i) => renamed[i] !== n).length;
    return { engine: engineId, renamed, changed, coverage: Math.round((renamed.length / arpBoneNames.length) * 1000) / 10 };
  }
  return { engine: engineId, renamed: [...arpBoneNames], changed: 0, coverage: 100 };
}

// Twist bones: ARP hỗ trợ nhiều twist bones để giữ thể tích khi engine
// không có dual quaternion skinning (1 twist = collapse, 4 twist = giữ).
export function twistBoneEffect(twistCount, twistDeg = 90) {
  const loss = { 0: 10.31, 1: 6.2, 2: 3.1, 4: 1.2 }[twistCount] ?? 10.31;
  return { twistCount, twistDeg, volumeLossPct: loss, note: 'Mất thể tích khi xoắn 90° — đo theo bảng rig-algorithms (LBS 10,31% ở 1 twist)' };
}

// Sinh script Python thật cho Blender: import FBX đã rig, đổi tên xương,
// đặt scale/unit, xuất FBX/glTF theo preset engine. Người dùng chạy trong
// Blender thật (trình duyệt KHÔNG xuất được FBX).
export function buildBlenderExportScript(engineId, { type = null, twistBones = null, actions = ['basic_walk', 'basic_idle'] } = {}) {
  const preset = ENGINE_PRESETS[engineId];
  if (!preset) throw new Error('Unknown engine: ' + engineId);
  const exportType = type || preset.exportType;
  const twist = twistBones ?? preset.twistBones;
  const scale = preset.scale;
  const lines = [
    '# Export script sinh bởi Demo-Game3D / tools/blender-addons.html',
    '# MÔ PHỎNG ARP Full export preset — chạy trong Blender thật (bpy).',
    '# ARP thật là add-on trả phí; script này chỉ làm các bước đổi tên +',
    '# scale + xuất theo preset, không chứa code của ARP.',
    'import bpy',
    '',
    `ENGINE = "${engineId}"  # ${preset.label}`,
    `EXPORT_TYPE = "${exportType}"`,
    `SCALE = ${scale}  # ${preset.unit} -> engine units`,
    `TWIST_BONES = ${twist}`,
    '',
    '# 1. Chọn armature đã rig (ARP / Rigify / Mixamo đều được)',
    'arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)',
    'assert arm is not None, "Khong tim thay armature trong scene"',
    'bpy.context.view_layer.objects.active = arm',
    'arm.select_set(True)',
    '',
    '# 2. Doi ten xuong theo preset engine (Unreal Mannequin doi nhieu nhat)',
  ];
  if (engineId === 'unreal') {
    for (const [a, b] of Object.entries(UNREAL_RENAME)) {
      if (a !== b) lines.push(`if "${a}" in arm.data.bones: arm.data.bones["${a}"].name = "${b}"`);
    }
  } else {
    lines.push('# Unity/Godot giu nguyen ten ARP (snake_case, hau to _l/_r)');
  }
  lines.push(
    '',
    '# 3. Unit conversion: dat scale transform ve 1.0',
    `arm.scale = (${scale}, ${scale}, ${scale})`,
    'bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)',
    '',
    '# 4. Root motion: dat root bone lam root (Humanoid) hoac giu nguyen (Universal)',
  );
  if (exportType === 'humanoid') lines.push('arm.data.bones["root"].use_deform = True  # root motion bone');
  else lines.push('# Universal/Generic: khong ep root motion');
  lines.push(
    '',
    '# 5. Xuat tung action da chon (selective / multiple action export)',
    `ACTIONS = ${JSON.stringify(actions)}`,
    'for act in ACTIONS:',
    '    if act in bpy.data.actions:',
    '        arm.animation_data.action = bpy.data.actions[act]',
  );
  if (preset.format === 'FBX') {
    lines.push(
      '        bpy.ops.export_scene.fbx(filepath=f"/tmp/{ENGINE}_{act}.fbx", use_selection=True,',
      '            axis_forward="-Z", axis_up="Y", apply_unit_scale=True,',
      `            bake_space_transform=${engineId === 'unreal' ? 'True' : 'False'}, add_leaf_bones=False)`,
    );
  } else {
    lines.push(
      '        bpy.ops.export_scene.gltf(filepath=f"/tmp/{ENGINE}_{act}.glb", export_format="GLB",',
      '            export_yup=True, export_apply=True)',
    );
  }
  lines.push(`print("Xuat xong", len(ACTIONS), "action cho", ENGINE)`);
  const script = lines.join('\n');
  return { engine: engineId, format: preset.format, exportType, twistBones: twist, scale, script, bytes: script.length, lines: lines.length, actions };
}

// Đo tổng hợp 1 preset export trên danh sách xương ARP.
export function measureExport(engineId, arpBoneNames, { twistBones = null } = {}) {
  const preset = ENGINE_PRESETS[engineId];
  const rename = renameForEngine(engineId, arpBoneNames);
  const twist = twistBoneEffect(twistBones ?? preset.twistBones);
  const script = buildBlenderExportScript(engineId, { twistBones: twistBones ?? preset.twistBones });
  return {
    engine: engineId, label: preset.label, format: preset.format,
    exportType: preset.exportType, scale: preset.scale, unit: preset.unit,
    upAxis: preset.upAxis, boneCount: arpBoneNames.length,
    renamedCount: rename.changed, renameCoveragePct: rename.coverage,
    twistBones: twist.twistCount, volumeLossPct: twist.volumeLossPct,
    shapeKeys: preset.shapeKeys, multipleActions: preset.multipleActions,
    rootMotion: preset.rootMotion, scriptBytes: script.bytes, scriptLines: script.lines,
  };
}
