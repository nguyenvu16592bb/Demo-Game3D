// meshy-generator.js — extended procedural sample-character generator (pure).
// Builds parametric character SPECS (no THREE dependency) that the page turns
// into THREE primitives. Honest note: this is NOT Meshy's Text-to-3D /
// Image-to-3D — those need a Meshy account + credits and do not run in a
// browser. The generator only makes local procedural stand-ins so the
// pipeline can be demoed without an external file.

// ---------- species catalogue ----------
// proportions are fractions of height H (humanoid) or body length L (quadruped).
export const CHARACTER_SPECIES = {
  human: { label: 'Người', kind: 'humanoid', headRatio: 0.13, shoulderW: 0.26, hipW: 0.20, legLen: 0.50, armLen: 0.42, skin: '#e8b98a', shirt: '#3b82f6', accessories: [] },
  orc: { label: 'Orc', kind: 'humanoid', headRatio: 0.16, shoulderW: 0.36, hipW: 0.26, legLen: 0.46, armLen: 0.46, skin: '#7da05c', shirt: '#5b3a29', accessories: ['horns', 'shoulder_spikes', 'tusks'] },
  elf: { label: 'Elf', kind: 'humanoid', headRatio: 0.12, shoulderW: 0.22, hipW: 0.17, legLen: 0.53, armLen: 0.44, skin: '#f0c8a0', shirt: '#2e7d5b', accessories: ['long_ears'] },
  robot: { label: 'Robot', kind: 'humanoid', headRatio: 0.14, shoulderW: 0.30, hipW: 0.24, legLen: 0.48, armLen: 0.44, skin: '#9aa3ad', shirt: '#374151', accessories: ['antenna', 'chest_light'] },
  cat: { label: 'Mèo', kind: 'quadruped', headRatio: 0.16, shoulderW: 0.20, hipW: 0.20, legLen: 0.35, armLen: 0.35, skin: '#d9a066', shirt: '#b45309', accessories: ['pointed_ears', 'tail'] },
  wolf: { label: 'Sói', kind: 'quadruped', headRatio: 0.15, shoulderW: 0.22, hipW: 0.22, legLen: 0.42, armLen: 0.42, skin: '#8a8f98', shirt: '#4b5563', accessories: ['pointed_ears', 'tail'] },
};
export const SPECIES_IDS = Object.keys(CHARACTER_SPECIES);

export const POSES = {
  A: { label: 'A-pose (tay dang ~30°)', armAngleDeg: 30, legSpreadDeg: 8 },
  T: { label: 'T-pose (tay ngang)', armAngleDeg: 90, legSpreadDeg: 6 },
  relaxed: { label: 'Thả lỏng (tay xuôi)', armAngleDeg: 8, legSpreadDeg: 4 },
};

export function generateSampleSpec(speciesId, opts = {}) {
  const base = CHARACTER_SPECIES[speciesId];
  if (!base) throw new Error(`unknown species: ${speciesId}`);
  const height = opts.height != null ? opts.height : (base.kind === 'quadruped' ? 0.7 : 1.7);
  const headRatio = opts.headRatio != null ? opts.headRatio : base.headRatio;
  const pose = POSES[opts.pose] ? opts.pose : 'A';
  const accessories = opts.accessories != null ? opts.accessories : base.accessories.slice();
  if (height <= 0 || height > 3) throw new Error('height must be 0 < h <= 3 m');
  if (headRatio < 0.08 || headRatio > 0.30) throw new Error('headRatio must be 0.08..0.30');
  const spec = {
    species: speciesId, label: base.label, kind: base.kind, height,
    headRatio, headHeight: height * headRatio,
    shoulderW: height * base.shoulderW, hipW: height * base.hipW,
    legLen: height * base.legLen, armLen: height * base.armLen,
    skin: opts.skin || base.skin, shirt: opts.shirt || base.shirt,
    pose, armAngleDeg: POSES[pose].armAngleDeg, legSpreadDeg: POSES[pose].legSpreadDeg,
    accessories,
  };
  if (base.kind === 'quadruped') {
    spec.bodyLength = height * 1.5; spec.bodyHeight = height * 0.42; spec.tailLen = height * 0.55;
  }
  return spec;
}

// Primitives the controller turns into THREE meshes.
// { type: 'sphere'|'cylinder'|'box'|'cone', center:[x,y,z],
//   size: sphere [rx,ry,rz] | cylinder [rTop,rBottom,height] | box [sx,sy,sz] | cone [radius,height,radius],
//   color, part, rot?: [degX,degY,degZ] }
export function specToPrimitives(spec) {
  const H = spec.height, parts = [];
  const headR = spec.headHeight / 2;
  const headY = H - headR;
  if (spec.kind === 'quadruped') {
    const L = spec.bodyLength, bh = spec.bodyHeight, legR = spec.legLen * 0.10;
    parts.push({ type: 'sphere', center: [0, spec.legLen + bh * 0.45, 0], size: [L / 2, bh / 2, bh * 0.42], color: spec.skin, part: 'body' });
    parts.push({ type: 'sphere', center: [0, spec.legLen + bh * 0.75, L / 2], size: [headR * 1.1, headR * 1.1, headR * 1.1], color: spec.skin, part: 'head' });
    parts.push({ type: 'cylinder', center: [0, spec.legLen + bh * 0.6, L / 2 + headR * 0.6], size: [headR * 0.55, headR * 0.55, headR * 1.1], color: spec.skin, part: 'neck' });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      parts.push({ type: 'cylinder', center: [sx * spec.shoulderW * 0.32, spec.legLen / 2, sz * L * 0.32], size: [legR, legR, spec.legLen], color: spec.skin, part: sx < 0 ? 'legL' : 'legR' });
    }
    if (spec.accessories.includes('tail')) parts.push({ type: 'cone', center: [0, spec.legLen + bh * 0.6, -L / 2 - spec.tailLen / 2], size: [bh * 0.12, spec.tailLen, bh * 0.12], color: spec.skin, part: 'tail', rot: [-90, 0, 0] });
    if (spec.accessories.includes('pointed_ears')) for (const sx of [-1, 1]) parts.push({ type: 'cone', center: [sx * headR * 0.6, headY + headR * 0.9, L / 2], size: [headR * 0.35, headR * 0.9, headR * 0.35], color: spec.skin, part: 'ear' });
    return parts;
  }
  // humanoid — arms hang at the pose angle (A ~30°, T 90°, relaxed 8°).
  // dir for the right arm (sx=+1): (sin a, -cos a); rotZ maps +Y onto dir.
  const torsoH = H - spec.headHeight - spec.legLen;
  const aRad = (spec.armAngleDeg * Math.PI) / 180;
  const shoulderY = spec.legLen + torsoH - 0.02;
  parts.push({ type: 'sphere', center: [0, headY, 0], size: [headR, headR * 1.08, headR * 0.95], color: spec.skin, part: 'head' });
  parts.push({ type: 'cylinder', center: [0, headY - headR - 0.02, 0], size: [headR * 0.42, headR * 0.42, headR * 0.5], color: spec.skin, part: 'neck' });
  parts.push({ type: 'box', center: [0, spec.legLen + torsoH / 2, 0], size: [spec.shoulderW, torsoH, spec.shoulderW * 0.55], color: spec.shirt, part: 'torso' });
  const armR = spec.shoulderW * 0.09;
  for (const sx of [-1, 1]) {
    const dirX = sx * Math.sin(aRad), dirY = -Math.cos(aRad);
    const cx = sx * spec.shoulderW * 0.5 + (dirX * spec.armLen) / 2;
    const cy = shoulderY + (dirY * spec.armLen) / 2;
    const rotZ = sx > 0 ? 180 + spec.armAngleDeg : 180 - spec.armAngleDeg;
    parts.push({ type: 'cylinder', center: [cx, cy, 0], size: [armR, armR, spec.armLen], color: spec.skin, part: sx < 0 ? 'armL' : 'armR', rot: [0, 0, rotZ] });
    parts.push({ type: 'sphere', center: [cx + (dirX * spec.armLen) / 2, cy + (dirY * spec.armLen) / 2, 0], size: [armR * 1.1, armR * 1.1, armR * 1.1], color: spec.skin, part: 'hand' });
    parts.push({ type: 'cylinder', center: [sx * spec.shoulderW * 0.30, spec.legLen / 2, 0], size: [armR * 1.3, armR * 1.3, spec.legLen], color: spec.skin, part: sx < 0 ? 'legL' : 'legR' });
    // Toe box forward (+z) — facing cue for detectFacing.
    parts.push({ type: 'box', center: [sx * spec.shoulderW * 0.30, 0.02 * H, 0.05 * H], size: [0.07 * H, 0.04 * H, 0.06 * H], color: spec.skin, part: 'toe' });
  }
  if (spec.accessories.includes('horns')) for (const sx of [-1, 1]) parts.push({ type: 'cone', center: [sx * headR * 0.8, headY + headR * 0.9, 0], size: [headR * 0.22, headR * 1.1, headR * 0.22], color: '#e5e0d0', part: 'horn' });
  if (spec.accessories.includes('long_ears')) for (const sx of [-1, 1]) parts.push({ type: 'cone', center: [sx * headR * 1.15, headY + headR * 0.2, 0], size: [headR * 0.18, headR * 1.4, headR * 0.18], color: spec.skin, part: 'ear' });
  if (spec.accessories.includes('shoulder_spikes')) for (const sx of [-1, 1]) parts.push({ type: 'cone', center: [sx * spec.shoulderW * 0.55, spec.legLen + torsoH - 0.03, 0], size: [armR * 0.9, armR * 2.4, armR * 0.9], color: '#6b7280', part: 'spike' });
  if (spec.accessories.includes('tusks')) for (const sx of [-1, 1]) parts.push({ type: 'cone', center: [sx * headR * 0.35, headY - headR * 0.55, headR * 0.8], size: [headR * 0.10, headR * 0.5, headR * 0.10], color: '#f5f0e0', part: 'tusk' });
  if (spec.accessories.includes('antenna')) parts.push({ type: 'cylinder', center: [0, headY + headR * 1.1, 0], size: [headR * 0.06, headR * 0.06, headR * 0.9], color: '#6b7280', part: 'antenna' });
  if (spec.accessories.includes('chest_light')) parts.push({ type: 'sphere', center: [0, spec.legLen + torsoH * 0.7, spec.shoulderW * 0.28], size: [headR * 0.25, headR * 0.25, headR * 0.12], color: '#22d3ee', part: 'light' });
  return parts;
}

// ---------- quadruped species presets (item 8) ----------
// Proportions differ per species; Meshy real only has Walking for quadruped —
// trot/gallop/idle/sit below are CLONE extras, labelled as such in the UI.
export const QUADRUPED_SPECIES = {
  dog: { label: 'Chó', height: 0.55, bodyLength: 0.85, legLen: 0.30, neckLen: 0.22, tailLen: 0.35 },
  cat: { label: 'Mèo', height: 0.35, bodyLength: 0.55, legLen: 0.20, neckLen: 0.16, tailLen: 0.40 },
  wolf: { label: 'Sói', height: 0.80, bodyLength: 1.15, legLen: 0.45, neckLen: 0.30, tailLen: 0.45 },
  horse: { label: 'Ngựa', height: 1.60, bodyLength: 2.10, legLen: 0.95, neckLen: 0.60, tailLen: 0.80 },
};
export const QUADRUPED_SPECIES_IDS = Object.keys(QUADRUPED_SPECIES);

// Quadruped procedural clips. Track bone keys are the quadruped role keys
// (legFL/legFR/legBL/legBR/spine/head) — the page maps them through
// quadrupedRoleMap(). Gaits: walk = 4-beat, trot = diagonal pairs in phase,
// gallop = rotary (front pair then back pair), idle = breathing + tail,
// sit = hind legs fold (ease bump).
export const QUAD_CLIPS = [
  { id: 'quad_walk', name: 'Quadruped Walk', kind: 'quad_walk', duration: 2.0, meshyReal: true, note: 'Meshy thật có sẵn' },
  { id: 'quad_run', name: 'Quadruped Run', kind: 'quad_run', duration: 1.6, meshyReal: true, note: 'Meshy thật có sẵn (khi tạo được)' },
  { id: 'quad_trot', name: 'Trot (chạy nước kiệu)', kind: 'quad_trot', duration: 1.2, meshyReal: false, note: 'CLONE extra — Meshy thật chỉ có walking' },
  { id: 'quad_gallop', name: 'Gallop (phi nước đại)', kind: 'quad_gallop', duration: 1.0, meshyReal: false, note: 'CLONE extra — Meshy thật chỉ có walking' },
  { id: 'quad_idle', name: 'Quadruped Idle', kind: 'quad_idle', duration: 2.4, meshyReal: false, note: 'CLONE extra — Meshy thật chỉ có walking' },
  { id: 'quad_sit', name: 'Sit (ngồi)', kind: 'quad_sit', duration: 2.0, meshyReal: false, note: 'CLONE extra — Meshy thật chỉ có walking' },
];
export const QUAD_CLIP_KINDS = {
  quad_walk: [
    { bone: 'legFL', axis: 'x', amp: 24, cycles: 1, phase: 0 },
    { bone: 'legBR', axis: 'x', amp: 24, cycles: 1, phase: 0 },
    { bone: 'legFR', axis: 'x', amp: 24, cycles: 1, phase: 0.5 },
    { bone: 'legBL', axis: 'x', amp: 24, cycles: 1, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 3, cycles: 1, phase: 0 },
  ],
  quad_run: [
    { bone: 'legFL', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'legBR', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'legFR', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'legBL', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 1, phase: 0 },
    { bone: 'head', axis: 'x', amp: 6, cycles: 1, phase: 0.25 },
  ],
  quad_trot: [
    { bone: 'legFL', axis: 'x', amp: 32, cycles: 1, phase: 0 },
    { bone: 'legBR', axis: 'x', amp: 32, cycles: 1, phase: 0 },
    { bone: 'legFR', axis: 'x', amp: 32, cycles: 1, phase: 0.5 },
    { bone: 'legBL', axis: 'x', amp: 32, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
  ],
  quad_gallop: [
    { bone: 'legFL', axis: 'x', amp: 48, cycles: 1, phase: 0 },
    { bone: 'legFR', axis: 'x', amp: 48, cycles: 1, phase: 0.08 },
    { bone: 'legBL', axis: 'x', amp: 48, cycles: 1, phase: 0.5 },
    { bone: 'legBR', axis: 'x', amp: 48, cycles: 1, phase: 0.58 },
    { bone: 'spine', axis: 'x', amp: 16, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.08, cycles: 1, phase: 0, unit: 'm' },
  ],
  quad_idle: [
    { bone: 'spine', axis: 'x', amp: 2, cycles: 1, phase: 0 },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
    { bone: 'legFL', axis: 'x', amp: 1, cycles: 1, phase: 0 },
  ],
  quad_sit: [
    { bone: 'legBL', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'legBR', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: -8, cycles: 1, phase: 0, ease: true },
  ],
};

export function generateQuadrupedClip(kind, duration) {
  const tracks = QUAD_CLIP_KINDS[kind];
  if (!tracks) throw new Error(`unknown quad clip kind: ${kind}`);
  const fps = 24;
  const frames = Math.max(2, Math.round(duration * fps));
  const out = tracks.map((t) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const u = f / frames;
      const ang = 2 * Math.PI * t.cycles * u + t.phase * 2 * Math.PI;
      const v = t.ease ? t.amp * (1 - Math.cos(2 * Math.PI * u)) / 2 : Math.sin(ang) * t.amp;
      times.push(u * duration);
      values.push(v);
    }
    values[values.length - 1] = values[0];
    return { bone: t.bone, axis: t.axis, unit: t.unit || 'deg', times, values };
  });
  return { id: kind, name: (QUAD_CLIPS.find((c) => c.kind === kind) || {}).name || kind, duration, kind, fps, frames, procedural: true, tracks: out };
}

// Gait phase check (pure, testable): in trot the diagonal pair FL+BR must be
// in phase (same sign of value at the same time) and opposite to FR+BL.
export function gaitDiagonalSync(clip) {
  const byBone = {};
  for (const t of clip.tracks) byBone[t.bone] = t;
  if (!byBone.legFL || !byBone.legBR || !byBone.legFR || !byBone.legBL) return null;
  const mid = Math.floor(clip.frames / 4);
  const v = (b) => byBone[b].values[mid];
  const diagInPhase = Math.sign(v('legFL')) === Math.sign(v('legBR'));
  const diagOpposite = Math.sign(v('legFL')) === -Math.sign(v('legFR'));
  return { diagInPhase, diagOpposite, trot: diagInPhase && diagOpposite };
}

// ---------- creature presets for Smart Rig (item 9) ----------
export const CREATURE_PRESETS = {
  spider: { label: 'Nhện 8 chân', legs: 8, wings: 0, tail: false, bodyLen: 0.5, note: '8 chi — Smart Rig sinh 8 chân × 3 khớp' },
  bird: { label: 'Chim', legs: 2, wings: 2, tail: true, bodyLen: 0.4, note: '2 chân + 2 cánh — cánh tính như chi trên' },
  dragon: { label: 'Rồng', legs: 4, wings: 2, tail: true, bodyLen: 1.2, note: '4 chân + 2 cánh + đuôi 3 đốt' },
};
export const CREATURE_PRESET_IDS = Object.keys(CREATURE_PRESETS);

export function creatureSpec(presetId) {
  const p = CREATURE_PRESETS[presetId];
  if (!p) throw new Error(`unknown creature preset: ${presetId}`);
  const limbs = p.legs + p.wings;
  // Best-effort joint estimate: spine chain 5 + head 1 + tail 3 (if any) + 3/limb.
  const joints = 5 + 1 + (p.tail ? 3 : 0) + limbs * 3;
  return { preset: presetId, ...p, limbs, estJoints: joints, animationLibrary: false, exportFormats: ['GLB'] };
}
