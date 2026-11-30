// packs.js — animation pack data + PROCEDURAL clip generator (pure).
// Pack/clip names + durations are the exact observed data from
// 3dlabtools.com/vi/tools/animation. The clips themselves are PROCEDURAL
// (generated locally with sine-based keyframes, seamless loops) — the
// original source FBX files are NOT in this repo. Labelled honestly in UI.
import packsData from '../data/packs.json' with { type: 'json' };

export const PACKS = packsData.packs;
export const TOTAL_CLIPS = PACKS.reduce((n, p) => n + p.clips.length, 0);
// TOTAL_CLIPS counts the 5 HUMAN packs only (81 clips). The quadruped pack
// below is registered per page (see registerQuadrupedPack) so the existing
// 81-clip suites (test-packs-12.js, test-animation-recheck.js, ...) keep
// passing in Node, where no page registers it.

// ---------- Quadruped pack (4 clips, procedural, form 'quadruped') ----------
// NOT part of PACKS at import time: tools/animation.html and
// tools/advanced-animation.html call registerQuadrupedPack() (inline guard
// script, runs before the page init renders the pack list) so the pack
// appears in the UI there. The clips use QUAD bone keys (frontLegL/R,
// hindLegL/R, ...) — never the human keys armL/armR/legL/legR — so a
// human clip can never be mistaken for a quadruped one and vice versa.
// All 4 tracks are authored for a 4-leg gait from scratch (diagonal pairs,
// spine spring, tail sway); no human track was renamed.
export const QUADRUPED_PACK = {
  id: 'quadruped-4',
  name: 'Quadruped 4 Animation Pack',
  category: 'Quadruped',
  animations: 4,
  sourceSkeletonJoints: 0, // procedural — no source skeleton
  form: 'quadruped',
  clips: [
    { id: 'quad_idle', name: 'quad_idle', kind: 'quad-idle', duration: 2.4, form: 'quadruped' },
    { id: 'quad_walk', name: 'quad_walk', kind: 'quad-walk', duration: 1.2, form: 'quadruped' },
    { id: 'quad_run', name: 'quad_run', kind: 'quad-run', duration: 0.9, form: 'quadruped' },
    { id: 'quad_attack', name: 'quad_attack', kind: 'quad-attack', duration: 1.2, form: 'quadruped' },
  ],
};

// Register the quadruped pack into PACKS (idempotent). Called by the two
// pages that own the play guard; Node tests call it explicitly.
export function registerQuadrupedPack() {
  if (!PACKS.some((p) => p.id === QUADRUPED_PACK.id)) PACKS.push(QUADRUPED_PACK);
  return PACKS.length;
}

// ---------- Other-monster-forms pack (9 clips, 2026-11-30) ----------
// Forms WITHOUT a real file on disk yet (priority 3 in the brief):
// winged / four-armed / centaur / snake / spider / floating. Their form
// keys ARE the registry ids (js/body-forms.js OTHER_FORMS — read-only for
// this module; the legless flying ghost is 'floating' there, not
// 'ghost'). The play guard detects the form from the rig's own bones
// (detectExoticFormFromBones / FromJoints). Verified on the builder's
// GENERATED rigs (generateRigFromDefinition) + synthetic rigs — no real
// file exists for any of these forms yet (the registry notes say so).
// Like the quad pack, NOT in PACKS at import time: the two pages call
// registerOtherFormsPack() before init renders the pack list, so the
// existing 81-clip suites keep passing in Node.
export const OTHER_FORMS_PACK = {
  id: 'other-forms-9',
  name: 'Other Monster Forms 9 Animation Pack',
  category: 'Monster',
  animations: 9,
  sourceSkeletonJoints: 0, // procedural — no source skeleton
  form: 'other-forms',
  clips: [
    { id: 'winged_fly', name: 'winged_fly', kind: 'winged-fly', duration: 1.6, form: 'winged' },
    { id: 'winged_glide', name: 'winged_glide', kind: 'winged-glide', duration: 2.4, form: 'winged' },
    { id: 'winged_perch', name: 'winged_perch', kind: 'winged-perch', duration: 2.0, form: 'winged' },
    { id: 'fourarm_lift', name: 'fourarm_lift', kind: 'fourarm-lift', duration: 1.6, form: 'four-armed' },
    { id: 'centaur_walk', name: 'centaur_walk', kind: 'centaur-walk', duration: 1.2, form: 'centaur' },
    { id: 'centaur_run', name: 'centaur_run', kind: 'centaur-run', duration: 0.9, form: 'centaur' },
    { id: 'snake_slither', name: 'snake_slither', kind: 'snake-slither', duration: 1.6, form: 'snake' },
    { id: 'spider_walk', name: 'spider_walk', kind: 'spider-walk', duration: 1.2, form: 'spider' },
    { id: 'ghost_hover', name: 'ghost_hover', kind: 'ghost-hover', duration: 2.4, form: 'floating' },
  ],
};
export function registerOtherFormsPack() {
  if (!PACKS.some((p) => p.id === OTHER_FORMS_PACK.id)) PACKS.push(OTHER_FORMS_PACK);
  return PACKS.length;
}

// Form keys for the other monster forms. These are the REGISTRY ids from
// js/body-forms.js OTHER_FORMS (read-only for this module — the builder
// owns the registry): 'winged', 'four-armed', 'centaur', 'snake',
// 'spider', 'floating' (the legless flying ghost is 'floating' in the
// registry, not 'ghost'). The definitions exist; what is still pending is
// only that no REAL FILE exists for any of these forms yet (registry notes
// say so explicitly) and the runtime registerBodyForm() registry starts
// empty — the clips below are verified on SYNTHETIC / GENERATED rigs
// (test/test-quadruped-clips.js sections O–R), never on a real file.
export const OTHER_FORM_KEYS = ['winged', 'four-armed', 'centaur', 'snake', 'spider', 'floating'];

// Detect an exotic monster form from bone NAMES alone (pure). Only forms
// with unmistakable name evidence are detected here:
//   winged: any wing bone (wing_01_l, Wing_L, ...)
//   four-armed: a second arm pair (upperarm2_l, UpperArm2_L, ...)
//   snake: a >= 5-segment spine chain (spine_01..05 / spline_01..) and NO
//     leg or arm bones at all
//   floating: arm bones present and NO leg bones at all (the legless
//     flying ghost — registry id 'floating' in js/body-forms.js)
// Centaur / spider are NOT detectable from names alone: the ARP multi-leg
// generator reuses the same thigh_l/calf_l names for every leg
// (js/arp-modular.js buildCreatureRig — all legs also sit at z=0), so
// names collide. Use detectExoticFormFromJoints (chain counting) for
// those; this function returns null for them by design, never a guess.
export function detectExoticFormFromBones(boneNames) {
  const names = (boneNames || []).map((n) => String(n));
  const has = (re) => names.some((n) => re.test(n));
  if (has(/wing/i)) return 'winged';
  if (has(/upperarm2|extra.?arm|second.?arm/i)) return 'four-armed';
  const spineSegs = names.filter((n) => /^(spine_?0?\d+|spline_0?\d+)$/i.test(n)).length;
  const legBones = has(/thigh|calf|upperleg|hindupper|frontupper|leg[1-9]?_?[lr]$|leftupleg|rightupleg|leftleg|rightleg/i);
  const armBones = has(/upperarm|forearm|leftarm|rightarm|hand_[lr]$/i);
  if (spineSegs >= 5 && !legBones && !armBones) return 'snake';
  if (armBones && !legBones) return 'floating';
  return null;
}

// Detect centaur / spider from a JOINT list with parents (pure).
// joints: [{name, parent}] — parent is the parent bone's name (or null).
// A leg root is a thigh/leg bone whose parent is the pelvis/root/hips.
//   >= 8 leg roots -> spider (8 legs)
//   4-6 leg roots + arm bones -> centaur (4 legs + human torso/arms)
// Anything else -> null. Name collisions do not matter here: occurrences
// are counted, so the ARP centaur (6x thigh_l) and spider (8x thigh_l)
// count correctly even though the names repeat.
export function detectExoticFormFromJoints(joints) {
  const list = joints || [];
  // Leg-root parents differ by generator: ARP hangs every leg on
  // 'pelvis'; the builder's generated quad/centaur rigs hang front legs
  // on Shoulder_L/R and hind legs on Hip_L/R; the generated spider rig
  // hangs all 8 coxae on Thorax.
  const isLegRoot = (j) => /^(thigh|leg|upperleg|hindupper|frontupper)/i.test(j.name || '')
    && /^(pelvis|root|hips|shoulder_[lr]|hip_[lr]|thorax)$/i.test(j.parent || '');
  const legRoots = list.filter(isLegRoot).length;
  const hasArms = list.some((j) => /upperarm|leftarm|rightarm/i.test(j.name || ''));
  if (legRoots >= 8) return 'spider';
  if (legRoots >= 4 && hasArms) return 'centaur';
  return null;
}

// ---------- body-form guard (clip form vs rig form) ----------
// clipForm: 'quadruped' for quad-pack clips (form field, or kind prefix
// fallback for clips built before the field existed); 'winged' /
// 'four-armed' / 'centaur' / 'snake' / 'spider' / 'floating' for the
// other-forms pack; every other clip (human packs + imported mocap, which
// is human motion) is 'human'.
// canPlayClip: the gate the pages enforce in Viewer.prototype.play.
// Compatibility is by FORM FAMILY, not strict equality: a human clip plays
// on a 'human' rig AND on a 'monster-biped' rig (boss/monster are
// humanoid bipeds — brief 2026-11-30 ~18:37), but never on a quadruped
// rig. Quadruped and exotic clips play only on their own form (or on a
// rig whose detected exotic form matches — extraForms, from
// detectExoticFormFrom*). A mismatch NEVER plays: the guard blocks +
// shows the reason instead. Unknown rig form allows (nothing proven —
// e.g. no model loaded yet).
export function clipForm(clip) {
  if (!clip) return 'human';
  if (clip.form && (clip.form === 'human' || clip.form === 'quadruped'
    || OTHER_FORM_KEYS.includes(clip.form))) return clip.form;
  if (typeof clip.kind === 'string') {
    if (clip.kind.startsWith('quad-')) return 'quadruped';
    if (clip.kind.startsWith('winged-')) return 'winged';
    if (clip.kind.startsWith('fourarm-')) return 'four-armed';
    if (clip.kind.startsWith('centaur-')) return 'centaur';
    if (clip.kind.startsWith('snake-')) return 'snake';
    if (clip.kind.startsWith('spider-')) return 'spider';
    if (clip.kind.startsWith('ghost-')) return 'floating';
  }
  return 'human';
}

const FORM_COMPAT = {
  human: ['human', 'monster-biped'],
  quadruped: ['quadruped'],
  winged: ['winged'],
  'four-armed': ['four-armed'],
  centaur: ['centaur'],
  snake: ['snake'],
  spider: ['spider'],
  floating: ['floating'],
};
export function canPlayClip(clipFormValue, rigForm, extraForms = []) {
  const cf = clipFormValue || 'human';
  const rf = rigForm || 'unknown';
  if (rf === 'unknown') return { allowed: true, reason: 'rig form unknown — nothing to block' };
  if ((FORM_COMPAT[cf] || [cf]).includes(rf)) return { allowed: true, reason: 'clip form matches rig form' };
  if (Array.isArray(extraForms) && extraForms.includes(cf)) {
    return { allowed: true, reason: `clip form matches rig exotic form (${cf})` };
  }
  if (cf === 'human') {
    return { allowed: false,
      reason: 'Clip người 2 chân không dùng cho thú 4 chân — hãy chọn gói Quadruped (quad_idle / quad_walk / quad_run / quad_attack).' };
  }
  if (cf === 'quadruped') {
    return { allowed: false,
      reason: 'Clip thú 4 chân không dùng cho rig người 2 chân — hãy chọn gói Basic States / Combat / Wuxia.' };
  }
  return { allowed: false,
    reason: `Clip dạng ${cf} không dùng cho rig dạng ${rf} — hãy chọn gói clip đúng dạng đó.` };
}

// ---------- clip bone-key -> real bone-name candidates (name fallback) ----------
// Used by the play guard to extend the page's bone map with keys the page
// does not know (foreArm/calf for the knee-bend injection, frontLeg/hindLeg
// for quadruped clips, tail). First candidate present in the rig wins.
// Front legs ARE the arms on a quadruped rig (same bone as armL/armR —
// js/mapping.js quadrupedRoleMap does the same); the two key sets never
// coexist in one clip, so sharing the bone is safe.
const _strip = (n) => String(n || '').replace(/^mixamorig:?/, '');
export const CLIP_BONE_KEY_CANDIDATES = {
  hips: ['Hips', 'Pelvis', 'Root', 'hips', 'pelvis', 'mixamorig:Hips', 'mixamorigHips'],
  spine: ['Spine', 'Spine01', 'Spine1', 'spine_01', 'spine1', 'mixamorig:Spine', 'mixamorigSpine'],
  chest: ['Chest', 'Spine02', 'spine_02', 'spine2', 'mixamorig:Chest'],
  neck: ['Neck', 'Neck01', 'neck_01', 'neck', 'mixamorig:Neck'],
  head: ['Head', 'head', 'mixamorig:Head'],
  tail: ['Tail01', 'Tail02', 'Tail', 'tail', 'tail_01', 'tail_02'],
  armL: ['LeftArm', 'UpperArm_L', 'upperarm_l', 'TorsoUpperArm_L', 'mixamorig:LeftArm', 'mixamorigLeftArm'],
  armR: ['RightArm', 'UpperArm_R', 'upperarm_r', 'TorsoUpperArm_R', 'mixamorig:RightArm', 'mixamorigRightArm'],
  foreArmL: ['LeftForeArm', 'ForeArm_L', 'forearm_l', 'TorsoForeArm_L', 'mixamorig:LeftForeArm', 'mixamorigLeftForeArm'],
  foreArmR: ['RightForeArm', 'ForeArm_R', 'forearm_r', 'TorsoForeArm_R', 'mixamorig:RightForeArm', 'mixamorigRightForeArm'],
  handL: ['LeftHand', 'Hand_L', 'hand_l', 'mixamorig:LeftHand', 'mixamorigLeftHand'],
  handR: ['RightHand', 'Hand_R', 'hand_r', 'mixamorig:RightHand', 'mixamorigRightHand'],
  legL: ['LeftUpLeg', 'Thigh_L', 'thigh_l', 'mixamorig:LeftUpLeg', 'mixamorigLeftUpLeg'],
  legR: ['RightUpLeg', 'Thigh_R', 'thigh_r', 'mixamorig:RightUpLeg', 'mixamorigRightUpLeg'],
  calfL: ['LeftLeg', 'Calf_L', 'calf_l', 'mixamorig:LeftLeg', 'mixamorigLeftLeg'],
  calfR: ['RightLeg', 'Calf_R', 'calf_r', 'mixamorig:RightLeg', 'mixamorigRightLeg'],
  frontLegL: ['FrontUpper_L', 'LeftArm', 'UpperArm_L', 'upperarm_l', 'mixamorig:LeftArm', 'mixamorigLeftArm'],
  frontLegR: ['FrontUpper_R', 'RightArm', 'UpperArm_R', 'upperarm_r', 'mixamorig:RightArm', 'mixamorigRightArm'],
  frontForeL: ['FrontLower_L', 'LeftForeArm', 'ForeArm_L', 'forearm_l', 'mixamorig:LeftForeArm', 'mixamorigLeftForeArm'],
  frontForeR: ['FrontLower_R', 'RightForeArm', 'ForeArm_R', 'forearm_r', 'mixamorig:RightForeArm', 'mixamorigRightForeArm'],
  hindLegL: ['HindUpper_L', 'LeftUpLeg', 'Thigh_L', 'thigh_l', 'mixamorig:LeftUpLeg', 'mixamorigLeftUpLeg'],
  hindLegR: ['HindUpper_R', 'RightUpLeg', 'Thigh_R', 'thigh_r', 'mixamorig:RightUpLeg', 'mixamorigRightUpLeg'],
  hindCalfL: ['HindLower_L', 'LeftLeg', 'Calf_L', 'calf_l', 'mixamorig:LeftLeg', 'mixamorigLeftLeg'],
  hindCalfR: ['HindLower_R', 'RightLeg', 'Calf_R', 'calf_r', 'mixamorig:RightLeg', 'mixamorigRightLeg'],
  // --- exotic forms (registry names from js/body-forms.js OTHER_FORMS +
  // builder's generateRigFromDefinition joint names — verified 2026-11-30) ---
  wingL: ['WingRoot_L', 'wing_01_l', 'Wing_L', 'wing_L', 'wing1_l'],
  wingR: ['WingRoot_R', 'wing_01_r', 'Wing_R', 'wing_R', 'wing1_r'],
  wingTipL: ['WingTip_L', 'wing_05_l', 'wing_03_l', 'wingtip_l'],
  wingTipR: ['WingTip_R', 'wing_05_r', 'wing_03_r', 'wingtip_r'],
  arm2L: ['UpperArm2_L', 'upperarm2_l', 'extraArm_L', 'upperarm_2_l'],
  arm2R: ['UpperArm2_R', 'upperarm2_r', 'extraArm_R', 'upperarm_2_r'],
  foreArm2L: ['ForeArm2_L', 'forearm2_l', 'extraForeArm_L'],
  foreArm2R: ['ForeArm2_R', 'forearm2_r', 'extraForeArm_R'],
  spine1: ['spine_01', 'Spine01', 'Spine1', 'spine1'],
  spine2: ['spine_02', 'Spine02', 'Spine2', 'spine2'],
  spine3: ['spine_03', 'Spine03', 'Spine3', 'spine3'],
  spine4: ['spine_04', 'Spine04', 'Spine4', 'spine4'],
  leg1L: ['Leg1Coxa_L', 'Leg1Femur_L', 'leg1_l', 'Leg1_L', 'thigh1_l', 'leg_01_l'],
  leg1R: ['Leg1Coxa_R', 'Leg1Femur_R', 'leg1_r', 'Leg1_R', 'thigh1_r', 'leg_01_r'],
  leg2L: ['Leg2Coxa_L', 'Leg2Femur_L', 'leg2_l', 'Leg2_L', 'thigh2_l', 'leg_02_l'],
  leg2R: ['Leg2Coxa_R', 'Leg2Femur_R', 'leg2_r', 'Leg2_R', 'thigh2_r', 'leg_02_r'],
  leg3L: ['Leg3Coxa_L', 'Leg3Femur_L', 'leg3_l', 'Leg3_L', 'thigh3_l', 'leg_03_l'],
  leg3R: ['Leg3Coxa_R', 'Leg3Femur_R', 'leg3_r', 'Leg3_R', 'thigh3_r', 'leg_03_r'],
  leg4L: ['Leg4Coxa_L', 'Leg4Femur_L', 'leg4_l', 'Leg4_L', 'thigh4_l', 'leg_04_l'],
  leg4R: ['Leg4Coxa_R', 'Leg4Femur_R', 'leg4_r', 'Leg4_R', 'thigh4_r', 'leg_04_r'],
};

// Resolve every clip bone key to a real bone name from the rig's bone list
// (or null when the rig has no such bone — e.g. no tail on soidown, no
// bone_N names on a UniRig rig: those resolve to null, never to a wrong
// bone). Pure; the guard merges this over the page's own bone map.
export function resolveClipBoneMap(boneNames) {
  const byName = new Map((boneNames || []).map((b) => [_strip(b), b]));
  const out = {};
  for (const [key, cands] of Object.entries(CLIP_BONE_KEY_CANDIDATES)) {
    out[key] = null;
    for (const c of cands) {
      const hit = byName.get(_strip(c));
      if (hit) { out[key] = hit; break; }
    }
  }
  return out;
}

// Body-form detector integration point — LANDED 2026-11-30 (builder người):
// js/rig.js now exports detectBodyForm(positions, opts) -> { form:
// 'human' | 'monster-biped' | 'quadruped' | 'unknown', variantId, ... },
// plus HUMAN_VARIANTS / MONSTER_VARIANTS / registerBodyForm / getBodyForm.
// The pages call this with the dynamically imported rig.js namespace;
// when it is absent (old checkout) this returns null and the guard falls
// back to the bbox-ratio detector (js/rig-quadruped.js detectQuadruped —
// the same detector the "Rig thú" button uses). NOTE the signature:
// detectBodyForm takes (positions, { bbox }), NOT (bbox, positions).
export function pickBodyFormDetector(rigModule) {
  if (!rigModule) return null;
  for (const name of ['detectBodyForm', 'detectForm', 'detectBodyProfile']) {
    if (typeof rigModule[name] === 'function') return { name, fn: rigModule[name] };
  }
  return null;
}

export const QUAD_BONE_KEYS = ['frontLegL', 'frontLegR', 'frontForeL', 'frontForeR',
  'hindLegL', 'hindLegR', 'hindCalfL', 'hindCalfR', 'spine', 'chest', 'neck', 'head', 'tail', 'hips'];
export const HUMAN_BONE_KEYS = ['armL', 'armR', 'foreArmL', 'foreArmR',
  'legL', 'legR', 'calfL', 'calfR', 'hips', 'spine', 'head'];
export const EXOTIC_BONE_KEYS = ['wingL', 'wingR', 'wingTipL', 'wingTipR',
  'arm2L', 'arm2R', 'foreArm2L', 'foreArm2R', 'spine1', 'spine2', 'spine3', 'spine4',
  'leg1L', 'leg1R', 'leg2L', 'leg2R', 'leg3L', 'leg3R', 'leg4L', 'leg4R'];

export function getPack(packId) { return PACKS.find((p) => p.id === packId) || null; }
export function getClip(packId, clipId) {
  const pack = getPack(packId);
  return pack ? pack.clips.find((c) => c.id === clipId) || null : null;
}
export function searchClips(packId, query) {
  const pack = getPack(packId);
  if (!pack) return [];
  const q = (query || '').toLowerCase();
  return q ? pack.clips.filter((c) => c.name.toLowerCase().includes(q)) : pack.clips;
}

// Display label for a pack's source skeleton: sourced packs show their real
// joint count ("161 joints"); clone-original procedural packs have no source
// skeleton (sourceSkeletonJoints 0) and show "procedural" instead of "0 joints".
export function packJointsLabel(pack) {
  return (pack.sourceSkeletonJoints || 0) > 0 ? `${pack.sourceSkeletonJoints} joints` : 'procedural';
}

// Procedural clip: keyframes for a set of bones, sine-based so the loop seam
// is exact (value at t=duration equals value at t=0). FPS 24, values in
// degrees (rotation) — the viewer converts to radians.
// SIGN CONVENTION (measured 2026-11-30 on the generated Standard64 rig,
// character faces +z — toes at z=+0.162): for a hanging arm/leg, rotation
// about the local 'x' (sagittal) axis moves the end FORWARD (+z) when the
// value is NEGATIVE and BACKWARD when POSITIVE (arm +60 deg -> wrist
// dz=-0.421 m; thigh +65 deg -> foot dz=-0.718 m). So a one-sided
// forward strike/kick MUST use a negative amp (attack/cross/thrust/
// slash/jab/parry/uppercut/slam/lunge/kick were all +amp before this fix
// and punched/kicked BACKWARD — caught by the sign-sensitive peakFwd
// check in test/test-quadruped-clips.js; earlier range-only checks could
// not see it). Sine tracks are symmetric, so their sign is irrelevant.
// js/ba-real.js adaptClipToRig documents the same convention
// ("v > 0 = backward") and preserves the authored direction.
export const KIND_TRACKS = {
  idle: [
    { bone: 'spine', axis: 'x', amp: 2.5, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 3, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 3, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.005, cycles: 1, phase: 0, unit: 'm' },
  ],
  walk: [
    { bone: 'legL', axis: 'x', amp: 28, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 28, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 22, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 22, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 2, phase: 0, unit: 'm' },
  ],
  run: [
    { bone: 'legL', axis: 'x', amp: 45, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 45, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 38, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 38, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.06, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  attack: [
    { bone: 'armR', axis: 'x', amp: -70, cycles: 1, phase: 0.25, ease: true },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 1, phase: 0.25, ease: true },
    { bone: 'armL', axis: 'x', amp: 20, cycles: 1, phase: 0 },
  ],
  sit: [
    { bone: 'legL', axis: 'x', amp: 80, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 80, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 0.5, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.35, cycles: 0.5, phase: 0, unit: 'm', ease: true },
  ],
  wave: [
    { bone: 'armR', axis: 'z', amp: 120, cycles: 0.5, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 15, cycles: 3, phase: 0 },
  ],
  bow: [
    { bone: 'spine', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  gesture: [
    { bone: 'armR', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
  ],
  // Kinds from the re-verified Motifect list (2026-11-29 ~07:01). Simple
  // sine/ease tracks so each kind moves plausibly; still PROCEDURAL.
  daily: [
    { bone: 'armR', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 15, cycles: 1, phase: 0.5, ease: true },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
    { bone: 'head', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  carry: [
    { bone: 'armL', axis: 'x', amp: 45, cycles: 0.5, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 45, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 1, phase: 0 },
    { bone: 'legL', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
  ],
  locomotion: [
    { bone: 'legL', axis: 'x', amp: 35, cycles: 1, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 35, cycles: 1, phase: 0.5 },
    { bone: 'armL', axis: 'x', amp: 18, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 18, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
  ],
  getup: [
    { bone: 'hips', axis: 'y', amp: 0.3, cycles: 0.5, phase: 0, unit: 'm', ease: true },
    { bone: 'legL', axis: 'x', amp: 60, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 60, cycles: 0.5, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 15, cycles: 0.5, phase: 0, ease: true },
  ],
  greeting: [
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 8, cycles: 1, phase: 0 },
  ],
  dance: [
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'armL', axis: 'z', amp: 40, cycles: 2, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 40, cycles: 2, phase: 0.5 },
    { bone: 'legL', axis: 'x', amp: 20, cycles: 2, phase: 0 },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 2, phase: 0.5 },
  ],
  jump: [
    { bone: 'hips', axis: 'y', amp: 0.25, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'legL', axis: 'x', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 40, cycles: 1, phase: 0, ease: true },
  ],
  fall: [
    { bone: 'hips', axis: 'y', amp: -0.45, cycles: 0.5, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: 35, cycles: 0.5, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 50, cycles: 0.5, phase: 0, ease: true },
  ],
  // Kinds for the three clone-original 12-clip packs (2026-11-29):
  // basic-states-12 / combat-12 / wuxia-12. Each kind moves a different
  // bone/axis/amp combination (no copy-paste renames); sine tracks use
  // integer cycles so the loop is naturally seamless, ease tracks are
  // 0 -> amp -> 0 bumps. Still PROCEDURAL, like every other kind here.
  // --- basic states ---
  slash: [ // diagonal sword slash, right arm across the body
    { bone: 'armR', axis: 'x', amp: -75, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 20, cycles: 1, phase: 0 },
  ],
  thrust: [ // straight forward thrust, hips dip into it
    { bone: 'armR', axis: 'x', amp: -55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.05, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armL', axis: 'x', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  jab: [ // quick short jab — smaller + faster-feeling than thrust
    { bone: 'armR', axis: 'x', amp: -40, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 10, cycles: 2, phase: 0 },
    { bone: 'spine', axis: 'y', amp: 10, cycles: 1, phase: 0, ease: true },
  ],
  cross: [ // rear-hand cross punch across the body
    { bone: 'armR', axis: 'x', amp: -60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 35, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.03, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'head', axis: 'y', amp: 10, cycles: 1, phase: 0 },
  ],
  combo: [ // Hook + Uppercut in sequence — two alternating arm swings
    { bone: 'armR', axis: 'x', amp: 70, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'x', amp: 50, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
  ],
  // --- combat ---
  block: [ // both forearms up across the body, slight crouch
    { bone: 'armL', axis: 'z', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.04, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  parry: [ // deflect to the side with the right forearm
    { bone: 'armR', axis: 'z', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: -25, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
  ],
  dodge: [ // dodge roll — tuck low, both knees up
    { bone: 'hips', axis: 'y', amp: -0.15, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
  ],
  kick: [ // front kick, right leg, hips rise
    { bone: 'legR', axis: 'x', amp: -65, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.08, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: -10, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: -30, cycles: 1, phase: 0, ease: true },
  ],
  uppercut: [ // rising punch from below
    { bone: 'armR', axis: 'x', amp: -65, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.06, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'spine', axis: 'x', amp: -12, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'z', amp: 20, cycles: 1, phase: 0 },
  ],
  hook: [ // horizontal hook punch
    { bone: 'armR', axis: 'z', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.02, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'head', axis: 'y', amp: 15, cycles: 1, phase: 0 },
  ],
  spin: [ // 360° spin attack — full torso twist, both arms out
    { bone: 'spine', axis: 'y', amp: 70, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 60, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 2, phase: 0, unit: 'm' },
  ],
  slam: [ // overhead power slam, both arms down together
    { bone: 'armR', axis: 'x', amp: -80, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: -80, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.08, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  lunge: [ // deep lunge thrust — front knee bent, back leg extended
    { bone: 'legL', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: -25, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.1, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armR', axis: 'x', amp: -60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  counter: [ // slip sideways, then a straight counter punch
    { bone: 'spine', axis: 'y', amp: -25, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: -15, cycles: 1, phase: 0 },
  ],
  finisher: [ // big finishing flurry — both arms + torso, 2 cycles
    { bone: 'armR', axis: 'x', amp: 75, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'x', amp: 60, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'legL', axis: 'x', amp: 25, cycles: 2, phase: 0 },
  ],
  // --- wuxia ---
  'staff-spin': [ // staff spinning overhead — both arms circling
    { bone: 'armR', axis: 'z', amp: 90, cycles: 2, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 90, cycles: 2, phase: 0.5 },
    { bone: 'spine', axis: 'y', amp: 20, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 2, phase: 0, unit: 'm' },
  ],
  'staff-sweep': [ // low staff sweep — bend low, legs wide
    { bone: 'armR', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'legR', axis: 'x', amp: -30, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.12, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  'sword-draw': [ // draw the sword from the hip, across the body
    { bone: 'armR', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 25, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'y', amp: 10, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: -0.02, cycles: 1, phase: 0, unit: 'm', ease: true },
  ],
  'flying-kick': [ // jump kick — big hips rise, right leg out
    { bone: 'hips', axis: 'y', amp: 0.3, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'legR', axis: 'x', amp: 70, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: -15, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'z', amp: 40, cycles: 1, phase: 0 },
  ],
  palm: [ // open-palm strike, short and direct
    { bone: 'armR', axis: 'x', amp: 50, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.03, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armL', axis: 'x', amp: -20, cycles: 1, phase: 0, ease: true },
  ],
  qigong: [ // slow breathing stance — tiny slow sways
    { bone: 'spine', axis: 'x', amp: 6, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 25, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'head', axis: 'x', amp: 5, cycles: 1, phase: 0 },
  ],
  drunken: [ // drunken swaying step — off-beat arms and legs
    { bone: 'spine', axis: 'y', amp: 20, cycles: 2, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.04, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'legL', axis: 'x', amp: 30, cycles: 1, phase: 0.25 },
    { bone: 'legR', axis: 'x', amp: 30, cycles: 1, phase: 0.75 },
    { bone: 'armL', axis: 'z', amp: 35, cycles: 2, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 35, cycles: 2, phase: 0.5 },
  ],
  crane: [ // crane stance — right knee raised, arms like wings
    { bone: 'legR', axis: 'x', amp: 70, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 50, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 50, cycles: 1, phase: 0.5 },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 1, phase: 0, unit: 'm' },
  ],
  tiger: [ // tiger claw double swipe
    { bone: 'armR', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'x', amp: 60, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 12, cycles: 1, phase: 0, ease: true },
    { bone: 'legL', axis: 'x', amp: 25, cycles: 1, phase: 0, ease: true },
  ],
  whip: [ // roundhouse whip kick
    { bone: 'legR', axis: 'x', amp: 55, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'y', amp: 30, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'armR', axis: 'z', amp: 45, cycles: 1, phase: 0 },
  ],
  meditate: [ // seated meditation — barely moves, slow breath
    { bone: 'spine', axis: 'x', amp: 4, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.01, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'armL', axis: 'z', amp: 15, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 15, cycles: 1, phase: 0.5 },
    { bone: 'head', axis: 'x', amp: 4, cycles: 1, phase: 0 },
  ],
  salute: [ // martial salute — fist and palm together, small bow
    { bone: 'armR', axis: 'z', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'armL', axis: 'z', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 10, cycles: 1, phase: 0, ease: true },
  ],
  // --- quadruped (2026-11-30, pack quadruped-4) ---
  // Bone keys are QUAD keys (frontLegL/R = front legs, hindLegL/R = hind
  // legs) — never the human armL/armR/legL/legR keys. Axis 'x' is the
  // sagittal swing on every measured quadruped rig: on soidown each leg /
  // spine bone's local x maps to world lateral with |dot| = 1.00 (measured
  // from the GLB world matrices), so rotation about local x swings the limb
  // fore-aft. Sign (same measurement): +x rotation moves a hanging limb's
  // tip toward -Z; soidown faces +Z, so a NEGATIVE x value reaches FORWARD.
  // Gait: diagonal pairs (trot) — front-left + hind-right step together
  // (phase 0), front-right + hind-left together (phase 0.5). Lower segments
  // trail the upper by 0.1 phase at ~60% amp. No spine 'y' track anywhere:
  // the spine must never twist on a quadruped clip (checked by test).
  // Durations live on the pack clips (idle 2.4 s, walk 1.2 s, run 0.9 s,
  // attack 1.2 s). Still PROCEDURAL, like every other kind here.
  'quad-idle': [ // standing breath: spine/chest counter-wave, slow head
    // look-around (yaw +-12 deg), tail sway, tiny weight shift.
    { bone: 'spine', axis: 'x', amp: 3, cycles: 1, phase: 0 },
    { bone: 'chest', axis: 'x', amp: 2, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.01, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'neck', axis: 'x', amp: 4, cycles: 1, phase: 0.25 },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0 },
    { bone: 'tail', axis: 'y', amp: 18, cycles: 2, phase: 0 },
    { bone: 'frontLegL', axis: 'x', amp: 1.5, cycles: 1, phase: 0 },
    { bone: 'frontLegR', axis: 'x', amp: 1.5, cycles: 1, phase: 0.5 },
  ],
  'quad-walk': [ // diagonal-pair walk (trot): FL+HR together, FR+HL together.
    { bone: 'frontLegL', axis: 'x', amp: 25, cycles: 1, phase: 0 },
    { bone: 'hindLegR', axis: 'x', amp: 25, cycles: 1, phase: 0 },
    { bone: 'frontLegR', axis: 'x', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'hindLegL', axis: 'x', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'frontForeL', axis: 'x', amp: 15, cycles: 1, phase: 0.1 },
    { bone: 'hindCalfR', axis: 'x', amp: 15, cycles: 1, phase: 0.1 },
    { bone: 'frontForeR', axis: 'x', amp: 15, cycles: 1, phase: 0.6 },
    { bone: 'hindCalfL', axis: 'x', amp: 15, cycles: 1, phase: 0.6 },
    { bone: 'spine', axis: 'x', amp: 4, cycles: 1, phase: 0 },
    { bone: 'chest', axis: 'x', amp: 3, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'head', axis: 'y', amp: 6, cycles: 1, phase: 0 },
    { bone: 'neck', axis: 'x', amp: 3, cycles: 1, phase: 0.25 },
  ],
  'quad-run': [ // diagonal-pair run: bigger swing + spine spring + bounce.
    { bone: 'frontLegL', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'hindLegR', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'frontLegR', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'hindLegL', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'frontForeL', axis: 'x', amp: 25, cycles: 1, phase: 0.1 },
    { bone: 'hindCalfR', axis: 'x', amp: 25, cycles: 1, phase: 0.1 },
    { bone: 'frontForeR', axis: 'x', amp: 25, cycles: 1, phase: 0.6 },
    { bone: 'hindCalfL', axis: 'x', amp: 25, cycles: 1, phase: 0.6 },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 1, phase: 0 },
    { bone: 'chest', axis: 'x', amp: 8, cycles: 1, phase: 0.5 },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'neck', axis: 'x', amp: 6, cycles: 1, phase: 0 },
    { bone: 'head', axis: 'y', amp: 5, cycles: 1, phase: 0 },
    { bone: 'tail', axis: 'y', amp: 20, cycles: 2, phase: 0 },
  ],
  'quad-attack': [ // pounce: BOTH front legs reach forward together (negative
    // x = forward on the measured soidown axes), hind legs push back,
    // spine pitches down, hips hop. All ease bumps: 0 -> amp -> 0.
    { bone: 'frontLegL', axis: 'x', amp: -55, cycles: 1, phase: 0, ease: true },
    { bone: 'frontLegR', axis: 'x', amp: -55, cycles: 1, phase: 0, ease: true },
    { bone: 'frontForeL', axis: 'x', amp: -30, cycles: 1, phase: 0, ease: true },
    { bone: 'frontForeR', axis: 'x', amp: -30, cycles: 1, phase: 0, ease: true },
    { bone: 'hindLegL', axis: 'x', amp: 35, cycles: 1, phase: 0, ease: true },
    { bone: 'hindLegR', axis: 'x', amp: 35, cycles: 1, phase: 0, ease: true },
    { bone: 'hindCalfL', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'hindCalfR', axis: 'x', amp: 20, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 18, cycles: 1, phase: 0, ease: true },
    { bone: 'chest', axis: 'x', amp: 10, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: 0.06, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'neck', axis: 'x', amp: -12, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 10, cycles: 1, phase: 0, ease: true },
    { bone: 'tail', axis: 'y', amp: 15, cycles: 1, phase: 0, ease: true },
  ],
  // --- other monster forms (2026-11-30, pack other-forms-9) ---
  // No real rig file exists for these forms yet — axes are PROVISIONAL,
  // chosen by the same rule as the quad kinds (rotation about the bone's
  // lateral axis swings a limb fore-aft) and verified on SYNTHETIC rigs
  // in test/test-quadruped-clips.js. The wing axis is the least certain:
  // ARP wings extend laterally (+x per segment), so flap = rotation about
  // the forward axis ('z' lifts the tip up/down); fold = yaw ('y').
  // Ghost has NO leg tracks by design (it hovers); snake has NO leg/arm
  // tracks (multi-segment spine wave only); centaur MIXES quad leg keys
  // with human arm keys (the only kind that does).
  'winged-fly': [ // flap: base + tip, symmetric, tip trails by 0.15 phase.
    { bone: 'wingL', axis: 'z', amp: 35, cycles: 1, phase: 0 },
    { bone: 'wingR', axis: 'z', amp: 35, cycles: 1, phase: 0 },
    { bone: 'wingTipL', axis: 'z', amp: 20, cycles: 1, phase: 0.15 },
    { bone: 'wingTipR', axis: 'z', amp: 20, cycles: 1, phase: 0.15 },
    { bone: 'spine', axis: 'x', amp: 5, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.03, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'tail', axis: 'y', amp: 10, cycles: 1, phase: 0.5 },
  ],
  'winged-glide': [ // wings held out, slow bob, tiny steering sway.
    { bone: 'wingL', axis: 'z', amp: 5, cycles: 1, phase: 0 },
    { bone: 'wingR', axis: 'z', amp: 5, cycles: 1, phase: 0 },
    { bone: 'wingTipL', axis: 'z', amp: 3, cycles: 1, phase: 0.1 },
    { bone: 'wingTipR', axis: 'z', amp: 3, cycles: 1, phase: 0.1 },
    { bone: 'spine', axis: 'x', amp: 3, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'head', axis: 'y', amp: 8, cycles: 1, phase: 0 },
  ],
  'winged-perch': [ // wings fold back (yaw) + droop, body settles.
    { bone: 'wingL', axis: 'y', amp: 40, cycles: 1, phase: 0, ease: true },
    { bone: 'wingR', axis: 'y', amp: -40, cycles: 1, phase: 0, ease: true },
    { bone: 'wingL', axis: 'z', amp: 10, cycles: 1, phase: 0, ease: true },
    { bone: 'wingR', axis: 'z', amp: 10, cycles: 1, phase: 0, ease: true },
    { bone: 'spine', axis: 'x', amp: 6, cycles: 1, phase: 0, ease: true },
    { bone: 'hips', axis: 'y', amp: -0.04, cycles: 1, phase: 0, unit: 'm', ease: true },
    { bone: 'head', axis: 'x', amp: 8, cycles: 1, phase: 0, ease: true },
  ],
  'fourarm-lift': [ // two arm pairs lift in sequence (pair 2 trails by 0.5).
    { bone: 'armL', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'armR', axis: 'x', amp: 45, cycles: 1, phase: 0, ease: true },
    { bone: 'arm2L', axis: 'x', amp: 45, cycles: 1, phase: 0.5, ease: true },
    { bone: 'arm2R', axis: 'x', amp: 45, cycles: 1, phase: 0.5, ease: true },
    { bone: 'spine', axis: 'x', amp: 8, cycles: 1, phase: 0, ease: true },
    { bone: 'head', axis: 'x', amp: 5, cycles: 1, phase: 0, ease: true },
  ],
  'centaur-walk': [ // diagonal 4-leg walk (same phases as quad-walk) +
    // human arms counter-swinging against the front legs.
    { bone: 'frontLegL', axis: 'x', amp: 25, cycles: 1, phase: 0 },
    { bone: 'hindLegR', axis: 'x', amp: 25, cycles: 1, phase: 0 },
    { bone: 'frontLegR', axis: 'x', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'hindLegL', axis: 'x', amp: 25, cycles: 1, phase: 0.5 },
    { bone: 'frontForeL', axis: 'x', amp: 15, cycles: 1, phase: 0.1 },
    { bone: 'hindCalfR', axis: 'x', amp: 15, cycles: 1, phase: 0.1 },
    { bone: 'frontForeR', axis: 'x', amp: 15, cycles: 1, phase: 0.6 },
    { bone: 'hindCalfL', axis: 'x', amp: 15, cycles: 1, phase: 0.6 },
    { bone: 'armL', axis: 'x', amp: 22, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 22, cycles: 1, phase: 0 },
    { bone: 'spine', axis: 'x', amp: 4, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.02, cycles: 2, phase: 0, unit: 'm' },
    { bone: 'tail', axis: 'y', amp: 12, cycles: 1, phase: 0 },
  ],
  'centaur-run': [ // diagonal 4-leg run + bigger arm counter-swing.
    { bone: 'frontLegL', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'hindLegR', axis: 'x', amp: 40, cycles: 1, phase: 0 },
    { bone: 'frontLegR', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'hindLegL', axis: 'x', amp: 40, cycles: 1, phase: 0.5 },
    { bone: 'frontForeL', axis: 'x', amp: 25, cycles: 1, phase: 0.1 },
    { bone: 'hindCalfR', axis: 'x', amp: 25, cycles: 1, phase: 0.1 },
    { bone: 'frontForeR', axis: 'x', amp: 25, cycles: 1, phase: 0.6 },
    { bone: 'hindCalfL', axis: 'x', amp: 25, cycles: 1, phase: 0.6 },
    { bone: 'armL', axis: 'x', amp: 38, cycles: 1, phase: 0.5 },
    { bone: 'armR', axis: 'x', amp: 38, cycles: 1, phase: 0 },
    { bone: 'spine', axis: 'x', amp: 10, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.05, cycles: 2, phase: 0, unit: 'm' },
  ],
  'snake-slither': [ // lateral spine wave, one full wave along the body:
    // segments phase 0 / 0.25 / 0.5 / 0.75, head follows the tail of the wave.
    { bone: 'spine1', axis: 'y', amp: 18, cycles: 1, phase: 0 },
    { bone: 'spine2', axis: 'y', amp: 18, cycles: 1, phase: 0.25 },
    { bone: 'spine3', axis: 'y', amp: 18, cycles: 1, phase: 0.5 },
    { bone: 'spine4', axis: 'y', amp: 18, cycles: 1, phase: 0.75 },
    { bone: 'head', axis: 'y', amp: 12, cycles: 1, phase: 0.9 },
    { bone: 'hips', axis: 'y', amp: 0.01, cycles: 2, phase: 0, unit: 'm' },
  ],
  'spider-walk': [ // alternating tetrapod: legs 1+3 on one side step with
    // legs 2+4 on the other side (phase 0), the rest at phase 0.5.
    { bone: 'leg1L', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'leg3L', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'leg2R', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'leg4R', axis: 'x', amp: 20, cycles: 1, phase: 0 },
    { bone: 'leg2L', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
    { bone: 'leg4L', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
    { bone: 'leg1R', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
    { bone: 'leg3R', axis: 'x', amp: 20, cycles: 1, phase: 0.5 },
    { bone: 'spine', axis: 'x', amp: 2, cycles: 1, phase: 0 },
    { bone: 'hips', axis: 'y', amp: 0.01, cycles: 2, phase: 0, unit: 'm' },
  ],
  'ghost-hover': [ // hover bob + slow arm float; NO leg tracks by design.
    { bone: 'hips', axis: 'y', amp: 0.08, cycles: 1, phase: 0, unit: 'm' },
    { bone: 'spine', axis: 'x', amp: 5, cycles: 1, phase: 0 },
    { bone: 'armL', axis: 'z', amp: 20, cycles: 1, phase: 0 },
    { bone: 'armR', axis: 'z', amp: 20, cycles: 1, phase: 0.5 },
    { bone: 'head', axis: 'y', amp: 10, cycles: 1, phase: 0 },
  ],
};

export function generateProceduralClip(clip) {
  const tracks = KIND_TRACKS[clip.kind] || KIND_TRACKS.idle;
  const fps = 24;
  const frames = Math.max(2, Math.round(clip.duration * fps));
  const out = tracks.map((t) => {
    const times = [], values = [];
    for (let f = 0; f <= frames; f++) {
      const u = f / frames; // 0..1, u=1 is the seam (= u=0)
      const ang = 2 * Math.PI * t.cycles * u + t.phase * 2 * Math.PI;
      // ease tracks: smooth 0 -> amp -> 0 bump (seamless); others: sine.
      const v = t.ease ? t.amp * (1 - Math.cos(2 * Math.PI * u)) / 2 : Math.sin(ang) * t.amp;
      times.push(u * clip.duration);
      values.push(v);
    }
    // Force exact seam: last value = first value.
    values[values.length - 1] = values[0];
    return { bone: t.bone, axis: t.axis, unit: t.unit || 'deg', times, values };
  });
  return { id: clip.id, name: clip.name, duration: clip.duration, kind: clip.kind,
    form: clip.form || 'human',
    fps, frames, procedural: true, tracks: out };
}

// Seam error: max |last - first| across tracks (must be 0).
export function clipSeamError(procClip) {
  return Math.max(...procClip.tracks.map((t) => Math.abs(t.values[t.values.length - 1] - t.values[0])));
}
