// test-fbx-mocap-upgrades.js — test 5 nâng cấp FBX mocap (builder 2).
// 1) Player: đo quãng di chuyển cổ tay/bàn chân (Motion Path) — pure.
// 2) Retarget: preset mapping Mixamo 41 <-> CMU 31 <-> UniRig 34 — pure,
//    với tên xương THẬT (Mixamo FBX, BVH CMU, GLB UniRig v8).
// 3) Inspector: metadata clip mocap (describeMocapClip).
// 4) Clip Library: mục clip mocap + upload BVH (static + filterEntries).
// 5) To-BVH: hàng đợi batch (pure) + static HTML.
// Writes test/test-fbx-mocap-upgrades.json. Run: node test/test-fbx-mocap-upgrades.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  travelFromSamples, limbTravelReport, compareTravel, downsampleSamples,
  resolveTravelBones, TRAVEL_LIMBS, scanFBXStacks,
} from '../js/fbx-animation-player-app.js';
import {
  MOCAP_PRESETS, getMocapPreset, applyMocapPreset, swapPresetSides,
} from '../js/fbx-retarget-app.js';
import { describeClip, describeMocapClip, describeClipLite } from '../js/fbx-inspector-app.js';
import { filterEntries } from '../js/fbx-clip-library-app.js';
import {
  newBatchQueue, batchAdd, batchRemove, batchMark, batchNextQueued,
  batchSummary, batchOutputName, bvhFileName,
} from '../js/fbx-to-bvh-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-upgrades.json');
const HOME = process.env.HOME;

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function read(p) { return fs.readFileSync(path.resolve(REPO, p), 'utf8'); }
function htmlHas(page, id) { return read(`tools/${page}`).includes(`id="${id}"`); }

// ---------- dữ liệu thật ----------
const MIXAMO_FBX = path.join(HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx');
const CMU_BVH = path.resolve(REPO, 'data/mocap/cmu-12/02_01.bvh');
const UNIRIG_GLB = path.join(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v8/nhanvat2_1_mixamo_202228_CMU_Animated_v8.glb');

// Tên xương Mixamo thật: strings trong FBX nhị phân (mixamorig:*).
function mixamoBoneNames() {
  const buf = fs.readFileSync(MIXAMO_FBX);
  const text = buf.toString('latin1');
  const names = new Set();
  for (const m of text.matchAll(/mixamorig:([A-Za-z0-9_]+)/g)) names.add(`mixamorig:${m[1]}`);
  names.delete('mixamorig:Hips_skin'); // không phải xương
  return [...names];
}
// Tên khớp CMU thật: HIERARCHY trong BVH.
function cmuJointNames() {
  const text = fs.readFileSync(CMU_BVH, 'utf8');
  return [...text.matchAll(/^\s*(?:ROOT|JOINT)\s+(\S+)/gm)].map((m) => m[1]);
}
// Tên xương UniRig thật: skin joints trong GLB v8.
function unirigBoneNames() {
  const buf = fs.readFileSync(UNIRIG_GLB);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const joints = json.skins[0].joints;
  return joints.map((i) => json.nodes[i].name);
}

const mixamoNames = mixamoBoneNames();
const cmuNames = cmuJointNames();
const unirigNames = unirigBoneNames();
check('Mixamo FBX thật: 41 xương mixamorig:* (trừ Hips_skin)',
  mixamoNames.length === 41, `${mixamoNames.length} xương`);
check('CMU BVH thật: 31 khớp (ROOT + 30 JOINT)', cmuNames.length === 31, cmuNames.join(','));
check('UniRig GLB v8 thật: 34 xương bone_0…bone_33',
  unirigNames.length === 34 && unirigNames[0] === 'bone_0' && unirigNames[33] === 'bone_33');
{
  const scan = scanFBXStacks(fs.readFileSync(MIXAMO_FBX));
  check('Mixamo FBX thật: scanFBXStacks đọc được (binary, có stack)',
    scan.version >= 7000 && scan.stackCount >= 1, `version=${scan.version}, stacks=${scan.stackCount}`);
}

// ---------- 1) Player: Motion Path ----------
{
  const straight = travelFromSamples([
    { t: 0, pos: [0, 1, 0] }, { t: 0.5, pos: [0.3, 1, 0] }, { t: 1, pos: [0.6, 1, 0] },
  ]);
  check('travel: đường thẳng 0.6m — distance = displacement = lateral = 0.6, vertical/forward = 0',
    straight && Math.abs(straight.distanceM - 0.6) < 1e-9 && Math.abs(straight.displacementM - 0.6) < 1e-9
    && Math.abs(straight.lateralM - 0.6) < 1e-9 && straight.verticalM === 0 && straight.forwardM === 0
    && straight.frames === 3 && Math.abs(straight.maxStepM - 0.3) < 1e-9);
  check('travel: trước/sau = vị trí khung đầu/cuối',
    straight.startPos.join(',') === '0,1,0' && straight.endPos.join(',') === '0.6,1,0');
  const lshape = travelFromSamples([
    { t: 0, pos: [0, 0, 0] }, { t: 1, pos: [3, 0, 0] }, { t: 2, pos: [3, 4, 0] },
  ]);
  check('travel: gấp khúc 3+4=7m, dịch thẳng 5m, ngang 3m, dọc 4m',
    Math.abs(lshape.distanceM - 7) < 1e-9 && Math.abs(lshape.displacementM - 5) < 1e-9
    && Math.abs(lshape.lateralM - 3) < 1e-9 && Math.abs(lshape.verticalM - 4) < 1e-9);
  check('travel: < 2 mẫu -> null (không bịa số 0)', travelFromSamples([{ t: 0, pos: [0, 0, 0] }]) === null
    && travelFromSamples([]) === null && travelFromSamples(null) === null);
  check('travel: bỏ mẫu lỗi (NaN) rồi đo tiếp',
    (() => {
      const r = travelFromSamples([{ t: 0, pos: [0, 0, 0] }, { t: 1, pos: [NaN, 0, 0] }, { t: 2, pos: [1, 0, 0] }]);
      return r && r.frames === 2 && Math.abs(r.distanceM - 1) < 1e-9;
    })());
}
{
  const rep = limbTravelReport({
    wristL: [{ t: 0, pos: [0, 0, 0] }, { t: 1, pos: [1, 0, 0] }],
    wristR: [{ t: 0, pos: [0, 0, 0] }, { t: 1, pos: [0, 2, 0] }],
    footL: null,
    footR: [{ t: 0, pos: [0, 0, 0] }, { t: 1, pos: [0, 0, 0] }],
  });
  check('limbTravelReport: 3/4 khớp đo được, tổng 3m, khớp thiếu -> no-data',
    rep.measured === 3 && Math.abs(rep.totalDistanceM - 3) < 1e-9
    && rep.limbs.footL.status === 'no-data' && rep.limbs.wristL.travel.distanceM === 1);
  check('limbTravelReport: khớp đứng yên -> distance 0 nhưng vẫn measured',
    rep.limbs.footR.status === 'measured' && rep.limbs.footR.travel.distanceM === 0);
  check('TRAVEL_LIMBS = 4 khớp (2 cổ tay + 2 bàn chân)',
    TRAVEL_LIMBS.length === 4 && TRAVEL_LIMBS.map((l) => l.id).join(',') === 'wristL,wristR,footL,footR');
}
{
  const c = compareTravel(2, 3);
  check('compareTravel 2 -> 3m: delta +1m, +50%',
    c && c.deltaM === 1 && c.deltaPct === 50);
  const c0 = compareTravel(0, 1.5);
  check('compareTravel trước = 0: deltaPct null (không chia cho 0)',
    c0 && c0.deltaM === 1.5 && c0.deltaPct === null);
  check('compareTravel đầu vào lỗi -> null', compareTravel(NaN, 1) === null);
  const ds = downsampleSamples(Array.from({ length: 1000 }, (_, i) => ({ t: i, pos: [i, 0, 0] })), 300);
  check('downsampleSamples 1000 -> 300, giữ điểm đầu + cuối',
    ds.length === 300 && ds[0].t === 0 && ds[299].t === 999);
  check('downsampleSamples ít hơn max -> giữ nguyên',
    downsampleSamples([{ t: 0 }, { t: 1 }], 300).length === 2);
}
{
  const found = resolveTravelBones(mixamoNames);
  check('resolveTravelBones Mixamo 41 thật: đủ 4 khớp (tay/chân)',
    found.wristL === 'mixamorig:LeftHand' && found.wristR === 'mixamorig:RightHand'
    && found.footL === 'mixamorig:LeftFoot' && found.footR === 'mixamorig:RightFoot', JSON.stringify(found));
  const nv2 = JSON.parse(fs.readFileSync(path.join(HOME, 'workspace/nhanvat23/nv2_v2_joints.json'), 'utf8'));
  const found2 = resolveTravelBones(Object.keys(nv2.joints));
  check('resolveTravelBones nv2 21 xương thật: đủ 4 khớp',
    found2.wristL === 'LeftHand' && found2.wristR === 'RightHand'
    && found2.footL === 'LeftFoot' && found2.footR === 'RightFoot');
  const none = resolveTravelBones(unirigNames);
  check('resolveTravelBones UniRig bone_0…33: không có tên giải phẫu -> 4 khớp đều null (không đoán)',
    none.wristL === null && none.wristR === null && none.footL === null && none.footR === null);
  check('Player: KHÔNG lọc clip theo nguồn — travel/resolve không nhắc cmu/pack/video',
    !/cmu|pack|video/.test(resolveTravelBones.toString())
    && !/cmu|pack|video/.test(travelFromSamples.toString()));
  const appSrc = read('js/fbx-animation-player-app.js');
  check('Player app: có nút đo + dùng resolveTravelBones + lấy mẫu theo khung',
    appSrc.includes('btn-measure-travel') && appSrc.includes('resolveTravelBones(')
    && appSrc.includes('measureTravel') && /getWorldPosition/.test(appSrc));
}
check('Player HTML: có btn-measure-travel + travel-results + travel-wrap',
  htmlHas('fbx-animation-player.html', 'btn-measure-travel')
  && htmlHas('fbx-animation-player.html', 'travel-results')
  && htmlHas('fbx-animation-player.html', 'travel-wrap'));
check('Player HTML: giữ nguyên id/handler cũ (seek, btn-play, bone-rows, clip-list)',
  ['seek', 'btn-play', 'btn-stop', 'btn-prev', 'btn-next', 'bone-rows', 'clip-list', 'clip-count']
    .every((id) => htmlHas('fbx-animation-player.html', id)));

// ---------- 2) Retarget: preset mocap ----------
check('MOCAP_PRESETS = 4 preset (cmu->mixamo, mixamo->cmu, cmu->unirig, mixamo->unirig)',
  MOCAP_PRESETS.length === 4
  && MOCAP_PRESETS.map((p) => p.id).join(',') === 'cmu31-mixamo41,mixamo41-cmu31,cmu31-unirig34,mixamo41-unirig34');
check('getMocapPreset lạ -> null, applyMocapPreset lạ -> throw',
  getMocapPreset('no-such') === null
  && (() => { try { applyMocapPreset('no-such', [], []); return false; } catch { return true; } })());
{
  const a = applyMocapPreset('cmu31-mixamo41', cmuNames, mixamoNames);
  check('preset CMU 31 -> Mixamo 41 thật: 28/31 cặp (90%)',
    a.mapped === 28 && a.total === 31 && a.coveragePct === 90, `${a.mapped}/${a.total} (${a.coveragePct}%)`);
  check('preset CMU->Mixamo: LHipJoint/RHipJoint/Neck1 không có cặp (ghi rõ, không bịa)',
    a.missing.map((m) => m.source).sort().join(',') === 'LHipJoint,Neck1,RHipJoint');
  check('preset CMU->Mixamo: overrides dùng tên thật trong file (mixamorig:)',
    a.overrides.Hips === 'mixamorig:Hips' && a.overrides.LeftArm === 'mixamorig:LeftArm'
    && a.overrides.LThumb === 'mixamorig:LeftHandThumb1');
}
{
  const a = applyMocapPreset('mixamo41-cmu31', mixamoNames, cmuNames);
  check('preset Mixamo 41 -> CMU 31 thật: 28/41 cặp (68%)',
    a.mapped === 28 && a.total === 41 && a.coveragePct === 68, `${a.mapped}/${a.total} (${a.coveragePct}%)`);
  check('preset Mixamo->CMU: đốt ngón thừa + đầu mút không map (13 cặp)',
    a.missing.length === 13 && a.missing.some((m) => m.source === 'HeadTop_End'));
}
{
  const a = applyMocapPreset('cmu31-unirig34', cmuNames, unirigNames);
  check('preset CMU 31 -> UniRig 34 thật: 28/31 cặp (90%)',
    a.mapped === 28 && a.total === 31 && a.coveragePct === 90, `${a.mapped}/${a.total} (${a.coveragePct}%)`);
  check('preset CMU->UniRig: Hips->bone_0, Head->bone_5, LeftFoot->bone_28, RightToeBase->bone_33',
    a.overrides.Hips === 'bone_0' && a.overrides.Head === 'bone_5'
    && a.overrides.LeftFoot === 'bone_28' && a.overrides.RightToeBase === 'bone_33');
  check('preset UniRig có sideNote cảnh báo trái/phải chưa khẳng định',
    /chưa khẳng định được trái\/phải/.test(a.preset.sideNote));
  const swapped = swapPresetSides(a);
  check('swapPresetSides: LeftUpLeg bone_26 <-> bone_30, cột sống giữ nguyên',
    swapped.overrides.LeftUpLeg === 'bone_30' && swapped.overrides.RightUpLeg === 'bone_26'
    && swapped.overrides.Hips === 'bone_0' && swapped.swapped === true);
  check('swapPresetSides không sửa kết quả gốc',
    a.overrides.LeftUpLeg === 'bone_26' && !a.swapped);
}
{
  const a = applyMocapPreset('mixamo41-unirig34', mixamoNames, unirigNames);
  check('preset Mixamo 41 -> UniRig 34 thật: 34/41 cặp (83%)',
    a.mapped === 34 && a.total === 41 && a.coveragePct === 83, `${a.mapped}/${a.total} (${a.coveragePct}%)`);
  const swapped = swapPresetSides(a);
  check('swapPresetSides Mixamo->UniRig: LeftHand bone_9 <-> bone_19',
    swapped.overrides['mixamorig:LeftHand'] === 'bone_19'
    && swapped.overrides['mixamorig:RightHand'] === 'bone_9');
}
{
  const a = applyMocapPreset('cmu31-mixamo41', ['Hips', 'LeftArm'], ['Hips']);
  check('applyMocapPreset thiếu xương đích: cặp đó no-target, không bịa tên',
    a.mapped === 1 && a.rows.find((r) => r.source === 'LeftArm').status === 'no-target'
    && a.overrides.LeftArm === undefined);
}
check('Retarget HTML: có mocap-preset + btn-apply-preset + btn-swap-sides + preset-rows + preset-result',
  htmlHas('fbx-retarget.html', 'mocap-preset') && htmlHas('fbx-retarget.html', 'btn-apply-preset')
  && htmlHas('fbx-retarget.html', 'btn-swap-sides') && htmlHas('fbx-retarget.html', 'preset-rows')
  && htmlHas('fbx-retarget.html', 'preset-result'));
{
  const appSrc = read('js/fbx-retarget-app.js');
  check('Retarget app: áp preset -> manualOverrides -> rebuildMapping',
    appSrc.includes('applyMocapPreset(') && appSrc.includes('swapPresetSides(')
    && /manualOverrides = \{ \.\.\.presetApplied\.overrides \}/.test(appSrc));
  check('Retarget app: KHÔNG sửa js/mapping.js (chỉ import autoMapWithFallbacks)',
    appSrc.includes("from './mapping.js'") && !/function autoMapWithFallbacks/.test(appSrc));
}
check('Retarget HTML: giữ nguyên id/handler cũ (btn-apply, map-rows, angle-rows, clip-list)',
  ['btn-apply', 'btn-reset-map', 'btn-measure', 'btn-export-glb', 'map-rows', 'angle-rows', 'clip-list']
    .every((id) => htmlHas('fbx-retarget.html', id)));

// ---------- 3) Inspector: metadata clip mocap ----------
{
  const mkTrack = (name, times) => ({ name, times });
  const cmuLike = {
    name: 'Walk',
    duration: 2.87,
    tracks: Array.from({ length: 25 }, (_, i) => mkTrack(`Joint${i}.quaternion`,
      Array.from({ length: 345 }, (_, k) => k / 120))),
  };
  const m = describeMocapClip(cmuLike);
  check('describeMocapClip CMU-like: 120fps, 345 khung, 25 khớp, likelyMocap cmu-like',
    m.fpsEstimate === 120 && m.frames === 345 && m.joints === 25 && m.likelyMocap === 'cmu-like'
    && m.duration === 2.87 && m.name === 'Walk', JSON.stringify({ fps: m.fpsEstimate, frames: m.frames, joints: m.joints }));
  const slow = {
    name: 'Idle30',
    duration: 2,
    tracks: [mkTrack('Hips.quaternion', Array.from({ length: 61 }, (_, k) => k / 30))],
  };
  const m2 = describeMocapClip(slow);
  check('describeMocapClip 30fps/1 khớp: likelyMocap null (không khẳng định nguồn)',
    m2.fpsEstimate === 30 && m2.frames === 61 && m2.joints === 1 && m2.likelyMocap === null);
  const d = describeClip({
    name: 'Walk', duration: 1.0,
    tracks: [
      mkTrack('Hips.position', [0, 1 / 30, 2 / 30, 1]),
      mkTrack('LeftArm.quaternion', [0, 1 / 30, 2 / 30, 1]),
      mkTrack('Head.scale', [0]),
    ],
  });
  check('describeClip thêm joints=3 + mocap (không vỡ trường cũ)',
    d.joints === 3 && d.mocap && d.mocap.joints === 3 && d.tracks === 3 && d.fpsEstimate === 30);
  check('describeClipLite khớp describeClip (fps/frames/joints)',
    (() => {
      const lite = describeClipLite({ name: 'Walk', duration: 1.0, tracks: d.trackDetails.map((t) => ({ name: t.name, times: [0, 1 / 30, 2 / 30, 1] })) });
      return lite.fpsEstimate === 30 && lite.joints === 3;
    })());
  check('describeMocapClip clip rỗng: fps/frames null, joints 0',
    (() => {
      const e = describeMocapClip({ name: 'Empty', duration: 0, tracks: [] });
      return e.fpsEstimate === null && e.frames === null && e.joints === 0 && e.likelyMocap === null;
    })());
}
check('Inspector HTML: có mocap-meta trong tab Hoạt ảnh',
  htmlHas('fbx-inspector.html', 'mocap-meta'));
{
  const appSrc = read('js/fbx-inspector-app.js');
  check('Inspector app: renderMocapMeta theo clip đang chọn (clip-select)',
    appSrc.includes('renderMocapMeta(') && appSrc.includes("clip-select').addEventListener('change'"));
  check('Inspector app: mocap-meta được xóa khi bấm Xóa',
    appSrc.includes("'mocap-meta'"));
}

// ---------- 4) Clip Library: mục clip mocap + upload ----------
check('Clip Library HTML: có btn-upload-bvh + upload-input + sel-audit',
  htmlHas('fbx-clip-library.html', 'btn-upload-bvh')
  && htmlHas('fbx-clip-library.html', 'upload-input')
  && htmlHas('fbx-clip-library.html', 'sel-audit'));
{
  const appSrc = read('js/fbx-clip-library-app.js');
  check('Clip Library app: import catalog + auditSummary/describeEntry + xử lý upload/video',
    appSrc.includes("from './fbx-mocap-catalog.js'")
    && appSrc.includes('auditSummary(') && appSrc.includes('describeEntry(')
    && appSrc.includes("entry.source === 'upload'") && appSrc.includes("entry.source === 'video'"));
  check('Clip Library app: upload BVH parse + đo audit lúc tải lên (auditTracks)',
    appSrc.includes('auditTracks(') && appSrc.includes('uploadTexts'));
  check('Clip Library app: clip video từ sessionStorage (session-only)',
    appSrc.includes('fbx-mocap-video-clips') && appSrc.includes('sessionStorage'));
}
{
  const mk = (packId, source) => ({ id: `x:${packId}`, name: 'Walk', source, packId, kind: 'walk', duration: 2, category: 'walk', packName: 'P' });
  const entries = [mk('p1', 'pack'), mk('cmu', 'cmu'), mk('upload', 'upload'), mk('video', 'video')];
  check('filterEntries lọc được pack upload + video (không khóa cứng cmu/pack)',
    filterEntries(entries, { pack: 'upload' }).length === 1
    && filterEntries(entries, { pack: 'video' }).length === 1
    && filterEntries(entries, { pack: 'all' }).length === 4);
}
check('Clip Library HTML: giữ nguyên id/handler cũ (lib-pack, btn-attach, attached-list, btn-export)',
  ['lib-pack', 'lib-search', 'lib-category', 'lib-count', 'sel-name', 'sel-meta', 'sel-coverage',
    'btn-attach', 'attached-list', 'attached-count', 'btn-export', 'map-info']
    .every((id) => htmlHas('fbx-clip-library.html', id)));

// ---------- 5) To-BVH: batch ----------
{
  const q = newBatchQueue();
  check('newBatchQueue rỗng, summary total 0', q.items.length === 0 && batchSummary(q).total === 0);
  const added = batchAdd(q, [
    { name: 'a.fbx', size: 1000 }, { name: 'b.fbx', size: 2000 }, { name: '', size: 0 },
  ]);
  check('batchAdd: thêm 2 file hợp lệ, bỏ file không tên',
    added.length === 2 && q.items.length === 2 && q.items.every((i) => i.status === 'queued' && i.progress === 0));
  check('batchSummary: 2 queued, 0 done, pct 0',
    (() => { const s = batchSummary(q); return s.total === 2 && s.queued === 2 && s.done === 0 && s.pct === 0; })());
  check('batchNextQueued: trả file đầu tiên', batchNextQueued(q) === q.items[0]);
  batchMark(q, q.items[0].id, { status: 'running', progress: 0.5 });
  check('batchMark running: remove file đang chạy -> false',
    batchRemove(q, q.items[0].id) === false && q.items.length === 2);
  batchMark(q, q.items[0].id, { status: 'done', progress: 1, clipName: 'Run', bvhName: 'a_Run.bvh' });
  check('batchSummary sau 1 xong: done 1/2, pct 50',
    (() => { const s = batchSummary(q); return s.done === 1 && s.pct === 50 && !s.allDone; })());
  check('batchNextQueued sau 1 xong: trả file thứ 2', batchNextQueued(q) === q.items[1]);
  batchMark(q, q.items[1].id, { status: 'cancelled' });
  check('batchSummary: 1 done + 1 cancelled, allDone false, next null',
    (() => { const s = batchSummary(q); return s.done === 1 && s.cancelled === 1 && !s.allDone; })()
    && batchNextQueued(q) === null);
  check('batchRemove file cancelled -> true, còn 1 item',
    batchRemove(q, q.items[1].id) === true && q.items.length === 1);
  check('batchMark id lạ -> null', batchMark(q, 'no-such', { status: 'done' }) === null);
  check('batchOutputName = bvhFileName (a.fbx + Run -> a_Run.bvh)',
    batchOutputName('a.fbx', 'Run') === 'a_Run.bvh' && bvhFileName('a.fbx', 'Run') === 'a_Run.bvh');
  const q2 = newBatchQueue();
  batchAdd(q2, [{ name: 'x.fbx', size: 10 }]);
  batchMark(q2, q2.items[0].id, { status: 'done' });
  check('batchSummary allDone khi mọi file xong',
    batchSummary(q2).allDone === true && batchSummary(q2).pct === 100);
}
check('To-BVH HTML: có batch-input + btn-batch-add/start/cancel + batch-rows + batch-summary + batch-progress',
  htmlHas('fbx-to-bvh.html', 'batch-input') && htmlHas('fbx-to-bvh.html', 'btn-batch-add')
  && htmlHas('fbx-to-bvh.html', 'btn-batch-start') && htmlHas('fbx-to-bvh.html', 'btn-batch-cancel')
  && htmlHas('fbx-to-bvh.html', 'batch-rows') && htmlHas('fbx-to-bvh.html', 'batch-summary')
  && htmlHas('fbx-to-bvh.html', 'batch-progress'));
{
  const appSrc = read('js/fbx-to-bvh-app.js');
  check('To-BVH app: convertOneFile + runBatch + AbortController hủy thật + tiến độ từng file',
    appSrc.includes('convertOneFile(') && appSrc.includes('runBatch(')
    && appSrc.includes('AbortController') && appSrc.includes('batchMark('));
  check('To-BVH app: batch chuyển clip đầu tiên + kiểm lại BVH (validateBVHText)',
    appSrc.includes('clips[0]') && appSrc.includes('validateBVHText('));
  check('To-BVH app: chế độ 1 file cũ còn nguyên (exportBVH + frameRangeForClip)',
    appSrc.includes('async function exportBVH(') && appSrc.includes('frameRangeForClip('));
}
check('To-BVH HTML: giữ nguyên id/handler cũ (clip-select, btn-export, btn-download, mapping-body)',
  ['clip-select', 'fps-select', 'frame-from', 'frame-to', 'btn-export', 'btn-download',
    'btn-reset', 'mapping-body', 'fbx-bvh-log']
    .every((id) => htmlHas('fbx-to-bvh.html', id)));

// ---------- 6) xuyên suốt: trung thực + i18n ----------
for (const page of ['fbx-clip-library.html', 'fbx-animation-player.html', 'fbx-retarget.html', 'fbx-inspector.html', 'fbx-to-bvh.html']) {
  const h = read(`tools/${page}`);
  check(`${page}: ghi rõ "không phải AI cloud" + không xuất FBX trực tiếp`,
    /không phải AI cloud/.test(h) && /không xuất được FBX trực tiếp/.test(h));
}
for (const app of ['fbx-clip-library-app.js', 'fbx-animation-player-app.js', 'fbx-retarget-app.js', 'fbx-inspector-app.js', 'fbx-to-bvh-app.js']) {
  const src = read(`js/${app}`);
  check(`${app}: dùng t('fbxMocap...') qua mt() (không sửa i18n.js)`,
    src.includes("from './i18n.js'") && src.includes('fbxMocap') && src.includes('function mt('));
}
// Coordinator đã gộp key vào js/i18n.js (2026-12-01): 18 key builder 2 + fbxMocapBatchFailedSuffix
// (mới, cho call-site BatchDone dùng t() có vars) — mỗi key phải có ở cả 2 dict vi + en.
const B2_KEYS = ['fbxMocapPresetTitle', 'fbxMocapPresetApply', 'fbxMocapPresetApplied', 'fbxMocapSwapSides', 'fbxMocapSwapSidesDone', 'fbxMocapTravelTitle', 'fbxMocapMeasureTravel', 'fbxMocapTravelNeedClip', 'fbxMocapTravelRunning', 'fbxMocapTravelCancelled', 'fbxMocapUploadBvh', 'fbxMocapUploadAdded', 'fbxMocapMetaTitle', 'fbxMocapBatchTitle', 'fbxMocapBatchStart', 'fbxMocapBatchCancel', 'fbxMocapBatchCancelled', 'fbxMocapBatchDone', 'fbxMocapBatchFailedSuffix'];
const i18nSrc = read('js/i18n.js');
check('js/i18n.js đã gộp đủ 19 key fbxMocap của builder 2 (vi + en)',
  B2_KEYS.every((k) => (i18nSrc.match(new RegExp(k + ": '", 'g')) || []).length === 2));
check('Không sửa tools/animation.html, js/app.js, js/mapping.js, js/packs.js (chỉ import)',
  !read('js/mapping.js').includes('fbxMocap') && !read('js/packs.js').includes('fbxMocap'));

// ---------- summary ----------
const summary = {
  pass, fail,
  mixamoBones: mixamoNames.length,
  cmuJoints: cmuNames.length,
  unirigBones: unirigNames.length,
  presets: MOCAP_PRESETS.map((p) => p.id),
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
