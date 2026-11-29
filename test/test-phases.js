// test-phases.js — Node harness for the 7-phase Animation logic + tool inventory.
// Run: node test/test-phases.js   (run twice; counts must match)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, TOTAL_CLIPS, getClip, generateProceduralClip, clipSeamError } from '../js/packs.js';
import { PROFILES, generateRig, skinWeights, countVertsNear, checkNeckHeadGeometry, parentOf } from '../js/rig.js';
import { ROLES, autoMap, applyManualFix } from '../js/mapping.js';
import { generateRetarget, applySelected, exportableClips } from '../js/retarget.js';
import { scoreTestRig, TEST_RIG_PASS } from '../js/testrig.js';
import { freshState, computeSteps, resetForNewCharacter, nextStepLabel } from '../js/state.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(`${name} ${detail}`); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---- Packs (observed data) ----
check('packs: 5 packs', PACKS.length === 5);
check('packs: total 81 clips (5+40+12+12+12)', TOTAL_CLIPS === 81);
const melee = PACKS.find((p) => p.id === 'attack-melee');
const motif = PACKS.find((p) => p.id === 'motifect-daily');
check('melee: 5 clips', melee.clips.length === 5);
check('melee: durations 1.37/1.37/1.27/1.37/1.27',
  eq(melee.clips.map((c) => c.duration), [1.37, 1.37, 1.27, 1.37, 1.27]));
check('melee: source skeleton 161 joints', melee.sourceSkeletonJoints === 161);
check('motifect: 40 clips', motif.clips.length === 40);
check('motifect: source skeleton 76 joints', motif.sourceSkeletonJoints === 76);
check('motifect: first clip bow_greeting 4.97', motif.clips[0].id === 'bow_greeting' && motif.clips[0].duration === 4.97);
check('motifect: last clip yawn_and_stretch 5.97', motif.clips[39].id === 'yawn_and_stretch' && motif.clips[39].duration === 5.97);
check('motifect: nod_yes 3.97', getClip('motifect-daily', 'nod_yes').duration === 3.97);
check('motifect: wave_hello 5.97', getClip('motifect-daily', 'wave_hello').duration === 5.97);

// ---- Procedural clips: seamless loops ----
let seamFails = 0;
for (const p of PACKS) for (const c of p.clips) {
  const pc = generateProceduralClip(c);
  if (clipSeamError(pc) !== 0) seamFails++;
  if (pc.frames !== Math.max(2, Math.round(c.duration * 24))) seamFails++;
  if (!pc.tracks.length || !pc.procedural) seamFails++;
}
check('procedural: all 45 clips seam error 0 + frames = duration*24', seamFails === 0, `seamFails=${seamFails}`);

// ---- Rig profiles ----
check('rig: Basic 35 bones', PROFILES.basic35.bones.length === 35);
check('rig: Standard 64 bones', PROFILES.standard64.bones.length === 64);
check('rig: Advanced 133 bones', PROFILES.advanced133.bones.length === 133, `got ${PROFILES.advanced133.bones.length}`);
check('rig: profile labels', PROFILES.basic35.label === 'Basic 35' && PROFILES.standard64.label === 'Standard 64');
const rig64 = generateRig('standard64', 1.0);
check('rig: generateRig standard64 = 64 joints', rig64.jointCount === 64);
check('rig: generated joints have parents (except Root)',
  rig64.joints.filter((j) => j.parent === null).length === 1 && rig64.joints.find((j) => j.name === 'Head').position[1] > 0.8);
check('rig: Hips at 0.52H', Math.abs(rig64.joints.find((j) => j.name === 'Pelvis').position[1] - 0.52) < 0.01);
// ---- H3: generated rigs must be geometrically valid ----
// (a) Head's parent follows the profile: Neck02 on standard64/advanced133
// (which have no plain Neck), Neck on basic35.
for (const [pid, want] of [['basic35', 'Neck'], ['standard64', 'Neck02'], ['advanced133', 'Neck02']]) {
  const r = generateRig(pid, 1.0);
  check(`rig H3: Head parent is ${want} on ${pid}`,
    r.joints.find((j) => j.name === 'Head').parent === want);
}
// (b) ToeTip parents to Toe, not to the nonexistent Toe03 (regex order bug).
check('rig H3: ToeTip parent is Toe (not Toe03)',
  parentOf('ToeTip_L', 'advanced133') === 'Toe_L' && parentOf('ToeTip_R', 'advanced133') === 'Toe_R'
  && parentOf('ThumbTip_L', 'advanced133') === 'Thumb03_L');
// (c) For every profile: all parents exist, no two joints of different roles
// share a position (Root/Pelvis is the one allowed coincidence), and no bone
// segment has zero length (except Root->Pelvis).
for (const pid of ['basic35', 'standard64', 'advanced133']) {
  const r = generateRig(pid, 1.0);
  const names = new Set(r.joints.map((j) => j.name));
  const dangling = r.joints.filter((j) => j.parent !== null && !names.has(j.parent));
  check(`rig H3 ${pid}: all parents exist`, dangling.length === 0,
    dangling.map((j) => `${j.name}->${j.parent}`).join(', '));
  const seen = new Map();
  const dups = [];
  for (const j of r.joints) {
    const k = JSON.stringify(j.position);
    if (seen.has(k)) {
      const other = seen.get(k);
      const allowed = (other === 'Root' && j.name === 'Pelvis') || (other === 'Pelvis' && j.name === 'Root');
      if (!allowed) dups.push(`${other}=${j.name}@${k}`);
    } else seen.set(k, j.name);
  }
  check(`rig H3 ${pid}: no coincident joints (except Root/Pelvis)`, dups.length === 0, dups.join('; '));
  const posByName = {};
  r.joints.forEach((j) => { posByName[j.name] = j.position; });
  const zero = r.joints.filter((j) => j.parent && posByName[j.parent]
    && JSON.stringify(posByName[j.parent]) === JSON.stringify(j.position) && j.name !== 'Pelvis');
  check(`rig H3 ${pid}: no zero-length segments (except Root->Pelvis)`, zero.length === 0,
    zero.map((j) => `${j.parent}->${j.name}`).join(', '));
}
// (d) Spot checks that the split joints actually moved apart.
const pos64 = {};
rig64.joints.forEach((j) => { pos64[j.name] = j.position; });
check('rig H3: Chest 0.72H / UpperChest 0.76H / Neck01 0.80H / Neck02 0.84H',
  Math.abs(pos64.Chest[1] - 0.72) < 1e-9 && Math.abs(pos64.UpperChest[1] - 0.76) < 1e-9
  && Math.abs(pos64.Neck01[1] - 0.80) < 1e-9 && Math.abs(pos64.Neck02[1] - 0.84) < 1e-9);
check('rig H3: foot chain splits along the foot (Talus 0.055H -> Ball 0.02H, z 0.01 -> 0.06)',
  pos64.Talus_L[1] > pos64.Calcaneus_L[1] && pos64.Calcaneus_L[1] > pos64.MidFoot_L[1]
  && pos64.MidFoot_L[1] > pos64.Ball_L[1] && pos64.Ball_L[2] > pos64.MidFoot_L[2]
  && pos64.MidFoot_L[2] > pos64.Talus_L[2]);
check('rig H3: twists sit along their limbs (25% of the segment)',
  Math.abs(pos64.UpperArmTwist_L[1] - 0.7275) < 1e-9 && Math.abs(pos64.CalfTwist_L[1] - 0.225) < 1e-9
  && Math.abs(pos64.ThighTwist_L[1] - 0.445) < 1e-9);
const skin = skinWeights([[0, 0.5, 0], [0.1, 0.9, 0], [0, 0.06, 0]], [{ a: [0, 0.52, 0], b: [0, 0.9, 0] }, { a: [0, 0.52, 0], b: [0, 0.06, 0] }]);
check('skin: weights sum 1.0, unweighted 0', skin.unweighted === 0 && skin.maxDev < 1e-9, `maxDev=${skin.maxDev}`);
check('neck check: hollow shell (no verts near neck) is NOT usable',
  checkNeckHeadGeometry([[0, 0.3, 0], [0.5, 0.5, 0]], 1.0).usable === false);
check('neck check: error names Neck',
  (checkNeckHeadGeometry([[0, 0.3, 0]], 1.0).error || '').includes('Neck has no surrounding geometry'));
check('neck check: verts near neck/head pass',
  checkNeckHeadGeometry([[0, 0.80, 0], [0, 0.90, 0]], 1.0).usable === true);
check('countVertsNear: radius 0.05', countVertsNear([[0, 0.80, 0], [0, 0.9, 0]], [0, 0.80, 0], 0.05) === 1);

// ---- Mapping: 23 roles ----
const MIXAMO21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
check('mapping: 23 roles', ROLES.length === 23);
const m21 = autoMap(MIXAMO21);
check('mapping: Mixamo 21 -> 19/23', m21.mapped === 19, m21.summary);
check('mapping: Mixamo 21 coverage >= 80% (ready)', m21.ready === true && Math.abs(m21.coverage - 19 / 23) < 1e-9);
check('mapping: Spine ambiguous HIGH warning',
  m21.warnings.some((w) => w.role === 'spine' && w.level === 'High' && w.text.includes('ambiguous')));
check('mapping: Chest missing HIGH warning',
  m21.warnings.some((w) => w.role === 'chest' && w.level === 'High'));
const m64 = autoMap(PROFILES.standard64.bones);
check('mapping: Standard 64 -> 23/23', m64.mapped === 23, m64.summary);
const m21fixed = applyManualFix(m21, 'spine', 'Spine');
check('mapping: manual fix Spine->Spine gives 20/23', m21fixed.mapped === 20, m21fixed.summary);
check('mapping: manual fix Chest->Spine1 gives 21/23',
  applyManualFix(m21fixed, 'chest', 'Spine1').mapped === 21);

// ---- Retarget ----
const hello = getClip('motifect-daily', 'wave_hello');
const attack = getClip('attack-melee', 'Primary_Melee_A_Slow');
const r1 = generateRetarget([hello, attack], { coverage: 0.97, rigUsable: true });
check('retarget: wave_hello Ready at 97%', r1.find((r) => r.clipId === 'wave_hello').status === 'Ready');
check('retarget: attack REVIEW (strong spine)', r1.find((r) => r.clipId === 'Primary_Melee_A_Slow').status === 'REVIEW');
const r2 = generateRetarget([hello], { coverage: 0.7, rigUsable: true });
check('retarget: coverage <80% -> FAIL', r2[0].status === 'FAIL');
const r3 = generateRetarget([hello], { coverage: 0.97, rigUsable: false });
check('retarget: no rig -> FAIL', r3[0].status === 'FAIL');
const a1 = applySelected(r1, { confirmedReview: false });
check('retarget: REVIEW blocked without confirm', a1.applied.length === 1 && a1.blocked.length === 1);
const a2 = applySelected(r1, { confirmedReview: true });
check('retarget: REVIEW applies after confirm', a2.applied.length === 2 && a2.accepted.length === 2);
const a3 = applySelected([...r1, ...r2], { confirmedReview: true });
check('retarget: FAIL never applies', !a3.applied.includes('wave_hello') || a3.applied.length === 2);
check('retarget: exportable excludes FAIL',
  eq(exportableClips([...r1, ...r2], new Set(a2.accepted)), ['wave_hello', 'Primary_Melee_A_Slow']));

// ---- Test Rig scoring ----
const perfect = { weightMaxDev: 0, unweightedFrac: 0, jointsInsideFrac: 1, feetMinY: 0, symmetryDiff: 0.01, neckVertsNear: 300, headVertsNear: 300, stretchP95: 1.1, stretchMax: 1.5 };
const tPerfect = scoreTestRig(perfect);
check('testrig: perfect measurements score 100 PASS', tPerfect.score === 100 && tPerfect.passed === true, `score=${tPerfect.score}`);
check('testrig: pass threshold is 70', TEST_RIG_PASS === 70);
const bad = { weightMaxDev: 0.05, unweightedFrac: 0.2, jointsInsideFrac: 0.3, feetMinY: 0.1, symmetryDiff: 0.5, neckVertsNear: 0, headVertsNear: 0, stretchP95: 4, stretchMax: 120 };
const tBad = scoreTestRig(bad);
check('testrig: bad measurements FAIL <70', tBad.passed === false && tBad.score < 70, `score=${tBad.score}`);
check('testrig: scoring is labelled self-defined', tPerfect.selfDefined === true);

// ---- State machine ----
const s = freshState();
check('state: fresh gates all false', !s.character && !s.rigUsable && s.selectedClipIds.size === 0);
computeSteps(s);
check('state: first step is Character/active', s.stepStates.character === 'active' && nextStepLabel(s) === 'character');
s.character = { name: 'x.glb' };
computeSteps(s);
check('state: after import, Rig is next', nextStepLabel(s) === 'rig' && s.stepStates.character === 'done');
s.rigUsable = true; s.selectedClipIds.add('wave_hello');
s.retargetResults = [{ clipId: 'wave_hello', status: 'Ready' }];
computeSteps(s);
check('state: retarget NOT done after Generate alone (Apply required)', s.stepStates.retarget === 'active' && nextStepLabel(s) === 'retarget');
s.appliedClipIds.add('wave_hello');
s.acceptedClipIds.add('wave_hello');
computeSteps(s);
check('state: all steps done after accept', Object.values(s.stepStates).every((v) => v === 'done'));
resetForNewCharacter(s);
check('state: new character resets dependents', !s.rigUsable && s.selectedClipIds.size === 0 && s.acceptedClipIds.size === 0);

// ---- Tool inventory (29 pages) ----
const toolPages = ['animation', '3d-viewer', 'analyzer', 'mesh-cleaner', 'retopology', 'lod', 'texture', 'pipeline', 'physics', 'landscape', 'glb-optimizer', 'glb-compressor', 'converter', 'texture-compressor',
  'gltf-viewer', 'obj-viewer', 'stl-viewer', 'glb-inspector', 'model-statistics', 'material-inspector', 'texture-inspector', 'model-optimizer', 'glb-converter', 'obj-converter', 'stl-converter', 'texture-converter', 'texture-atlas', 'model-validator', 'model-metadata', 'file-validator'];
const missing = toolPages.filter((t) => !fs.existsSync(path.join(ROOT, 'tools', `${t}.html`)));
check('tools: all 29 tool pages exist', missing.length === 0, `missing: ${missing.join(', ')}`);
const viewerHtml = fs.readFileSync(path.join(ROOT, 'tools', '3d-viewer.html'), 'utf8');
check('viewer: file input accepts ONLY GLB/glTF/FBX', viewerHtml.includes('accept=".glb,.gltf,.fbx"'));
check('viewer: no OBJ/STL in file input accept', !/accept="[^"]*(\.obj|\.stl)/i.test(viewerHtml));
const home = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check('home: lists 29 tool names', (home.match(/tool-card/g) || []).length >= 29, `cards=${(home.match(/tool-card/g) || []).length}`);

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
