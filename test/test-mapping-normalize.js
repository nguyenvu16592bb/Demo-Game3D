// test-mapping-normalize.js — bone-name normalisation for auto-mapping
// (boss1-Walk fix round, builder 4).
// BUG 1: autoMap() matched bone names case-SENSITIVELY against a fixed alias
// list, so Rigify-style dotted names (boss1: 'Shoulder.L', 'UpperArm.L',
// 'LowerArm.L', 'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toe.L', 'Hand.L')
// mapped 5/23 instead of 21/23 — the whole arm/leg chain was invisible,
// and the Walk clip imported as "no-mappable-bones".
// FIX CONTRACT (builder 1): normalise names before comparing — ignore case
// and separators (space / '.' / '_' / '-') — and rank candidates so a bone
// does not become ambiguous through a weak alias (boss1 'Shoulder.L' is a
// 'shoulder_L' alias of the upperArm role AND the shoulder role's own bone;
// the upperArm role must still resolve to 'UpperArm.L', not go ambiguous).
// Targets (coordinator): boss1 strict 21/23 (missing only spine2 +
// upperChest — boss1 genuinely has no such bones), Mixamo strict >= 20/23,
// nv2 strict 19-20/23 (spine ambiguous-or-resolved) + fallbacks 23/23.
// Guard: 'Toe_L' vs 'ball_l' must NOT be confused — ball_l is a FOOT bone
// (Unreal), never a strict toe match; it may only serve as a toe FALLBACK
// when no toe bone exists at all.
// Fixtures (read-only): boss1 SMOOTHED GLB + nv2_Rigged.glb via
// test/glb-read.js; Mixamo bone list extracted from the real FBX
// ~/workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx
// (4,727,888 B — list verified by strings-scan 2026-12-01).
// Run: node test/test-mapping-normalize.js (writes test-mapping-normalize.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB } from './glb-read.js';
import { ROLES, autoMap, autoMapWithFallbacks } from '../js/mapping.js';
import { sourceBoneToRole } from '../js/mocap-import.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-mapping-normalize.json');
const BOSS1 = path.resolve(process.env.HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23/nhanvat2_Rigged.glb');
const MIXAMO_FBX = path.resolve(process.env.HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx');
// Skeleton bones of the real Mixamo FBX (fingers / _End bones excluded —
// they have no role; list from a strings-scan of the file above).
const MIXAMO_BONES = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2',
  'mixamorig:Neck', 'mixamorig:Head', 'mixamorig:LeftShoulder', 'mixamorig:RightShoulder',
  'mixamorig:LeftArm', 'mixamorig:RightArm', 'mixamorig:LeftForeArm', 'mixamorig:RightForeArm',
  'mixamorig:LeftHand', 'mixamorig:RightHand', 'mixamorig:LeftUpLeg', 'mixamorig:RightUpLeg',
  'mixamorig:LeftLeg', 'mixamorig:RightLeg', 'mixamorig:LeftFoot', 'mixamorig:RightFoot',
  'mixamorig:LeftToeBase', 'mixamorig:RightToeBase'];

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const skinJoints = (file) => {
  const g = parseGLB(file);
  return g.json.skins[0].joints.map((ji) => g.json.nodes[ji].name);
};
const missing = (res) => ROLES.filter((r) => !res.map[r.id]).map((r) => r.id).sort();

// ---------- 0. fixtures exist ----------
check('fixture: boss1 SMOOTHED GLB exists', fs.existsSync(BOSS1), BOSS1);
check('fixture: nv2_Rigged.glb exists', fs.existsSync(NV2), NV2);
check('fixture: Mixamo FBX exists (4,727,888 B)', fs.existsSync(MIXAMO_FBX)
  && fs.statSync(MIXAMO_FBX).size === 4727888, MIXAMO_FBX);
const boss1Bones = skinJoints(BOSS1);
const nv2Bones = skinJoints(NV2);
check('fixture: boss1 has 22 skin joints', boss1Bones.length === 22, boss1Bones.join(','));
check('fixture: nv2 has 21 skin joints', nv2Bones.length === 21, nv2Bones.join(','));

// ---------- 1. boss1 strict: 21/23, missing only spine2 + upperChest ----------
const boss1 = autoMap(boss1Bones);
check('boss1 strict autoMap is 21/23', boss1.mapped === 21 && boss1.total === 23, boss1.summary);
check('boss1 strict missing roles are exactly spine2 + upperChest',
  JSON.stringify(missing(boss1)) === JSON.stringify(['spine2', 'upperChest']), missing(boss1).join(','));
const BOSS1_EXPECT = {
  hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head',
  shoulderL: 'Shoulder.L', shoulderR: 'Shoulder.R',
  upperArmL: 'UpperArm.L', upperArmR: 'UpperArm.R',
  foreArmL: 'LowerArm.L', foreArmR: 'LowerArm.R',
  handL: 'Hand.L', handR: 'Hand.R',
  thighL: 'UpperLeg.L', thighR: 'UpperLeg.R',
  calfL: 'LowerLeg.L', calfR: 'LowerLeg.R',
  footL: 'Foot.L', footR: 'Foot.R',
  toeL: 'Toe.L', toeR: 'Toe.R',
};
for (const [role, bone] of Object.entries(BOSS1_EXPECT)) {
  check(`boss1 strict: ${role} -> ${bone}`, boss1.map[role] === bone, `got ${boss1.map[role]}`);
}
// The disambiguation that makes 21/23 possible: 'Shoulder.L' must NOT make
// upperArm ambiguous (it is a weak 'shoulder_L' alias of the upperArm role).
check('boss1: Shoulder.L does not make upperArm ambiguous',
  autoMap(['Hips', 'Shoulder.L', 'UpperArm.L']).map.upperArmL === 'UpperArm.L'
  && autoMap(['Hips', 'Shoulder.R', 'UpperArm.R']).map.upperArmR === 'UpperArm.R');

// ---------- 2. Mixamo strict >= 20/23, never regressed by normalisation ----------
const mix = autoMap(MIXAMO_BONES);
check('Mixamo strict autoMap is >= 20/23', mix.mapped >= 20 && mix.total === 23, mix.summary);
check('Mixamo strict: spine is Spine or ambiguous (never Spine1/Spine2)',
  mix.map.spine === null || mix.map.spine === 'mixamorig:Spine', `got ${mix.map.spine}`);
check('Mixamo strict: limbs map to the right bones',
  mix.map.upperArmL === 'mixamorig:LeftArm' && mix.map.upperArmR === 'mixamorig:RightArm'
  && mix.map.foreArmL === 'mixamorig:LeftForeArm' && mix.map.thighL === 'mixamorig:LeftUpLeg'
  && mix.map.calfL === 'mixamorig:LeftLeg' && mix.map.footL === 'mixamorig:LeftFoot'
  && mix.map.toeL === 'mixamorig:LeftToeBase' && mix.map.toeR === 'mixamorig:RightToeBase',
  JSON.stringify(mix.map));
const mixFb = autoMapWithFallbacks(MIXAMO_BONES);
check('Mixamo with fallbacks is 23/23', mixFb.mapped === 23, mixFb.summary);

// ---------- 3. nv2 strict 19-20/23 (spine may resolve), fallbacks 23/23 ----------
const nv2 = autoMap(nv2Bones);
check('nv2 strict autoMap is 19 or 20/23', (nv2.mapped === 19 || nv2.mapped === 20) && nv2.total === 23, nv2.summary);
check('nv2 strict: missing roles are a subset of spine/spine2/chest/upperChest',
  missing(nv2).every((r) => ['spine', 'spine2', 'chest', 'upperChest'].includes(r)), missing(nv2).join(','));
check('nv2 strict: all 19 limb roles map to the right bones',
  nv2.map.hips === 'Hips' && nv2.map.neck === 'Neck' && nv2.map.head === 'Head'
  && nv2.map.shoulderL === 'LeftShoulder' && nv2.map.upperArmL === 'LeftArm'
  && nv2.map.foreArmL === 'LeftForeArm' && nv2.map.handL === 'LeftHand'
  && nv2.map.thighL === 'LeftUpLeg' && nv2.map.calfL === 'LeftLeg'
  && nv2.map.footL === 'LeftFoot' && nv2.map.toeL === 'LeftToeBase'
  && nv2.map.shoulderR === 'RightShoulder' && nv2.map.upperArmR === 'RightArm'
  && nv2.map.foreArmR === 'RightForeArm' && nv2.map.handR === 'RightHand'
  && nv2.map.thighR === 'RightUpLeg' && nv2.map.calfR === 'RightLeg'
  && nv2.map.footR === 'RightFoot' && nv2.map.toeR === 'RightToeBase',
  JSON.stringify(nv2.map));
const nv2Fb = autoMapWithFallbacks(nv2Bones);
check('nv2 with fallbacks is 23/23', nv2Fb.mapped === 23, nv2Fb.summary);
const boss1Fb = autoMapWithFallbacks(boss1Bones);
check('boss1 with fallbacks is >= 21/23 (never below strict)', boss1Fb.mapped >= 21, boss1Fb.summary);

// ---------- 4. variant matrix: one bone per role, every separator/case ----------
// Each variant is tested ALONE (with Hips as a neutral anchor) so a failure
// points at normalisation, not at cross-role ambiguity.
const VARIANTS = {
  hips: ['Hips', 'HIPS', 'hips', 'Pelvis', 'pelvis'],
  spine: ['Spine', 'SPINE', 'spine', 'Spine1', 'Spine 1'],
  chest: ['Chest', 'CHEST', 'chest'],
  neck: ['Neck', 'NECK', 'neck'],
  head: ['Head', 'HEAD', 'head'],
  shoulderL: ['Shoulder.L', 'Shoulder_L', 'shoulder.l', 'Shoulder L', 'SHOULDER.L', 'shoulder_L'],
  shoulderR: ['Shoulder.R', 'Shoulder_R', 'shoulder.r', 'Shoulder R', 'SHOULDER.R'],
  upperArmL: ['UpperArm.L', 'UpperArm_L', 'upperarm_l', 'Upper Arm L', 'UPPERARM.L', 'UpperArmL'],
  upperArmR: ['UpperArm.R', 'UpperArm_R', 'upperarm_r', 'Upper Arm R', 'UPPERARM.R', 'UpperArmR'],
  foreArmL: ['LowerArm.L', 'LowerArm_L', 'lowerarm_l', 'ForeArm_L', 'forearm_l', 'Forearm.L', 'Lower Arm L'],
  foreArmR: ['LowerArm.R', 'LowerArm_R', 'lowerarm_r', 'ForeArm_R', 'forearm_r', 'Forearm.R', 'Lower Arm R'],
  handL: ['Hand.L', 'Hand_L', 'hand_l', 'Hand L', 'HAND.L'],
  handR: ['Hand.R', 'Hand_R', 'hand_r', 'Hand R', 'HAND.R'],
  thighL: ['UpperLeg.L', 'UpperLeg_L', 'upperleg_l', 'Thigh_L', 'thigh_l', 'ThighL', 'Upper Leg L'],
  thighR: ['UpperLeg.R', 'UpperLeg_R', 'upperleg_r', 'Thigh_R', 'thigh_r', 'ThighR', 'Upper Leg R'],
  calfL: ['LowerLeg.L', 'LowerLeg_L', 'lowerleg_l', 'Calf_L', 'calf_l', 'Shin.L', 'Lower Leg L'],
  calfR: ['LowerLeg.R', 'LowerLeg_R', 'lowerleg_r', 'Calf_R', 'calf_r', 'Shin.R', 'Lower Leg R'],
  footL: ['Foot.L', 'Foot_L', 'foot_l', 'Foot L', 'FOOT.L'],
  footR: ['Foot.R', 'Foot_R', 'foot_r', 'Foot R', 'FOOT.R'],
  toeL: ['Toe.L', 'Toe_L', 'toe_l', 'Toe L', 'TOE.L'],
  toeR: ['Toe.R', 'Toe_R', 'toe_r', 'Toe R', 'TOE.R'],
};
let variantFailures = [];
for (const [role, names] of Object.entries(VARIANTS)) {
  for (const name of names) {
    const rig = role === 'hips' ? [name] : ['Hips', name];
    const got = autoMap(rig).map[role];
    if (got !== name) variantFailures.push(`${role} '${name}' -> ${got}`);
  }
}
check(`variant matrix: all ${Object.values(VARIANTS).flat().length} name variants map to their role`,
  variantFailures.length === 0, variantFailures.slice(0, 8).join(' | ') + (variantFailures.length > 8 ? ` (+${variantFailures.length - 8} more)` : ''));
// L/R must never be confused by normalisation.
check('normalisation never confuses L/R',
  autoMap(['Hips', 'UpperArm.L']).map.upperArmR === null
  && autoMap(['Hips', 'UpperArm.R']).map.upperArmL === null
  && autoMap(['Hips', 'Toe.L']).map.toeR === null
  && autoMap(['Hips', 'Toe.R']).map.toeL === null);
// sourceBoneToRole (the mocap-import lookup) must normalise the same way —
// otherwise the Walk clip still imports as "no-mappable-bones" even when
// autoMap is fixed.
check('sourceBoneToRole normalises boss1 names the same way',
  sourceBoneToRole('UpperArm.L') === 'upperArmL' && sourceBoneToRole('LowerArm.L') === 'foreArmL'
  && sourceBoneToRole('UpperLeg.L') === 'thighL' && sourceBoneToRole('LowerLeg.L') === 'calfL'
  && sourceBoneToRole('Foot.L') === 'footL' && sourceBoneToRole('Toe.L') === 'toeL'
  && sourceBoneToRole('Shoulder.L') === 'shoulderL' && sourceBoneToRole('Hand.L') === 'handL',
  `UpperArm.L=${sourceBoneToRole('UpperArm.L')} Foot.L=${sourceBoneToRole('Foot.L')} Toe.L=${sourceBoneToRole('Toe.L')}`);

// ---------- 5. Toe_L vs ball_l: never confused ----------
// Standard64-style rig has BOTH Toe_L and Ball_L (ball = foot, not toe).
const rigBall = ['Hips', 'Spine', 'Foot_L', 'Toe_L', 'ball_l', 'Foot_R', 'Toe_R', 'ball_r'];
const mBall = autoMap(rigBall);
check("Toe_L vs ball_l: strict toeL is Toe_L (not ball_l)", mBall.map.toeL === 'Toe_L', `got ${mBall.map.toeL}`);
check("Toe_L vs ball_l: strict toeR is Toe_R (not ball_r)", mBall.map.toeR === 'Toe_R', `got ${mBall.map.toeR}`);
check("Toe_L vs ball_l: strict footL is Foot_L (not ball_l)",
  mBall.map.footL === 'Foot_L', `got ${mBall.map.footL}`);
check("Toe_L vs ball_l: no strict role maps to ball_l / ball_r",
  !Object.values(mBall.map).includes('ball_l') && !Object.values(mBall.map).includes('ball_r'),
  JSON.stringify(mBall.map));
// A rig with ONLY ball_l (Unreal-style, no toe bone, no Foot_L bone): toe
// may SHARE ball_l via fallback — and only via fallback, explicitly marked
// shared. (When a real Foot_L exists, the fallback prefers Foot_L over
// ball_l — ROLE_FALLBACKS order Foot_L first.)
const rigBallOnly = ['Hips', 'ball_l'];
check('ball_l alone: strict toeL stays null (ball is not a toe alias)',
  autoMap(rigBallOnly).map.toeL === null, `got ${autoMap(rigBallOnly).map.toeL}`);
const fbBallOnly = autoMapWithFallbacks(rigBallOnly);
check('ball_l alone: fallback shares ball_l as toeL and marks it shared',
  fbBallOnly.map.toeL === 'ball_l' && fbBallOnly.shared.toeL === 'ball_l',
  `map.toeL=${fbBallOnly.map.toeL} shared=${JSON.stringify(fbBallOnly.shared)}`);
check('Foot_L present: fallback prefers the real foot over ball_l',
  autoMapWithFallbacks(['Hips', 'Foot_L', 'ball_l']).map.toeL === 'Foot_L');

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  boss1: { bones: boss1Bones, mapped: boss1.mapped, missing: missing(boss1), summary: boss1.summary },
  mixamo: { mapped: mix.mapped, summary: mix.summary, fallbacks: mixFb.summary },
  nv2: { bones: nv2Bones, mapped: nv2.mapped, missing: missing(nv2), summary: nv2.summary, fallbacks: nv2Fb.summary },
  variantFailures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
