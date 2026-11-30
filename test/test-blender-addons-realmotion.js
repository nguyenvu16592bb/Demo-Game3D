// test-blender-addons-realmotion.js — Node tests cho trụ cột 5 RealMotion Pro
// của tools/blender-addons.html (thư viện, viewport, Foot Lock, IK/FK snap
// & bake, Strip Timer, retarget đa rig, Dummy Character, so sánh, giá,
// Trình quản lý Add-ons). Run: node test/test-blender-addons-realmotion.js
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { rmLibraryStats, rmClipsInCategory, rmSearchClips, rmPreviewClip, rmApplyClip, rmFavAdd, rmFavRemove, rmFavList } from '../js/realmotion-library.js';
import { rmJerkOfTrack, rmClipJerk, rmTweakClip, rmBlendClips, rmReverseClip, rmSmoothClip } from '../js/realmotion-viewport.js';
import { rmFootSlide, rmApplyFootLock } from '../js/realmotion-footlock.js';
import { rmIkSolve2Bone, rmFkEndEffector, rmIkFkSnap, rmBakeIkFk } from '../js/realmotion-ikfk.js';
import { rmStripTimer } from '../js/realmotion-striptimer.js';
import { RM_RIG_SOURCES, rmDetectSourceRig, rmRetargetFrom, rmRetargetCascadeur } from '../js/realmotion-retarget.js';
import { RM_DUMMY_TYPES, rmDummyCharacters, rmApplyClipToDummy } from '../js/realmotion-dummy.js';
import { REALMOTION_INFO, REALMOTION_COMPARE, REALMOTION_PIPELINE, rmCompareRows, rmPipelineSteps } from '../js/realmotion-compare.js';
import { ADDON_CATALOG, defaultAddonState, filterAddons, countLockedPanels, addonById } from '../js/addonmgr-catalog.js';
import { buildBlenderInstallScript } from '../js/addonmgr-script.js';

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

// ---------- 1. Thư viện chuyển động ----------
const stats = rmLibraryStats();
check('lib: tong 81 clip procedural', stats.totalClips === 81, `total=${stats.totalClips}`);
check('lib: 4 the loai bao phu het 81 clip', stats.covered === 81 && stats.uncovered === 0, `covered=${stats.covered}`);
check('lib: walk-run 5 / combat 23 / daily 41 / wuxia 12', stats.categories.find((c) => c.id === 'walk-run').count === 5 && stats.categories.find((c) => c.id === 'combat').count === 23 && stats.categories.find((c) => c.id === 'daily').count === 41 && stats.categories.find((c) => c.id === 'wuxia').count === 12);
check('lib: ghi ro khong phai 450+ / 1700+ that', stats.realBuiltin === 450 && stats.realMocap === 1700 && stats.honestNote.includes('81 clip procedural'));
check('lib: tim "walk" thay basic_walk', rmSearchClips('walk').some((c) => c.clipId === 'basic_walk'), `found=${rmSearchClips('walk').length}`);
check('lib: tim theo the loai combat chi ra clip tan cong', rmSearchClips('', 'combat').length === 23 && rmSearchClips('', 'combat').every((c) => c.category === 'combat'));
check('lib: clips trong the loai wuxia = 12', rmClipsInCategory('wuxia').length === 12);
const pv = rmPreviewClip('basic-states-12', 'basic_walk');
check('lib: preview walk OK + procedural', pv.ok === true && pv.procedural === true && pv.duration === 1.2 && pv.tracks === 5, `tracks=${pv.tracks}`);
check('lib: preview clip khong co -> loi', rmPreviewClip('x', 'y').ok === false);
const walk = rmApplyClip('basic-states-12', 'basic_walk', 1);
check('lib: apply walk OK + seam 0 + 29 frame', walk.ok === true && walk.seamError === 0 && walk.frames === 29 && walk.tracks === 5, `frames=${walk.frames} seam=${walk.seamError} applyMs=${walk.applyMs}`);
check('lib: apply clip khong co -> loi', rmApplyClip('x', 'y', 1).ok === false);
measured.library = { total: stats.totalClips, walkFrames: walk.frames, applyMs: walk.applyMs };
const fav0 = rmFavAdd([], 'basic-states-12', 'basic_walk');
check('lib: fav add OK', fav0.ok === true && fav0.favs.length === 1);
check('lib: fav add trung -> loi', rmFavAdd(fav0.favs, 'basic-states-12', 'basic_walk').ok === false);
check('lib: fav add clip khong co -> loi', rmFavAdd([], 'x', 'y').ok === false);
const favList = rmFavList(fav0.favs);
check('lib: fav list giai dung ten/thoi luong', favList.length === 1 && favList[0].name === 'basic_walk' && favList[0].duration === 1.2);
const favR = rmFavRemove(fav0.favs, 'basic-states-12', 'basic_walk');
check('lib: fav remove OK', favR.ok === true && favR.favs.length === 0);

// ---------- 2. Direct 3D Viewport ----------
const run = rmApplyClip('basic-states-12', 'basic_run', 1);
const tw = rmTweakClip(walk.clip, 'legL', 'x', 10);
check('viewport: tweak +10 do doi range legL', tw.ok === true && tw.maxChangeDeg === 10 && approx(tw.rangeAfter[0], tw.rangeBefore[0] + 10, 0.01) && approx(tw.rangeAfter[1], tw.rangeBefore[1] + 10, 0.01), `range ${tw.rangeBefore} -> ${tw.rangeAfter}`);
check('viewport: tweak track khong co -> loi', rmTweakClip(walk.clip, 'head', 'z', 10).ok === false);
check('viewport: tweak track vi tri (m) -> loi', rmTweakClip(walk.clip, 'hips', 'y', 10).ok === false);
const bl = rmBlendClips(walk.clip, run.clip, 0.5);
check('viewport: blend walk+run w=0.5 tron 5 track chung', bl.ok === true && bl.blendedTracks === 5, `blended=${bl.blendedTracks}`);
check('viewport: blend lech goc > 0 ca 2 phia', bl.maxDevFromADeg > 0 && bl.maxDevFromBDeg > 0, `devA=${bl.maxDevFromADeg} devB=${bl.maxDevFromBDeg}`);
const rv = rmReverseClip(walk.clip);
check('viewport: reverse doi dau/cuoi + thay doi > 0', rv.ok === true && rv.maxChangeDeg > 0 && rv.firstValueAfter === walk.clip.tracks[0].values[walk.clip.tracks[0].values.length - 1], `maxChange=${rv.maxChangeDeg}`);
const sm3 = rmSmoothClip(walk.clip, 3);
check('viewport: smooth w3 giam jerk > 0 + giu seam', sm3.ok === true && sm3.reductionPct > 0 && sm3.clip.tracks[0].values[0] === sm3.clip.tracks[0].values[sm3.clip.tracks[0].values.length - 1], `jerk ${sm3.jerkBefore} -> ${sm3.jerkAfter} (${sm3.reductionPct}%)`);
const sm7 = rmSmoothClip(walk.clip, 7);
check('viewport: smooth w7 giam jerk > 5%', sm7.reductionPct > 5, `reduction=${sm7.reductionPct}%`);
check('viewport: jerk cua track sine > 0', rmJerkOfTrack(walk.clip.tracks[0].values) > 0 && rmClipJerk(walk.clip) > 0);
measured.viewport = { blendDevA: bl.maxDevFromADeg, blendDevB: bl.maxDevFromBDeg, reverseMaxChange: rv.maxChangeDeg, smoothW3: sm3.reductionPct, smoothW7: sm7.reductionPct };

// ---------- 3. Foot Lock ----------
const slideWalk = rmFootSlide(walk.clip, 1);
check('footlock: walk co track 2 chan, stance 15-16 frame', slideWalk.legs.legL.hasLegTrack === true && slideWalk.legs.legL.stanceFrames >= 15 && slideWalk.legs.legR.stanceFrames >= 15, `L=${slideWalk.legs.legL.stanceFrames} R=${slideWalk.legs.legR.stanceFrames}`);
check('footlock: walk slide truoc ~375mm ca 2 chan', slideWalk.legs.legL.slideBeforeMm === 375 && slideWalk.legs.legR.slideBeforeMm === 375, `L=${slideWalk.legs.legL.slideBeforeMm} R=${slideWalk.legs.legR.slideBeforeMm}`);
const flL = rmApplyFootLock(walk.clip, 1, 'legL');
check('footlock: walk L slide 375 -> 0 (giam 100%)', flL.ok === true && flL.slideBeforeMm === 375 && flL.slideAfterMm === 0 && flL.reductionPct === 100, `before=${flL.slideBeforeMm} after=${flL.slideAfterMm}`);
check('footlock: walk L goi bu > 0 va < 180 do', flL.maxKneeFlexDeg > 0 && flL.maxKneeFlexDeg < 180, `maxFlex=${flL.maxKneeFlexDeg}`);
check('footlock: walk L frame khong voi toi < 5, thieu < 5mm', flL.unreachableFrames < 5 && flL.maxShortfallMm < 5, `unreach=${flL.unreachableFrames} shortfall=${flL.maxShortfallMm}mm`);
const flR = rmApplyFootLock(walk.clip, 1, 'legR');
check('footlock: walk R slide 375 -> 0', flR.ok === true && flR.slideBeforeMm === 375 && flR.slideAfterMm === 0);
const flRun = rmApplyFootLock(run.clip, 1, 'legL');
check('footlock: run L slide 561 -> 0, goi bu lon hon walk', flRun.ok === true && flRun.slideBeforeMm === 561 && flRun.slideAfterMm === 0 && flRun.maxKneeFlexDeg > flL.maxKneeFlexDeg, `run before=${flRun.slideBeforeMm} flex=${flRun.maxKneeFlexDeg}`);
const wave = rmApplyClip('motifect-daily', 'wave_hello', 1);
check('footlock: clip khong co track chan -> loi trung thuc', rmApplyFootLock(wave.clip, 1, 'legL').ok === false);
measured.footlock = { walkBefore: flL.slideBeforeMm, walkAfter: flL.slideAfterMm, walkKneeFlex: flL.maxKneeFlexDeg, runBefore: flRun.slideBeforeMm, runKneeFlex: flRun.maxKneeFlexDeg };

// ---------- 4. IK/FK Snapping & Baking ----------
const ik1 = rmIkSolve2Bone(0.3, 0.28, 0.2, -0.4);
check('ikfk: IK (0.2,-0.4) reachable, sai so 0mm', ik1.reachable === true && ik1.errorMm === 0, `angles=[${ik1.shoulderDeg},${ik1.elbowDeg}] err=${ik1.errorMm}`);
const fkCheck = rmFkEndEffector(0.3, 0.28, ik1.shoulderDeg, ik1.elbowDeg);
check('ikfk: FK kiem chung lai dung target', approx(fkCheck.x, 0.2, 0.001) && approx(fkCheck.y, -0.4, 0.001), `fk=(${fkCheck.x},${fkCheck.y})`);
const ikStraight = rmIkSolve2Bone(0.3, 0.28, 0, -0.58);
check('ikfk: IK thang xuong: vai 180 do, goi 0 do, err 0', ikStraight.shoulderDeg === 180 && ikStraight.elbowDeg === 0 && ikStraight.errorMm === 0);
const ikFar = rmIkSolve2Bone(0.3, 0.28, 0.5, -0.5);
check('ikfk: IK ngoai tam voi -> reachable false, err > 0', ikFar.reachable === false && ikFar.errorMm > 100, `err=${ikFar.errorMm}mm`);
const snap = rmIkFkSnap({ l1: 0.3, l2: 0.28, fkAngles: [10, 20] }, { x: 0.2, y: -0.4 }, 'ik-to-fk');
check('ikfk: snap IK->FK sai so 0mm', snap.ok === true && snap.errorMm === 0 && snap.snappedAngles.length === 2);
const snapChibi = rmIkFkSnap({ l1: 0.15, l2: 0.14, fkAngles: [10, 20] }, { x: 0.1, y: -0.2 }, 'ik-to-fk');
check('ikfk: snap tren chuoi tay chibi h=1 (tam 0.29m) sai so 0mm', snapChibi.ok === true && snapChibi.reachable === true && snapChibi.errorMm === 0, `angles=[${snapChibi.snappedAngles}]`);
const snapChibiFar = rmIkFkSnap({ l1: 0.15, l2: 0.14, fkAngles: [10, 20] }, { x: 0.2, y: -0.4 }, 'ik-to-fk');
check('ikfk: snap tren chuoi chibi voi target cu (0.2,-0.4) -> ngoai tam, bao trung thuc', snapChibiFar.ok === true && snapChibiFar.reachable === false && snapChibiFar.errorMm > 100, `err=${snapChibiFar.errorMm}mm`);
const snap2 = rmIkFkSnap({ l1: 0.3, l2: 0.28, fkAngles: [30, 40] }, null, 'fk-to-ik');
check('ikfk: snap FK->IK tra dung goc FK cu', snap2.ok === true && snap2.snappedAngles[0] === 30 && snap2.snappedAngles[1] === 40 && snap2.errorMm === 0);
const bake = rmBakeIkFk({ l1: 0.3, l2: 0.28 }, { x: 0.1, y: -0.5 }, { x: 0.3, y: -0.4 }, 24);
check('ikfk: bake 24 keyframe, lech dau mut < 0.5mm, 0 frame ngoai tam', bake.ok === true && bake.keyframes === 24 && bake.maxDevMm < 0.5 && bake.unreachableFrames === 0, `maxDev=${bake.maxDevMm}mm`);
const bakeChibi = rmBakeIkFk({ l1: 0.15, l2: 0.14 }, { x: 0.05, y: -0.25 }, { x: 0.15, y: -0.2 }, 24);
check('ikfk: bake tren chuoi chibi 24 keyframe, lech < 0.5mm', bakeChibi.ok === true && bakeChibi.keyframes === 24 && bakeChibi.maxDevMm < 0.5 && bakeChibi.unreachableFrames === 0, `maxDev=${bakeChibi.maxDevMm}mm`);
measured.ikfk = { snapErrorMm: snap.errorMm, bakeMaxDevMm: bake.maxDevMm, bakeKeyframes: bake.keyframes };

// ---------- 5. Strip Timer ----------
const st2 = rmStripTimer(walk.clip, 0, 24, 2);
check('striptimer: 2x: 1.2s -> 2.2s, he so do dung 2', st2.ok === true && st2.durationBefore === 1.2 && st2.durationAfter === 2.2 && st2.measuredFactor === 2 && st2.factorMatch === true, `dur ${st2.durationBefore} -> ${st2.durationAfter}`);
check('striptimer: 2x anh huong 125 keyframe', st2.affectedKeyframes === 125, `affected=${st2.affectedKeyframes}`);
const stHalf = rmStripTimer(walk.clip, 0, 24, 0.5);
check('striptimer: 0.5x: 1.2s -> 0.7s, he so do dung 0.5', stHalf.ok === true && stHalf.durationAfter === 0.7 && stHalf.measuredFactor === 0.5 && stHalf.factorMatch === true);
check('striptimer: he so <= 0 -> loi', rmStripTimer(walk.clip, 0, 24, 0).ok === false);
check('striptimer: khoang frame rong -> loi', rmStripTimer(walk.clip, 10, 10, 2).ok === false);
measured.striptimer = { duration2x: st2.durationAfter, factor2x: st2.measuredFactor, affected: st2.affectedKeyframes };

// ---------- 6. Retarget đa rig ----------
check('retarget: 7 nguon rig (5 cu + cascadeur + daz)', Object.keys(RM_RIG_SOURCES).length === 7 && RM_RIG_SOURCES.cascadeur && RM_RIG_SOURCES.daz, Object.keys(RM_RIG_SOURCES).join(','));
const detMix = rmDetectSourceRig(['Hips', 'Spine', 'LeftArm', 'LeftUpLeg']);
check('retarget: detect Mixamo 100%', detMix.detected === 'mixamo21' && detMix.confidence === 100);
const detDaz = rmDetectSourceRig(['hip', 'abdomenLower', 'chestUpper', 'shoulder_L']);
check('retarget: detect Daz 100%', detDaz.detected === 'daz' && detDaz.confidence === 100);
const detCas = rmDetectSourceRig(['pelvis', 'spine', 'chest', 'neck', 'head', 'clavicle_l', 'upper_arm_l', 'thigh_l', 'shin_l', 'foot_l']);
check('retarget: detect Cascadeur 100%', detCas.detected === 'cascadeur' && detCas.confidence === 100);
const rtMix = rmRetargetFrom('mixamo21', 'basic-states-12', 'basic_walk', 1);
check('retarget: Mixamo->ARP map 39 khop, lech 0 do', rtMix.mapped === 39 && rtMix.maxAngleErrorDeg === 0, `mapped=${rtMix.mapped} coverage=${rtMix.coverage}% maxErr=${rtMix.maxAngleErrorDeg}`);
const rtDaz = rmRetargetFrom('daz', 'basic-states-12', 'basic_walk', 1);
check('retarget: Daz->ARP map 64 khop, coverage 100%', rtDaz.mapped === 64 && rtDaz.coverage === 100 && rtDaz.maxAngleErrorDeg === 0);
const rtCas = rmRetargetCascadeur('basic-states-12', 'basic_walk', 1);
check('retarget: Cascadeur 3 buoc: detect 100% + map 64 + lech 0 do', rtCas.detected === 'cascadeur' && rtCas.detectConfidence === 100 && rtCas.mapped === 64 && rtCas.coverage === 100 && rtCas.maxAngleErrorDeg === 0, `mapped=${rtCas.mapped} maxErr=${rtCas.maxAngleErrorDeg}`);
check('retarget: clip khong co -> throw', (() => { try { rmRetargetFrom('mixamo21', 'x', 'y', 1); return false; } catch { return true; } })());
measured.retarget = { mixamoMapped: rtMix.mapped, mixamoMaxErr: rtMix.maxAngleErrorDeg, cascadeurMapped: rtCas.mapped, dazMapped: rtDaz.mapped };

// ---------- 7. Dummy Character ----------
check('dummy: 3 loai dummy', RM_DUMMY_TYPES.length === 3);
const dummies = rmDummyCharacters(1);
check('dummy: ARP 82 khop / Rigify 88 / Mixamo 21', dummies.find((d) => d.id === 'arp64').joints === 82 && dummies.find((d) => d.id === 'rigify').joints === 88 && dummies.find((d) => d.id === 'mixamo21').joints === 21, dummies.map((d) => `${d.id}=${d.joints}`).join(', '));
check('dummy: tat ca procedural, khong co mesh', dummies.every((d) => d.procedural === true));
const daRig = rmApplyClipToDummy('rigify', 'basic-states-12', 'basic_walk', 1);
check('dummy: ap walk len Rigify map 20 khop, lech 0 do', daRig.ok === true && daRig.mapped === 20 && daRig.maxAngleErrorDeg === 0, `mapped=${daRig.mapped} coverage=${daRig.coverage}% applyMs=${daRig.applyMs}`);
const daArp = rmApplyClipToDummy('arp64', 'basic-states-12', 'basic_walk', 1);
check('dummy: ap walk len ARP map 39 khop', daArp.ok === true && daArp.mapped === 39);
check('dummy: dummy khong co -> loi', rmApplyClipToDummy('x', 'basic-states-12', 'basic_walk', 1).ok === false);
check('dummy: clip khong co -> loi', rmApplyClipToDummy('rigify', 'x', 'y', 1).ok === false);
measured.dummy = { arp64: 82, rigify: 88, mixamo21: 21, rigifyApplyMapped: daRig.mapped };

// ---------- 8. So sánh + giá + pipeline ----------
check('compare: 10 dong so sanh RealMotion vs Puppet', REALMOTION_COMPARE.length === 10 && rmCompareRows().length === 10);
check('compare: co dong "Puppet lam rig, RealMotion cho rig chuyen dong"', REALMOTION_COMPARE.some((r) => r.puppet.includes('Người sản xuất') && r.realmotion.includes('Người tiêu thụ')));
check('price: gia da kiem chung $22.75 / goc $35 / 20 danh gia', REALMOTION_INFO.priceNow === 22.75 && REALMOTION_INFO.priceBase === 35 && REALMOTION_INFO.verifiedReviews === 20 && REALMOTION_INFO.verifiedRating === 5);
check('price: 800+ luot mua CHUA kiem chung (salesVerified false)', REALMOTION_INFO.salesVerified === false && REALMOTION_INFO.claimedSales === '800+');
check('price: tac gia + phien ban + ngay kiem tra', REALMOTION_INFO.author === 'Alhassan Suabiru' && REALMOTION_INFO.version === 'v2.0.2' && REALMOTION_INFO.checkedDate === '2026-11-30');
check('pipeline: 4 chang, chang 3 la RealMotion', REALMOTION_PIPELINE.length === 4 && rmPipelineSteps().length === 4 && REALMOTION_PIPELINE[2].tool.includes('RealMotion Pro'));
measured.price = { now: REALMOTION_INFO.priceNow, base: REALMOTION_INFO.priceBase, reviews: REALMOTION_INFO.verifiedReviews };

// ---------- 9. Trình quản lý Add-ons: RealMotion trong catalog ----------
check('mgr: catalog bay gio 7 add-on', ADDON_CATALOG.length === 7, `count=${ADDON_CATALOG.length}`);
const rmCat = addonById('realmotion');
check('mgr: RealMotion co trong catalog (tac gia/phien ban/gia/link chinh thuc)', rmCat !== null && rmCat.author === 'Alhassan Suabiru' && rmCat.version === 'v2.0.2' && rmCat.price === 'paid' && rmCat.url === 'https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-');
check('mgr: RealMotion khoa panel realMotion', rmCat.panels.length === 1 && rmCat.panels[0] === 'realmotion');
check('mgr: tim "realmotion" thay 1 add-on', filterAddons(ADDON_CATALOG, { q: 'realmotion' }).length === 1);
check('mgr: loc the loai animation gom RealMotion', filterAddons(ADDON_CATALOG, { category: 'animation' }).some((a) => a.id === 'realmotion'));
check('mgr: loc gia tra phi gom RealMotion', filterAddons(ADDON_CATALOG, { price: 'paid' }).some((a) => a.id === 'realmotion'));
const stAll = defaultAddonState();
const cntAll = countLockedPanels(stAll);
check('mgr: tat ca bat -> 7 panel mo, 0 khoa', cntAll.openPanels === 7 && cntAll.lockedPanels === 0 && cntAll.totalPanels === 7, `open=${cntAll.openPanels} locked=${cntAll.lockedPanels}`);
const stOff = defaultAddonState();
stOff.realmotion.enabled = false;
const cntOff = countLockedPanels(stOff);
check('mgr: tat RealMotion -> 1 panel khoa, 6 mo', cntOff.lockedPanels === 1 && cntOff.openPanels === 6, `open=${cntOff.openPanels} locked=${cntOff.lockedPanels}`);
const selAll = ADDON_CATALOG.filter((a) => stAll[a.id]?.enabled !== false);
const gen7 = buildBlenderInstallScript(selAll, { date: '2026-11-30' });
check('mgr: script .py gom du 7 add-on + module + URL RealMotion', gen7.count === 7 && gen7.script.includes('realmotion_pro') && gen7.script.includes(rmCat.url) && gen7.script.includes('RealMotion Pro'));
const pyTmp = join(tmpdir(), 'realmotion-install-test.py');
writeFileSync(pyTmp, gen7.script);
let pyOk = false, pyErr = '';
try { execSync(`python3 -m py_compile ${pyTmp}`, { stdio: 'pipe' }); pyOk = true; } catch (e) { pyErr = String(e.message).slice(0, 200); }
check('mgr: script 7 add-on py_compile PASS', pyOk === true, pyErr);
measured.manager = { catalogCount: ADDON_CATALOG.length, scriptBytes: gen7.bytes, scriptLines: gen7.lines, pyCompile: pyOk };

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(' | '));
writeFileSync(join(__dirname, 'test-blender-addons-realmotion.json'), JSON.stringify({ pass, fail, failed, measured }, null, 2));
process.exit(fail ? 1 : 0);
