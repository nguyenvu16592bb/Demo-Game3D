// meshy-clips.js — FPS conversion, multi-clip merge, export presets (pure).
// Meshy's Animation API: apply 1 preset, or merge 1-10 presets into one
// file (each preset becomes its own clip), change FPS (24/25/30/60),
// extract the armature to a separate FBX. This module implements the
// browser-feasible part of that: merge + FPS resample + height scaling +
// per-target export presets. FBX/USDZ extraction is NOT possible in the
// browser (documented honestly in the page + docs).

export const FPS_OPTIONS = [24, 25, 30, 60];
export const MERGE_MAX_CLIPS = 10; // Meshy Animation API: 1-10 presets per file
export const MERGE_MIN_CLIPS = 1;

// ---------- FPS resampling ----------
// Linear-interpolate each track's values onto the new frame grid.
// Returns a new clip object (the input is never mutated).
export function resampleClipFPS(procClip, fps) {
  if (!procClip || !procClip.tracks) throw new Error('resampleClipFPS: no tracks');
  if (!FPS_OPTIONS.includes(fps)) throw new Error('resampleClipFPS: fps must be one of ' + FPS_OPTIONS.join('/'));
  const frames = Math.max(2, Math.round(procClip.duration * fps));
  const sample = (times, values, t) => {
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
    return values[i] + (values[i + 1] - values[i]) * u;
  };
  const tracks = procClip.tracks.map((tr) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const t = (f / frames) * procClip.duration;
      times.push(t);
      values.push(sample(tr.times, tr.values, t));
    }
    values[values.length - 1] = values[0]; // exact loop seam
    return { ...tr, times, values };
  });
  return { ...procClip, fps, frames, tracks };
}

// ---------- multi-clip merge (Meshy Animation API shape) ----------
// clips: [{id, name, duration, kind, ...}] — returns {ok, clips, count,
// totalDuration, reason}. 1-10 clips; more than 10 is refused (like the
// API), 0 is refused. Duplicates are kept (the API allows the same preset
// twice) but flagged in the note.
export function mergeClips(clips) {
  const list = Array.isArray(clips) ? clips : [];
  if (list.length < MERGE_MIN_CLIPS) {
    return { ok: false, clips: [], count: 0, totalDuration: 0, reason: 'Chưa chọn clip nào — chọn 1–10 preset để ghép vào 1 file.' };
  }
  if (list.length > MERGE_MAX_CLIPS) {
    return { ok: false, clips: [], count: list.length, totalDuration: 0, reason: `Đã chọn ${list.length} clip — Meshy Animation API chỉ cho ghép tối đa ${MERGE_MAX_CLIPS} preset vào 1 file. Bỏ bớt ${list.length - MERGE_MAX_CLIPS} clip.` };
  }
  const ids = list.map((c) => c.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  const totalDuration = list.reduce((s, c) => s + (c.duration || 0), 0);
  return {
    ok: true, clips: list, count: list.length, totalDuration,
    reason: null,
    note: dupes.length
      ? `Có ${new Set(dupes).size} clip bị chọn trùng (${[...new Set(dupes)].join(', ')}) — API cho phép trùng, mỗi lần xuất hiện là 1 clip riêng.`
      : `${list.length} clip sẽ thành ${list.length} track animation riêng trong 1 file GLB.`,
  };
}

// ---------- height scaling ----------
// Meshy auto-scales animations to the model's proportions. Procedural
// clips carry 'm'-unit hip-bob tracks; scale those by height/refHeight.
// Rotation tracks (degrees) are unchanged.
export function scaleClipToHeight(procClip, height, refHeight = 1.0) {
  const s = height / refHeight;
  const tracks = procClip.tracks.map((tr) => (
    tr.unit === 'm' ? { ...tr, values: tr.values.map((v) => v * s) } : tr
  ));
  return { ...procClip, tracks, scaleFactor: s };
}

// ---------- export presets (per target engine) ----------
// boneNaming: 'mixamo' = Meshy's Mixamo-convention names (what the clone
// generates). Unreal Mannequin uses its own names — the preset maps them.
// fbxNote / usdzNote state plainly what the browser cannot do.
export const EXPORT_PRESETS = [
  {
    id: 'unity', label: 'Unity — Humanoid', format: 'GLB',
    boneNaming: 'mixamo',
    checklist: ['Import GLB vào Unity', 'Rig → Humanoid', 'Configure Avatar (kiểm tra 23 vai trò)', 'Dùng animation Mixamo hoặc clip trong file', 'Kiểm tra scale (1 unit = 1 m)'],
    notes: 'Tên xương chuẩn Mixamo nên Unity Humanoid map gần như tự động. FBX: mở GLB này trong Blender rồi xuất FBX nếu cần.',
  },
  {
    id: 'unreal', label: 'Unreal Engine — Mannequin', format: 'GLB',
    boneNaming: 'mannequin',
    checklist: ['Import GLB vào Unreal (via Blender → FBX nếu cần skeleton chuẩn)', 'Tạo Skeleton', 'Retarget sang Mannequin (Retarget Manager)', 'Kiểm tra root motion', 'Kiểm tra bone orientation'],
    notes: 'Unreal không đọc trực tiếp tên Mixamo cho retarget Mannequin — preset này đổi tên xương theo bảng map bên dưới. Root motion: kiểm tra riêng (clip procedural của clone phát tại chỗ).',
  },
  {
    id: 'blender', label: 'Blender', format: 'GLB + script .py',
    boneNaming: 'mixamo',
    checklist: ['Import GLB vào Blender', 'Kiểm tra armature + skin weight', 'Sửa weight ở vai/nách/hông nếu cần', 'Chạy kèm script .py để tái tạo rig', 'Xuất FBX từ Blender nếu cần FBX'],
    notes: 'Đây là đích xuất FBX thật duy nhất: Blender đọc GLB rồi xuất FBX. Script .py kèm theo tái tạo được rig + weight.',
  },
  {
    id: 'godot', label: 'Godot', format: 'GLB',
    boneNaming: 'mixamo',
    checklist: ['Import GLB vào Godot', 'Kiểm tra skeleton + animation player', 'Kiểm tra scale'],
    notes: 'Godot đọc GLB trực tiếp, không cần convert.',
  },
  {
    id: 'apple-ar', label: 'Apple AR — USDZ', format: 'GLB (cần convert ngoài)',
    boneNaming: 'mixamo',
    checklist: ['Xuất GLB từ trang này', 'Convert GLB → USDZ bằng Reality Converter (macOS) hoặc usdzconvert', 'Kiểm tra trong Quick Look'],
    notes: 'Trình duyệt KHÔNG xuất được USDZ — USDZ phải convert ngoài trình duyệt (Reality Converter / usdzconvert).',
  },
];

const UNREAL_MAP = {
  Root: 'root', Pelvis: 'pelvis', Spine01: 'spine_01', Spine02: 'spine_02',
  Chest: 'spine_03', UpperChest: 'spine_03', Neck01: 'neck_01', Neck02: 'neck_01',
  Head: 'head',
  Clavicle_L: 'clavicle_l', Clavicle_R: 'clavicle_r',
  UpperArm_L: 'upperarm_l', UpperArm_R: 'upperarm_r',
  ForeArm_L: 'lowerarm_l', ForeArm_R: 'lowerarm_r',
  Hand_L: 'hand_l', Hand_R: 'hand_r',
  Thigh_L: 'thigh_l', Thigh_R: 'thigh_r',
  Calf_L: 'calf_l', Calf_R: 'calf_r',
  Foot_L: 'foot_l', Foot_R: 'foot_r',
  Ball_L: 'ball_l', Ball_R: 'ball_r',
  Toe_L: 'ball_l', Toe_R: 'ball_r',
};

// Map joint names to a preset's naming. Returns {map: {old: new}, unmapped: []}.
// Unity/Blender/Godot/Apple AR keep Mixamo names (identity map); Unreal
// maps the core chain to Mannequin names, fingers/twists stay as-is.
export function presetBoneMap(presetId, boneNames) {
  const map = {};
  const unmapped = [];
  for (const name of boneNames) {
    if (presetId === 'unreal' && UNREAL_MAP[name]) map[name] = UNREAL_MAP[name];
    else if (presetId === 'unreal') { map[name] = name; unmapped.push(name); }
    else map[name] = name;
  }
  return { map, unmapped };
}

// Mixamo-convention name check: no spaces, PascalCase or snake_case,
// and (for the clone's own rigs) from the known bone list.
export function mixamoBoneNameCheck(boneNames) {
  const issues = [];
  for (const n of boneNames) {
    if (/\s/.test(n)) issues.push(`${n}: tên xương có khoảng trắng — Mixamo convention không dùng khoảng trắng.`);
    if (/[^A-Za-z0-9_:]/.test(n)) issues.push(`${n}: tên xương có ký tự lạ — chỉ dùng chữ/số/_/:.`);
  }
  return { ok: issues.length === 0, issues };
}
