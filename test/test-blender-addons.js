// test-blender-addons.js — Node tests for tools/blender-addons.html
// (ARP Full simulation: Smart, Modular, IK/FK + Foot Roll, Facial,
// Remap, Export, Skinning, Secondary, Custom, Rigify, Compare, Pipeline).
// Run: node test/test-blender-addons.js
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoPlaceMarkers, guessMarkers, buildArpRig, moveMarker, measureSmartRig, SMART_MARKERS, ARP_CONTROLS, ARP_IK_CHAINS } from '../js/arp-smart.js';
import { ARP_MODULES, ARP_PRESETS, fingerBones, toeBones, buildCreatureRig, buildQuadrupedRig } from '../js/arp-modular.js';
import { HAND_POSES, fingerAngles, handCurlScore, footRoll, ikFkBlend, threeBoneIkQuadruped, stretchyLimb, squashStretch } from '../js/arp-ikfk.js';
import { FACIAL_BONES, FACIAL_EXPRESSIONS, applyExpression, lookAt, measureFacialRig } from '../js/arp-facial.js';
import { REMAP_SOURCES, sourceJoints, arpTargetJoints, buildRemapTable, remapClip, remapOffset, quickRigConvert } from '../js/arp-remap.js';
import { ENGINE_PRESETS, EXPORT_TYPES, renameForEngine, twistBoneEffect, buildBlenderExportScript, measureExport } from '../js/arp-export.js';
import { autoWeights, voxelizeWeights, splitPartsWeights, measureSkinning } from '../js/arp-skin.js';
import { SECONDARY_MODES, applySecondary, autoAPose, stretchyMeasure, squashStretchMeasure } from '../js/arp-secondary.js';
import { buildCustomRigDefinition, BONE_SHAPES, setBoneShape, childOfSwitch, multiCharacterScene, ARP_UI_THEMES, uiTheme } from '../js/arp-custom.js';
import { generateRigifyRig, compareArpVsRigify, RIGIFY_METARIGS } from '../js/arp-rigify.js';
import { ARP_PRICES, LITE_VS_FULL, TOOL_COMPARE, ADVISOR_GOALS, recommend, INTEGRATION_PATHS, lockedPanelsForEdition, editionSummary } from '../js/arp-compare.js';
import { FREE_PIPELINE_STEPS, simulatePipelineStep, pipelineSummary } from '../js/arp-pipeline.js';
import { generateRig } from '../js/rig.js';
import { PUPPET_INFO, PUPPET_LIMB_TYPES, buildPuppetRig, puppetRigTimeCheck, changeLimbType, silhouetteCue, autoSkin, addLimbAfterSkin, sampleFootTrajectory, measureFootSlide, PUPPET_CLIP_KINDS, generatePuppetClip, motionPath, pinMotionPath, onionSkin, monitorDeformation, scaleVisualization, quickRigCheck, rigifyConvert, mergeSkeletons, STICK_TARGETS, stickTo, PUPPET_COMPARE, PUPPET_WHEN } from '../js/puppet-studio.js';
import { ADDON_CATALOG, ADDON_CATEGORIES, ADDON_PRICE_FILTERS, defaultAddonState, filterAddons, countLockedPanels, addonById, buildManifest, parseManifest } from '../js/addonmgr-catalog.js';
import { parseBlInfo, listZipEntries, readAddonFile } from '../js/addonmgr-blinfo.js';
import { buildBlenderInstallScript } from '../js/addonmgr-script.js';
import { execSync } from 'node:child_process';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
const measured = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- 1. Smart Rigging ----------
const markers = autoPlaceMarkers(1);
check('smart: 8 markers', markers.length === 8, markers.map((m) => m.id).join(','));
check('smart: marker ids = SMART_MARKERS', SMART_MARKERS.every((m, i) => markers[i].id === m.id));
check('smart: chin marker near head top', markers.find((m) => m.id === 'chin').position[1] > 0.8);
const guessed = guessMarkers(1, { chibi: true });
check('smart: guess markers all have confidence', guessed.every((g) => g.confidence > 0.7 && g.confidence <= 1 && g.aiGuessed));
check('smart: chibi chin confidence lower than normal', guessMarkers(1, { chibi: true }).find((g) => g.id === 'chin').confidence < guessMarkers(1, { chibi: false }).find((g) => g.id === 'chin').confidence);
const smart = buildArpRig(markers, 1);
check('smart: deform 64', smart.deformCount === 64, `deform=${smart.deformCount}`);
check('smart: controls 18', smart.controlCount === ARP_CONTROLS.length, `controls=${smart.controlCount}`);
check('smart: total joints 82', smart.jointCount === 82, `joints=${smart.jointCount}`);
check('smart: 4 IK chains', smart.ikChains === ARP_IK_CHAINS.length);
check('smart: mapping 23 roles measured', smart.mapping.mapped >= 15 && smart.mapping.total === 23, `mapped=${smart.mapping.mapped}/23`);
check('smart: build time < 500ms', smart.buildMs < 500, `buildMs=${smart.buildMs}`);
const moved = moveMarker(markers, 'wristL', [0.26, 0.42, 0.01], 1);
check('smart: non-destructive move affects only arm chain', moved.affectedCount === 7 && moved.affectedBones.includes('hand_l'), `affected=${moved.affectedCount}`);
check('smart: non-destructive rebuild keeps joint count', moved.jointCount === smart.jointCount);
const mSmart = measureSmartRig(1);
measured.smart = mSmart;
check('smart: measure total < 500ms', mSmart.totalMs < 500, `totalMs=${mSmart.totalMs}`);

// ---------- 2. Modular Rigging ----------
check('modular: 13 module types', Object.keys(ARP_MODULES).length === 13);
check('modular: presets Human/Dog/Horse/Bird/Spider/Centaur/Dragon', ['human', 'dog', 'horse', 'bird', 'spider', 'centaur', 'dragon'].every((p) => ARP_PRESETS[p]));
check('modular: finger bones 5x3 per side', fingerBones(5, 'l').length === 15 && fingerBones(3, 'r').length === 9);
check('modular: toe bones 5 per side', toeBones(5, 'l').length === 5);
const human = buildCreatureRig('human', { height: 1 });
check('modular: human rig has fingers+toes', human.fingerCount === 30 && human.toeCount === 10, `fingers=${human.fingerCount} toes=${human.toeCount}`);
const spider = buildCreatureRig('spider', { height: 1 });
check('modular: spider has 8 legs', spider.limbCount === 8, `limbs=${spider.limbCount}`);
const centaur = buildCreatureRig('centaur', { height: 1 });
check('modular: centaur has 6 legs + 2 arms', centaur.limbCount === 8 && centaur.modules.leg === 6, `limbs=${centaur.limbCount}`);
const dragon = buildCreatureRig('dragon', { height: 1 });
check('modular: dragon has wings + tail + spline', dragon.modules.wing === 2 && dragon.modules.tail === 1 && dragon.modules.spline === 1);
const quad = buildQuadrupedRig(1);
check('modular: quadruped 26 joints (soidown)', quad.jointCount === 26, `joints=${quad.jointCount}`);
check('modular: quadruped Smart NOT usable', quad.smartUsable === false && quad.ik3 === true);
measured.modular = { human: human.jointCount, spider: spider.jointCount, centaur: centaur.jointCount, dragon: dragon.jointCount, quadruped26: quad.jointCount };

// ---------- 3. IK/FK + Foot Roll ----------
check('ikfk: 6 hand poses', Object.keys(HAND_POSES).length === 6);
const fist = fingerAngles('fist', 5);
check('ikfk: fist curls all fingers', Object.keys(fist).length === 5 && fist.index[0] === 75);
check('ikfk: open hand curl score ~6%', handCurlScore('open') < 10, `open=${handCurlScore('open')}%`);
check('ikfk: fist curl score > 80%', handCurlScore('fist') > 80, `fist=${handCurlScore('fist')}%`);
const roll0 = footRoll(0);
check('ikfk: foot roll 0 = flat on ground', roll0.heelDeg === 0 && roll0.toeContact === 1);
const roll05 = footRoll(0.5);
check('ikfk: foot roll 0.5 heel lifted, ball rolling', roll05.heelDeg === 35 && roll05.ballDeg > 0 && roll05.ballDeg < 45, `heel=${roll05.heelDeg} ball=${roll05.ballDeg}`);
const roll1 = footRoll(1);
check('ikfk: foot roll 1.0 full (heel 35 / ball 45 / toe 30)', roll1.heelDeg === 35 && roll1.ballDeg === 45 && roll1.toeDeg === 30);
check('ikfk: foot roll heel lift grows with roll', footRoll(0.2).heelLiftM > 0 && footRoll(0.4).heelLiftM > footRoll(0.2).heelLiftM);
const blend = ikFkBlend(['upperarm_l', 'forearm_l', 'hand_l'], [10, 20, 5], [40, 60, 30], 0.5);
check('ikfk: IK/FK blend 0.5 = midpoint', approx(blend.blended[0], 25) && approx(blend.blended[1], 40), `blended=${blend.blended}`);
check('ikfk: IK/FK blend 1.0 = IK exact (error 0)', ikFkBlend(['a', 'b', 'c'], [10, 20, 5], [40, 60, 30], 1).targetErrorDeg === 0);
const ik3 = threeBoneIkQuadruped(0.3, 0.28, 0.1, [0.2, -0.4]);
check('ikfk: 3-bone IK quadruped reachable', ik3.reachable === true && ik3.reachErrM === 0, `thigh=${ik3.thighDeg} knee=${ik3.kneeDeg}`);
const ik3far = threeBoneIkQuadruped(0.3, 0.28, 0.1, [2, -2]);
check('ikfk: 3-bone IK out of reach reports error', ik3far.reachable === false && ik3far.reachErrM > 0);
const st = stretchyLimb([0.3, 0.28], 1.5);
check('ikfk: stretchy limb 1.5x length', approx(st.totalAfter, 0.87) && st.radiusScale < 1, `total=${st.totalAfter} r=${st.radiusScale}`);
const sq = squashStretch(0.8);
check('ikfk: squash keeps volume ~1', approx(sq.volumeKept, 1, 0.01), `volume=${sq.volumeKept}`);
measured.ikfk = { footRoll05: roll05, footRoll1: roll1, handCurl: { open: handCurlScore('open'), fist: handCurlScore('fist') }, ik3 };

// ---------- 4. Facial Rig ----------
check('facial: 16 facial bones', FACIAL_BONES.length === 16);
check('facial: 6 expressions', Object.keys(FACIAL_EXPRESSIONS).length === 6);
const smile = applyExpression('smile', 1);
check('facial: smile lifts lip corners', smile.values.lip_corner_l === 18 && smile.activeBones >= 5, `active=${smile.activeBones}`);
check('facial: smile symmetric', smile.asymmetryDeg === 0);
const blink = applyExpression('blink', 0.5);
check('facial: blink 0.5 = half close', blink.values.eyelid_upper_l === -21);
const look = lookAt(30, -10);
check('facial: lookAt clamps + applies', look.eye_l.yaw === 30 && look.eye_l.pitch === -10);
const mFacial = measureFacialRig();
check('facial: measure 16 bones / 6 expressions', mFacial.boneCount === 16 && mFacial.expressions === 6);
measured.facial = { smile, blinkHalf: blink.values.eyelid_upper_l };

// ---------- 5. Remap ----------
check('remap: 5 source skeletons', Object.keys(REMAP_SOURCES).length === 5);
const mixJoints = sourceJoints('mixamo21', 1);
check('remap: Mixamo source has 21 joints', mixJoints.length === 21, `joints=${mixJoints.length}`);
const arpTgt = arpTargetJoints(1);
check('remap: ARP target deform 64', arpTgt.length === 64);
const table = buildRemapTable('mixamo21', 1);
measured.remapTable = { mapped: table.mapped, targetCount: table.targetCount, coverage: table.coverage, timeMs: table.timeMs };
check('remap: Mixamo→ARP maps 39/64 (60.9%) — thiếu clavicle + ngón tay', table.mapped === 39 && table.unmapped.some((u) => u.includes('index01')), `mapped=${table.mapped}/${table.targetCount} (${table.coverage}%)`);
check('remap: table time < 500ms', table.timeMs < 500);
const remapped = remapClip('basic-states-12', 'basic_walk', 'mixamo21', 1);
measured.remapClip = { mappedRoles: remapped.mappedRoles, maxAngleErrorDeg: remapped.maxAngleErrorDeg, retargetMs: remapped.retargetMs, coverage: remapped.coverage };
check('remap: walk clip remapped, roles mapped', remapped.mappedRoles.includes('legL') && remapped.mappedRoles.includes('legR'), `roles=${remapped.mappedRoles}`);
check('remap: angle error 0 on matching structure', remapped.maxAngleErrorDeg === 0);
const off = remapOffset(1.7, 1.0);
check('remap: offset tool scales 1.7m → 1.0m', approx(off.scale, 0.588, 0.001) && off.footLiftM > 0, `scale=${off.scale}`);
const qr = quickRigConvert('mixamo21', 1);
measured.quickRig = { sourceBones: qr.sourceBones, arpDeform: qr.arpDeform, coverage: qr.coverage, timeMs: qr.timeMs };
check('remap: Quick Rig converts Mixamo 21 → ARP', qr.sourceBones === 21 && qr.arpDeform === 64 && qr.mapped >= 15, `mapped=${qr.mapped}`);
const tableRigify = buildRemapTable('rigify', 1);
check('remap: Rigify→ARP maps 64/64 (chuỗi + tên khớp gần ARP)', tableRigify.mapped === 64, `mapped=${tableRigify.mapped}`);
const tableUnreal = buildRemapTable('unreal', 1);
check('remap: Unreal→ARP maps 64/64 (cùng quy ước snake_case)', tableUnreal.mapped === 64, `mapped=${tableUnreal.mapped}`);

// ---------- 6. Export Presets ----------
check('export: 3 engines + 3 types', Object.keys(ENGINE_PRESETS).length === 3 && Object.keys(EXPORT_TYPES).length === 3);
const arpNames = buildArpRig(markers, 1).joints.filter((j) => j.kind === 'deform').map((j) => j.name);
const unity = measureExport('unity', arpNames);
const unreal = measureExport('unreal', arpNames);
const godot = measureExport('godot', arpNames);
measured.export = { unity, unreal, godot };
check('export: Unity FBX scale 1', unity.format === 'FBX' && unity.scale === 1);
check('export: Unreal FBX scale 100 (cm)', unreal.format === 'FBX' && unreal.scale === 100);
check('export: Godot glTF scale 1', godot.format === 'glTF' && godot.scale === 1);
check('export: Unreal renames bones (forearm→lowerarm)', unreal.renamedCount > 0, `renamed=${unreal.renamedCount}`);
check('export: Unity keeps ARP names', unity.renamedCount === 0);
check('export: twist 4 keeps volume best', twistBoneEffect(4).volumeLossPct < twistBoneEffect(1).volumeLossPct, `4twist=${twistBoneEffect(4).volumeLossPct}% vs 1twist=${twistBoneEffect(1).volumeLossPct}%`);
const script = buildBlenderExportScript('unreal', { actions: ['basic_walk', 'basic_idle'] });
check('export: Blender script generated (Unreal, 2 actions)', script.bytes > 1000 && script.script.includes('bpy.ops.export_scene.fbx') && script.script.includes('basic_walk'), `bytes=${script.bytes}`);
const scriptGodot = buildBlenderExportScript('godot', {});
check('export: Godot script uses glTF exporter', scriptGodot.script.includes('export_scene.gltf'));
check('export: script warns it is not ARP code', script.script.includes('không chứa code của ARP'));

// ---------- 7. Skinning ----------
const rig64 = generateRig('standard64', 1);
const segs = rig64.joints.filter((j) => j.parent).map((j) => ({ a: rig64.joints.find((x) => x.name === j.parent).position, b: j.position }));
const samplePos = [];
for (let i = 0; i < 200; i++) { const a = (i * 0.37) % 1; samplePos.push([(a - 0.5) * 0.5, 0.1 + a * 0.8, (a - 0.5) * 0.3]); }
const skin = measureSkinning(samplePos, segs, [
  { id: 'head', label: 'Đầu', center: [0, 0.88, 0], radius: 0.1 },
  { id: 'body', label: 'Thân', center: [0, 0.6, 0], radius: 0.15 },
  { id: 'armL', label: 'Tay trái', center: [0.2, 0.6, 0], radius: 0.1 },
  { id: 'legL', label: 'Chân trái', center: [0.1, 0.25, 0], radius: 0.1 },
]);
measured.skinning = skin;
check('skinning: 3 modes measured', skin.auto && skin.voxelize && skin.splitParts);
check('skinning: auto weights unweighted < 50%', skin.auto.unweighted < 100, `unweighted=${skin.auto.unweighted}/200`);
check('skinning: split parts covers 4 parts', skin.splitParts.perPart.length === 4 && skin.splitParts.perPart.every((p) => p.verts >= 0));
const vox = voxelizeWeights(samplePos, segs);
check('skinning: voxelize returns mode + changed count', vox.mode === 'voxelize' && typeof vox.changed === 'number');

// ---------- 8. Secondary Controllers ----------
check('secondary: 3 modes (twist/additive/bendy)', Object.keys(SECONDARY_MODES).length === 3);
const sec = applySecondary([0.3, 0.28], { bendDeg: 30, stretch: 1.2, cartoon: 1.5, mode: 'additive' });
check('secondary: additive stretch+cartoon length', approx(sec.totalAfter, 0.58 * 1.2 * 1.5, 0.01), `total=${sec.totalAfter}`);
check('secondary: bendy is Blender-only', SECONDARY_MODES.bendy.exportable === 'Blender only');
check('secondary: twist exportable to FBX', SECONDARY_MODES.twist.exportable.includes('FBX'));
const apose = autoAPose(90);
check('secondary: auto A-pose 90° → 40°', apose.toDeg === 40 && apose.deltaDeg === 50);
measured.secondary = { sec, apose };

// ---------- 9. Custom Rig ----------
const custom = buildCustomRigDefinition({ chains: [{ id: 'tentacle', label: 'Xúc tu', segments: 6, ik: 'spline', side: 'center' }, { id: 'horn', label: 'Sừng', segments: 2, ik: 'none', side: 'l' }] });
check('custom: custom rig 1+6+2 joints', custom.jointCount === 9, `joints=${custom.jointCount}`);
check('custom: definition JSON round-trips', JSON.parse(custom.json).chains.length === 2 && custom.jsonBytes > 50);
const shape = setBoneShape('c_hand_ik_l', 'circle', { mirror: true });
check('custom: bone shape mirrors L→R', shape.mirroredTo === 'c_hand_ik_r');
const childof = childOfSwitch('c_root', 'c_hand_ik_r', { snap: true });
check('custom: ChildOf switch snap error 0', childof.offsetDeg === 0 && childof.snap === true);
const multi = multiCharacterScene([{ id: 'nv2', label: 'nhanvat2', rigJointCount: 82 }, { id: 'soidown', label: 'soidown', rigJointCount: 26 }]);
check('custom: multi-character 2 rigs, 108 joints', multi.characters === 2 && multi.totalJoints === 108);
check('custom: 3 UI themes', Object.keys(ARP_UI_THEMES).length === 3 && uiTheme('dark').accent === '#ffa500');
measured.custom = { jointCount: custom.jointCount, multi };

// ---------- 10. Rigify ----------
check('rigify: 7 metarigs listed', Object.keys(RIGIFY_METARIGS).length === 7);
const rigify = generateRigifyRig('human', 1, { fingers: true, face: false });
measured.rigify = rigify;
check('rigify: human metarig 25 bones', rigify.metaBones === 25, `meta=${rigify.metaBones}`);
check('rigify: human deform = meta + 30 fingers', rigify.deformCount === 55, `deform=${rigify.deformCount}`);
check('rigify: 4 IK chains, 33 controls', rigify.ikChains === 4 && rigify.controlCount === 33, `controls=${rigify.controlCount}`);
check('rigify: skinning NOT included (honest)', rigify.skinningNote.includes('KHÔNG tự skin'));
const rigifyQuad = generateRigifyRig('quadruped', 1);
check('rigify: quadruped metarig 17 bones', rigifyQuad.metaBones === 17, `meta=${rigifyQuad.metaBones}`);
const cmp = compareArpVsRigify(smart, rigify);
check('rigify: compare table has 7 rows', cmp.rows.length === 7 && cmp.verdict.length > 10);

// ---------- 11. Compare / Advisor / Pipeline ----------
check('compare: prices Lite 25 / Full 50', ARP_PRICES.lite.price === 25 && ARP_PRICES.full.price === 50);
check('compare: price checked 2026-11-30', ARP_PRICES.checkedDate === '2026-11-30');
check('compare: Lite vs Full table 20 rows', LITE_VS_FULL.length === 20);
check('compare: Lite locks Smart/Remap/Export (3 panels)', editionSummary('lite').lockedPanels.includes('smart') && editionSummary('lite').lockedPanels.includes('remap') && editionSummary('lite').lockedPanels.includes('export'));
check('compare: Full locks nothing', editionSummary('full').lockedPanels.length === 0);
check('compare: 6 tools in comparison', TOOL_COMPARE.length === 6);
const recGame = recommend('game');
check('advisor: game → ARP Full first', recGame.pick[0].id === 'arpFull');
const recFree = recommend('free');
check('advisor: free → Rigify first', recFree.pick[0].id === 'rigify');
const recCreature = recommend('creature');
check('advisor: creature → ARP Full first', recCreature.pick[0].id === 'arpFull');
check('compare: 2 integration paths, cloud-first recommended', INTEGRATION_PATHS.length === 2 && INTEGRATION_PATHS[0].best === true);
check('pipeline: 4 free steps', FREE_PIPELINE_STEPS.length === 4);
const s2 = simulatePipelineStep('step2');
check('pipeline: step2 simulates 64 joints + Rigify convert', s2.measured.joints === 64 && s2.measured.rigifyConverted === true);
const s4 = simulatePipelineStep('step4');
check('pipeline: step4 foot slide ≤ 0.02m', s4.measured.footSlideMaxM <= 0.02, `slide=${s4.measured.footSlideMaxM}m`);
const pSum = pipelineSummary();
check('pipeline: total cost $0, 2 steps need Blender', pSum.totalCost.includes('$0') && pSum.needsBlenderSteps === 2);
measured.pipeline = pSum;

// ---------- 12. Puppet Studio ----------
check('puppet: Beta, gia $21 giam tu $30, Blender 4.2-5.2', PUPPET_INFO.beta === true && PUPPET_INFO.priceSuperhive === 21 && PUPPET_INFO.priceSuperhiveFull === 30 && PUPPET_INFO.blender === '4.2 - 5.2');
check('puppet: gia kiem tra 2026-11-30, mien phi Discord khi Beta', PUPPET_INFO.checkedDate === '2026-11-30' && PUPPET_INFO.freeOnDiscord === true);
check('puppet: 8 loai chi', Object.keys(PUPPET_LIMB_TYPES).length === 8);
const prig = buildPuppetRig(1);
check('puppet: rig 63 khop (7 than + 2 tay x19 + 2 chan x9)', prig.jointCount === 63, `joints=${prig.jointCount}`);
check('puppet: build < 500ms', prig.buildMs < 500, `buildMs=${prig.buildMs}`);
const pTime = puppetRigTimeCheck(prig.buildMs);
check('puppet: mo phong nhanh hon claim <3 phut rat nhieu lan', pTime.fasterThanClaim === true && pTime.ratio < 0.01, `ratio=${pTime.ratio}`);
const pFingers = changeLimbType(buildPuppetRig(1), 'armL', { fingers: 3 });
check('puppet: doi ngon 5->3 (1 tay), khop cu lech 0,00', pFingers.ok && pFingers.maxDeviationM === 0 && pFingers.afterCount === 57, `dev=${pFingers.maxDeviationM} after=${pFingers.afterCount}`);
const pTail = buildPuppetRig(1, { tailSegments: 3 });
const pTail2 = changeLimbType(pTail, 'tail', { segments: 5 });
check('puppet: doi dot duoi 3->5, khop cu lech 0,00', pTail2.ok && pTail2.maxDeviationM === 0 && pTail2.afterCount === 68, `dev=${pTail2.maxDeviationM} after=${pTail2.afterCount}`);
const silHigh = silhouetteCue('legHuman', 0.5, 1);
const silLow = silhouetteCue('legHuman', 0.05, 1);
check('puppet: silhouette doi theo locator (dui vs ban chan)', silHigh.part === 'đùi' && silLow.part === 'bàn chân' && silHigh.shape !== silLow.shape);
const pSkin = autoSkin(prig, prig.joints.map((j) => j.pos));
check('puppet: Auto Skin 1 click, 0 dinh chua gan', pSkin.unweighted === 0, `unweighted=${pSkin.unweighted}`);
const pAdd = addLimbAfterSkin(prig, pSkin, { id: 'wingL', type: 'wing', side: 'L', feathers: 2 });
check('puppet: them canh sau khi skin, weight cu nguyen ven', pAdd.weightsPreserved === true && pAdd.unweightedAfter === pSkin.unweighted && pAdd.afterCount === prig.jointCount + 5, `after=${pAdd.afterCount}`);
const pWalk = generatePuppetClip('walk');
const pRun = generatePuppetClip('run');
const pDance = generatePuppetClip('dance');
check('puppet: walk/run/dance foot slide 0m', pWalk.footSlideM === 0 && pRun.footSlideM === 0 && pDance.footSlideM === 0, `walk=${pWalk.footSlideM} run=${pRun.footSlideM} dance=${pDance.footSlideM}`);
const pShake = generatePuppetClip('walk', { shake: 0.005 });
check('puppet: Shake 0.005m gay truot chan do duoc (0 < slide <= 0.01m)', pShake.footSlideM > 0 && pShake.footSlideM <= 0.01, `slide=${pShake.footSlideM}`);
const pStop = generatePuppetClip('walk', { stopMotionFps: 12 });
check('puppet: Stop-Motion 12fps van slide 0m', pStop.footSlideM === 0 && pStop.stopMotionFps === 12);
const pPath = motionPath('walk', 'foot_L');
check('puppet: motion path realtime, co diem + do dai', pPath.realtime === true && pPath.points > 10 && pPath.lengthM > 0, `points=${pPath.points} len=${pPath.lengthM}m`);
const pPin = pinMotionPath(pPath, 'walk-foot');
check('puppet: pin duong dan', pPin.pinned === true && pPin.pinId === 'walk-foot');
const pMonBad = monitorDeformation(prig, { bone: 'spine2', scale: 3 });
const pMonOk = monitorDeformation(prig, { bone: 'spine2', scale: 1.2 });
check('puppet: monitor phat hien gian 3x + tu sua ve 1.0', pMonBad.detected === true && pMonBad.autoFixed === true && pMonBad.afterStretch === 1 && pMonOk.detected === false);
const pScaleOk = scaleVisualization(1.0);
const pScaleBad = scaleVisualization(0.5);
check('puppet: scale 1m OK, 0.5m canh bao lech 50%', pScaleOk.warning === false && pScaleBad.warning === true && pScaleBad.deviationPct === 50);
const pConv = rigifyConvert({ metaBones: 25, deformCount: 55, controlCount: 33 });
check('puppet: Rigify Converter giu du 100% khop', pConv.preservedPct === 100 && pConv.preservedJoints === 88);
const pMerge = mergeSkeletons(prig, prig);
check('puppet: Merge 2 skeleton giong nhau: tong 126 khop, 63 ten trung doi ten', pMerge.mergedJoints === 126 && pMerge.renamed === 63);
const pStick = stickTo('head');
check('puppet: Stick to dau, khoang cach 0m', pStick.ok === true && pStick.distanceM === 0);
check('puppet: Stick to sai dich -> loi', stickTo('elbow').ok === false);
check('puppet: bang so sanh 9 tieu chi, 5 muc dich khi nao dung', PUPPET_COMPARE.length === 9 && PUPPET_WHEN.length === 5 && PUPPET_WHEN.find((w) => w.goal === 'beginner').pick === 'Puppet Studio' && PUPPET_WHEN.find((w) => w.goal === 'production').pick.includes('Auto-Rig Pro'));
measured.puppet = { rigJoints: prig.jointCount, rigBuildMs: prig.buildMs, walkSlideM: pWalk.footSlideM, runSlideM: pRun.footSlideM, danceSlideM: pDance.footSlideM, shakeSlideM: pShake.footSlideM, monitorFixed: pMonBad.afterStretch, convertPreserved: pConv.preservedJoints };

// ---------- 13. Add-on Manager: catalog / filter / state ----------
check('addonmgr: 7 add-on, deu co link chinh thuc https + module', ADDON_CATALOG.length === 7 && ADDON_CATALOG.every((a) => a.url.startsWith('https://') && a.module && a.priceLabel));
check('addonmgr: tim "rigify" ra 3 (Rigify + AccuRIG-to-Rigify + RealMotion)', filterAddons(ADDON_CATALOG, { q: 'rigify' }).length === 3 && filterAddons(ADDON_CATALOG, { q: 'mixaify' }).length === 1);
check('addonmgr: loc retarget ra 3 (CC Tools + Mixaify + RealMotion)', filterAddons(ADDON_CATALOG, { category: 'retarget' }).length === 3);
check('addonmgr: loc mien phi ra 4, tra phi ra 2, tich hop san ra 1', filterAddons(ADDON_CATALOG, { price: 'free' }).length === 4 && filterAddons(ADDON_CATALOG, { price: 'paid' }).length === 2 && filterAddons(ADDON_CATALOG, { price: 'builtin' }).length === 1);
const stAll = defaultAddonState();
const cntAll = countLockedPanels(stAll);
check('addonmgr: mac dinh mo het: 0 panel khoa / 7 panel mo', cntAll.lockedPanels === 0 && cntAll.openPanels === 7 && cntAll.totalPanels === 7);
const stNoArp = { ...stAll, arp: { enabled: false, installed: false } };
check('addonmgr: tat ARP khoa 1 panel (pillar ARP)', countLockedPanels(stNoArp).lockedPanels === 1);
const stNoPuppet = { ...stAll, puppet: { enabled: false, installed: false } };
check('addonmgr: tat Puppet khoa 1 panel (pillar Puppet)', countLockedPanels(stNoPuppet).lockedPanels === 1);
const manifest = buildManifest(stNoArp);
const parsed = parseManifest(JSON.stringify(manifest));
check('addonmgr: manifest roundtrip giu trang thai tat ARP', parsed.ok === true && parsed.state.arp.enabled === false && parsed.state.rigify.enabled === true);
check('addonmgr: manifest JSON hong -> loi', parseManifest('{nope').ok === false && parseManifest('{"tool":"khac","addons":[]}').ok === false);

// ---------- 14. Add-on Manager: bl_info + zip ----------
const SAMPLE_PY = `bl_info = {
    "name": "Test Addon",
    "author": "Tester",
    "version": (1, 2, 3),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar",
    "description": "Addon mau de test",
    "category": "Rigging",
}
`;
const bi = parseBlInfo(SAMPLE_PY);
check('addonmgr: parse bl_info du truong', bi.ok === true && bi.info.name === 'Test Addon' && bi.info.version === '1.2.3' && bi.info.blender === '4.2.0' && bi.info.author === 'Tester');
check('addonmgr: thieu bl_info -> loi', parseBlInfo('x = 1').ok === false);
check('addonmgr: bl_info thieu name -> loi', parseBlInfo('bl_info = {"author": "A"}').ok === false);
// CRC32 (cho fixture zip stored).
function crc32(buf) {
  let table = crc32.t;
  if (!table) {
    table = crc32.t = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  }
  let c = 0xFFFFFFFF;
  for (const b of buf) c = table[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(entries) {
  // entries: [{name, data: Buffer, method}] — method 0 stored, 8 deflate.
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name);
    const data = e.method === 8 ? deflateRawSync(e.data) : e.data;
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6);
    local.writeUInt16LE(e.method, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8); cen.writeUInt16LE(e.method, 10); cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36); cen.writeUInt32LE(0, 38); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const cdStart = offset;
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(cdStart, 16); eocd.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...parts, cd, eocd]));
}
const zipStored = makeZip([{ name: 'test_addon/__init__.py', data: Buffer.from(SAMPLE_PY), method: 0 }]);
const zipDeflate = makeZip([{ name: '__init__.py', data: Buffer.from(SAMPLE_PY), method: 8 }]);
const zipNoInit = makeZip([{ name: 'readme.txt', data: Buffer.from('hello'), method: 0 }]);
const rPy = await readAddonFile('my_addon.py', new TextEncoder().encode(SAMPLE_PY), null);
check('addonmgr: doc .py truc tiep -> bl_info OK', rPy.ok === true && rPy.info.name === 'Test Addon');
const rZipS = await readAddonFile('test_addon.zip', zipStored, (b) => inflateRawSync(b));
check('addonmgr: doc .zip stored co __init__.py -> OK', rZipS.ok === true && rZipS.info.version === '1.2.3' && rZipS.entries === 1, `entries=${rZipS.entries}`);
const rZipD = await readAddonFile('test_addon.zip', zipDeflate, (b) => inflateRawSync(b));
check('addonmgr: doc .zip deflate co __init__.py -> OK', rZipD.ok === true && rZipD.info.name === 'Test Addon');
const rZipNo = await readAddonFile('noinit.zip', zipNoInit, (b) => inflateRawSync(b));
check('addonmgr: zip thieu __init__.py -> loi trung thuc', rZipNo.ok === false && rZipNo.reason.includes('__init__.py'));
const rTxt = await readAddonFile('notes.txt', new TextEncoder().encode('hi'), null);
check('addonmgr: file .txt -> loi (chi .zip/.py)', rTxt.ok === false);
const rZipNoInit = await readAddonFile('bad.zip', makeZip([{ name: '__init__.py', data: Buffer.from('x=1'), method: 0 }]), (b) => inflateRawSync(b));
check('addonmgr: __init__.py thieu bl_info -> loi', rZipNoInit.ok === false && rZipNoInit.reason.includes('bl_info'));
measured.addonmgr = { readPyMs: rPy.readMs, readZipMs: rZipS.readMs, readZipDeflateMs: rZipD.readMs };

// ---------- 15. Add-on Manager: script generator + py_compile ----------
const sel3 = [addonById('arp'), addonById('rigify'), addonById('puppet')];
const gen = buildBlenderInstallScript(sel3, { date: '2026-11-30' });
check('addonmgr: script chua du 3 add-on + module + URL chinh thuc', gen.count === 3 && sel3.every((a) => gen.script.includes(a.name) && gen.script.includes(a.module) && gen.script.includes(a.url)));
check('addonmgr: script co 1 cho sua ZIP_DIR + canh bao khong tai ho', gen.script.includes('ZIP_DIR = r"') && gen.script.includes('KHÔNG kèm trong script'));
const pyTmp = join(tmpdir(), 'arp-install-test.py');
writeFileSync(pyTmp, gen.script);
let pyOk = false, pyErr = '';
try { execSync(`python3 -m py_compile ${pyTmp}`, { stdio: 'pipe' }); pyOk = true; } catch (e) { pyErr = String(e.message).slice(0, 200); }
check('addonmgr: script sinh ra py_compile PASS', pyOk === true, pyErr);
measured.addonmgr.scriptBytes = gen.bytes;
measured.addonmgr.scriptLines = gen.lines;

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(' | '));
writeFileSync(join(__dirname, 'test-blender-addons.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2));
process.exit(fail ? 1 : 0);
