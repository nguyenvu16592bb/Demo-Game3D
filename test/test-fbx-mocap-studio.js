// test-fbx-mocap-studio.js — test js/fbx-mocap-studio-app.js +
// tools/fbx-mocap-studio.html.
// 1) Pure helpers (định dạng, i18n fallback, chuẩn hóa track, map tên xương).
// 2) FK + đo (góc khớp, tay vung, trượt chân) trên clip tổng hợp.
// 3) Audit (spike / jitter / frozen / limit) trên clip tổng hợp.
// 4) REAL CMU BVH (12 file, READ-ONLY): bvhToStudioClip + audit + xuất BVH
//    rồi parse lại; tỉ lệ đơn vị BVH suy từ OFFSET chân.
// 5) Static checks on the page: import map, đủ id, honesty, FBXLoader.parse
//    đồng bộ (không parseAsync), nút tải 2 script Blender 5.1, không secret.
// Writes test/test-fbx-mocap-studio.json. Run: node test/test-fbx-mocap-studio.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DISPLAY_FPS, CMU_INDEX_PATH, formatBytes, formatTime, timeToFrame,
  frameToTime, frameCount, slugifyName, exportFileName, FBX_MOCAP_I18N, tt,
  applyFbxMocapI18n, normalizeAxisTracks, mocapRecordToClip, bvhToStudioClip,
  bvhPositionScale, clipStats, trackOf, trackOfKey, eulerAtKey, fkFrame,
  jointFlexSeries, handSwingMeasure, footSlideMeasure, auditClip,
  confidenceFromAudit, exportBVHText, buildManifest, buildCmuCatalogEntries,
  filterCatalogEntries, catalogStats, normalizeCatalogEntry,
  MOCAP_CATALOG_MIN_INTERFACE, boneNameToKey, boneNameToCmu,
  detectDeformation, DEFORM_DEG, axisTracksToThreeClip,
} from '../js/fbx-mocap-studio-app.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { eulerToQuatXYZ } from '../js/clip-tracks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-studio.json');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');
const APP = path.resolve(REPO, 'js/fbx-mocap-studio-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-mocap-studio.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');
const cmuIndex = JSON.parse(fs.readFileSync(path.join(CMU_DIR, 'index.json'), 'utf8'));

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- synth clip: đi bộ tại chỗ, 60 frame @30fps ----------
function makeWalkClip(name = 'walk') {
  const fps = 30, frames = 60;
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [];
  const add = (bone, axis, unit, fn) => tracks.push({
    bone, axis, unit, times: [...times], values: times.map((t, i) => fn(t, i)),
  });
  const s = (t, ph = 0) => Math.sin(2 * Math.PI * t + ph);
  add('armL', 'y', 'deg', (t) => 25 * s(t));
  add('armR', 'y', 'deg', (t) => 25 * s(t, Math.PI));
  add('armL', 'z', 'deg', (t) => 20 * s(t)); // giơ lên/xuống -> đổi góc vai
  add('armR', 'z', 'deg', (t) => 20 * s(t, Math.PI));
  add('foreArmL', 'z', 'deg', (t) => -(20 + 10 * s(t)));
  add('foreArmR', 'z', 'deg', (t) => -(20 + 10 * s(t, Math.PI)));
  add('thighL', 'x', 'deg', (t) => 20 * s(t));
  add('thighR', 'x', 'deg', (t) => 20 * s(t, Math.PI));
  add('shinL', 'x', 'deg', (t) => -25 * Math.max(0, s(t, 0.6)));
  add('shinR', 'x', 'deg', (t) => -25 * Math.max(0, s(t, Math.PI + 0.6)));
  add('footL', 'x', 'deg', (t) => 5 * s(t));
  add('footR', 'x', 'deg', (t) => 5 * s(t, Math.PI));
  add('spine', 'y', 'deg', (t) => 5 * s(t));
  add('spine', 'x', 'deg', (t) => 3 * s(t));
  add('head', 'x', 'deg', () => 0);
  add('hips', 'y', 'm', (t) => 0.95 + 0.02 * Math.sin(4 * Math.PI * t)); // tuyệt đối (m)
  add('hips', 'x', 'm', (t) => 0.05 * t);
  add('hips', 'z', 'm', () => 0);
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}
function makeFrozenClip() {
  const fps = 30, frames = 30;
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [];
  for (const bone of ['armL', 'armR', 'thighL', 'thighR', 'spine']) {
    tracks.push({ bone, axis: 'x', unit: 'deg', times: [...times], values: new Array(frames).fill(0) });
  }
  return { name: 'frozen', fps, duration: times[times.length - 1], tracks };
}

// ---------- 1) format helpers ----------
check('formatBytes 0/1536/2MB', formatBytes(0) === '0 B' && formatBytes(1536) === '1.5 KB' && formatBytes(2 * 1024 * 1024) === '2.00 MB');
check('formatTime 1.37', formatTime(1.37) === '1.37s');
check('timeToFrame/frameToTime round-trip @30fps', timeToFrame(1.5) === 45 && Math.abs(frameToTime(45) - 1.5) < 1e-9);
check('frameCount(2s) = 60', frameCount(2) === 60);
check('DISPLAY_FPS = 30', DISPLAY_FPS === 30);
check('slugifyName', slugifyName('Walk Clip!') === 'walk-clip');
check('exportFileName', exportFileName('char.fbx', 'Walk', 'bvh') === 'char-walk.bvh');

// ---------- 2) i18n fallback ----------
const i18nKeys = Object.keys(FBX_MOCAP_I18N.vi);
check(`i18n: ${i18nKeys.length} keys, VI+EN đều có chuỗi`, i18nKeys.length >= 80
  && i18nKeys.every((k) => typeof FBX_MOCAP_I18N.vi[k] === 'string' && FBX_MOCAP_I18N.vi[k].length > 0
    && typeof FBX_MOCAP_I18N.en[k] === 'string' && FBX_MOCAP_I18N.en[k].length > 0));
check('tt vi/en trả chuỗi (không trả key)', tt('vi', 'fbxMocapStudioTitle') === 'FBX Mocap Studio'
  && tt('en', 'fbxMocapCancel') === 'Cancel' && tt('vi', 'fbxMocapCancel') === 'Hủy');
check('tt key lạ trả đúng key', tt('vi', 'fbxMocapNoSuchKey') === 'fbxMocapNoSuchKey');
check('tt có key Blender script', tt('vi', 'fbxMocapDownloadBvhToFbx').includes('Blender 5.1')
  && tt('en', 'fbxMocapDownloadAutorig').includes('Blender 5.1'));
check('applyFbxMocapI18n no-op khi không có DOM (Node)', (() => { applyFbxMocapI18n('vi', null); return true; })());

// ---------- 3) normalizeAxisTracks ----------
{
  const axis = [{ bone: 'armL', axis: 'x', unit: 'deg', times: [0, 0.5], values: [0, 30] }];
  const out = normalizeAxisTracks(axis);
  check('normalize: axis track passthrough', out.length === 1 && out[0].bone === 'armL' && out[0].values[1] === 30);
  // THREE quaternion track -> 3 axis track (round-trip qua eulerToQuatXYZ).
  const q0 = eulerToQuatXYZ([0, 0, 0]);
  const q1 = eulerToQuatXYZ([0, 45, 0]);
  const three = [{ name: 'LeftArm.quaternion', times: [0, 1], values: [...q0, ...q1] }];
  const conv = normalizeAxisTracks(three);
  check('normalize: quaternion track -> 3 deg tracks', conv.length === 3
    && Math.abs(conv.find((t) => t.axis === 'y').values[1] - 45) < 0.01
    && Math.abs(conv.find((t) => t.axis === 'x').values[1]) < 0.01);
  const pos = [{ name: 'Hips.position', times: [0, 1], values: [0, 0.95, 0, 0.1, 0.96, 0] }];
  const convPos = normalizeAxisTracks(pos);
  check('normalize: position track -> 3 m tracks', convPos.length === 3
    && convPos.every((t) => t.unit === 'm') && convPos.find((t) => t.axis === 'y').values[1] === 0.96);
  check('normalize: track hỏng bị bỏ', normalizeAxisTracks([{ name: 'x' }, null, { bone: 'a', axis: 'x', times: [], values: [] }]).length === 1);
}

// ---------- 4) map tên xương ----------
check('boneNameToKey Mixamo/CMU/key', boneNameToKey('mixamorig:LeftArm') === 'armL'
  && boneNameToKey('LeftArm') === 'armL' && boneNameToKey('armL') === 'armL'
  && boneNameToKey('mixamorig:LeftUpLeg') === 'thighL' && boneNameToKey('Hips') === 'hips');
check('boneNameToKey xương lạ -> null', boneNameToKey('TailBone01') === null);
check('boneNameToCmu', boneNameToCmu('mixamorig:RightForeArm') === 'RightForeArm'
  && boneNameToCmu('armL') === 'LeftArm' && boneNameToCmu('TailBone01') === null);

// ---------- 5) FK + đo trên clip tổng hợp ----------
const walk = makeWalkClip();
const wst = clipStats(walk);
check('clipStats walk', wst.frames === 60 && wst.fps === 30 && wst.boneCount >= 10 && wst.hasRootTrack === true, `${wst.boneCount} xương`);
{
  const fk = fkFrame(walk, 0);
  const finite = Object.values(fk.pos).every((p) => p.every(Number.isFinite));
  check('fkFrame(0): mọi vị trí finite', finite);
  check('fkFrame: hips ở ~0,95 m', Math.abs(fk.pos.hips[1] - 0.95) < 0.05, `y=${fk.pos.hips[1].toFixed(3)}`);
  check('fkFrame: memoize trả cùng object', fkFrame(walk, 0) === fk);
  const e = eulerAtKey(walk, 'armL', 7);
  check('eulerAtKey armL f7 ~ y=25', Math.abs(e.y - 25) < 0.5 && e.found, `y=${e.y.toFixed(1)}`);
  const shoulder = jointFlexSeries(walk, 'shoulderL');
  check('jointFlexSeries shoulderL: biên độ > 20°', shoulder && (shoulder.max - shoulder.min) > 20, shoulder ? `min=${shoulder.min.toFixed(1)} max=${shoulder.max.toFixed(1)}` : 'null');
  const elbow = jointFlexSeries(walk, 'elbowL');
  check('jointFlexSeries elbowL: gập 10-35°, có biến thiên', elbow && elbow.min > 5 && elbow.max < 40 && (elbow.max - elbow.min) > 5, elbow ? `min=${elbow.min.toFixed(1)} max=${elbow.max.toFixed(1)}` : 'null');
  const knee = jointFlexSeries(walk, 'kneeL');
  check('jointFlexSeries kneeL: gập tối đa > 20°', knee && knee.max > 20, knee ? `max=${knee.max.toFixed(1)}` : 'null');
  check('jointFlexSeries khớp lạ -> null', jointFlexSeries(walk, 'nope') === null);
  const swing = handSwingMeasure(walk);
  check('handSwing walk: biên độ tay > 0,3 m', swing.L.rangeM > 0.3 && swing.R.rangeM > 0.3, `L=${swing.L.rangeM} R=${swing.R.rangeM}`);
  check('handSwing: đường đi > biên độ', swing.L.pathM > swing.L.rangeM);
  const slide = footSlideMeasure(walk);
  check('footSlide walk (có track XZ): measurable + finite', slide.measurable === true
    && Number.isFinite(slide.totalSlideM) && slide.totalSlideM >= 0, `total=${slide.totalSlideM}`);
}

// ---------- 6) audit trên clip tổng hợp ----------
{
  const a = auditClip(walk);
  check('audit walk: score là số 0-100', typeof a.score === 'number' && a.score >= 0 && a.score <= 100, `score=${a.score}`);
  check('audit walk: không có cờ limit (góc trong giới hạn)', !a.flags.some((f) => f.kind === 'limit'), `${a.flags.length} cờ`);
  const frozen = auditClip(makeFrozenClip());
  check('audit frozen: có cờ frozen', frozen.flags.some((f) => f.kind === 'frozen'), `${frozen.flags.length} cờ`);
  check('audit frozen: điểm < 100', frozen.score < 100, `score=${frozen.score}`);
  const spiked = makeWalkClip('spiked');
  const tr = spiked.tracks.find((t) => t.bone === 'armL' && t.axis === 'y');
  tr.values[30] = 90; // spike +65° so với nội suy
  const aSpike = auditClip(spiked);
  check('audit spike: phát hiện spike ở armL.y', aSpike.flags.some((f) => f.kind === 'spike' && f.bone === 'armL'), `${aSpike.flags.length} cờ`);
  const conf = confidenceFromAudit(a);
  check('confidenceFromAudit: level khớp score', (a.score >= 85 && conf.level === 'high') || (a.score < 85 && conf.level !== 'high'));
}

// ---------- 7) REAL CMU BVH: 12/12 ----------
let cmuOk = 0;
let walkAudit = null;
const MIXAMO_BONES = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:LeftArm', 'mixamorig:RightArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftLeg', 'mixamorig:RightLeg', 'mixamorig:LeftFoot', 'mixamorig:Head'];
const { autoMap } = await import('../js/mapping.js');
const mapping = autoMap(MIXAMO_BONES);
for (const e of cmuIndex) {
  const text = fs.readFileSync(path.join(CMU_DIR, e.file), 'utf8');
  const { parsed } = parseBVH(text, e.file);
  const scale = bvhPositionScale(parsed.restPose);
  const { clips } = bvhToStudioClip(text, e.file, { targetMapping: mapping.map });
  const c = clips[0];
  const st = clipStats(c);
  const framesOk = st.frames === e.frames;
  const scaleOk = typeof scale === 'number' && scale > 0.04 && scale < 0.08;
  check(`CMU ${e.file}: frames ${st.frames} == index ${e.frames}, scale ${scale?.toFixed(4)}`, framesOk && scaleOk);
  if (framesOk && scaleOk) cmuOk++;
  if (e.file === '02_01.bvh') {
    walkAudit = auditClip(c);
    check('CMU Walk audit: tay vung > 0,5 m', walkAudit.handSwing.L.rangeM > 0.5 && walkAudit.handSwing.R.rangeM > 0.5,
      `L=${walkAudit.handSwing.L.rangeM} R=${walkAudit.handSwing.R.rangeM}`);
    check('CMU Walk audit: footSlide KHÔNG đo được (chỉ bob Y)', walkAudit.footSlide.measurable === false && walkAudit.footSlide.totalSlideM === null);
    check('CMU Walk audit: chỉ đo được shoulder (clip 7-key)', Object.keys(walkAudit.flex).sort().join(',') === 'shoulderL,shoulderR');
    check('CMU Walk audit: score 0-100', walkAudit.score >= 0 && walkAudit.score <= 100, `score=${walkAudit.score}`);
    const bvh = exportBVHText(c, { fps: c.fps });
    const { parsed: p2 } = parseBVH(bvh, 'walk-out.bvh');
    check('CMU Walk: BVH xuất ra parse lại được, đúng duration', Math.abs(p2.animations[0].duration - c.duration) < 0.01
      && p2.animations[0].tracks.length >= 30, `${p2.animations[0].tracks.length} tracks`);
    check('CMU Walk BVH: hierarchy CMU 31 khớp', bvh.includes('ROOT Hips') && bvh.includes('JOINT LeftArm') && bvh.includes('End Site'));
  }
}
check('CMU: 12/12 clip parse + scale hợp lệ', cmuOk === 12, `${cmuOk}/12`);

// ---------- 8) manifest + catalog fallback ----------
{
  const m = buildManifest({ clips: [walk], audits: [auditClip(walk)], notes: ['test'] });
  check('buildManifest: có tool/honesty/limits/clips', m.tool.includes('Mocap Studio') && m.honesty.includes('không phải AI cloud')
    && Array.isArray(m.limits) && m.clips[0].name === 'walk' && typeof m.clips[0].auditScore === 'number');
  const entries = buildCmuCatalogEntries(cmuIndex);
  check('buildCmuCatalogEntries: 12 entry, source CMU', entries.length === 12 && entries.every((x) => x.source === 'CMU'));
  const filtered = filterCatalogEntries(entries, { query: 'walk' });
  check('filterCatalogEntries: tìm walk', filtered.length >= 1 && filtered.every((x) => /walk/i.test(`${x.name}${x.state}${x.file}`)));
  const st = catalogStats(entries);
  check('catalogStats: total 12, cmu 12', st.total === 12 && st.cmu === 12);
  check('MOCAP_CATALOG_MIN_INTERFACE: ghi rõ module thật của builder 2', MOCAP_CATALOG_MIN_INTERFACE.module === 'js/fbx-mocap-catalog.js'
    && MOCAP_CATALOG_MIN_INTERFACE.status.includes('ĐÃ CÓ'));
  const { CMU_12, cmuEntry } = await import('../js/fbx-mocap-catalog.js');
  const norm = normalizeCatalogEntry(cmuEntry(CMU_12[1]));
  check('normalizeCatalogEntry (catalog thật): source CMU, seconds, confidence số', norm.source === 'CMU'
    && norm.seconds === 2.87 && typeof norm.confidence === 'number' && norm.confidenceEstimated === true, JSON.stringify({ s: norm.seconds, c: norm.confidence }));
}

// ---------- 9) detectDeformation (rigbiendang, import) ----------
{
  const rest = { Hips: [0, 0, 0], LeftArm: [0, 0, 0] };
  const same = detectDeformation({ current: { ...rest }, rest, eulerUnit: 'deg' });
  check('detectDeformation: tư thế = nghỉ -> deformed=false, maxDeg=0', same.deformed === false && same.maxDeg === 0 && Array.isArray(same.joints) && same.joints.length === 0, JSON.stringify(same).slice(0, 120));
  const bent = detectDeformation({ current: { Hips: [0, 0, 0], LeftArm: [45, 0, 0] }, rest, eulerUnit: 'deg' });
  check('detectDeformation: lệch 45° > DEFORM_DEG -> deformed=true, joints ghi tên + deg', bent.deformed === true && bent.maxDeg >= 45 && bent.joints.length >= 1 && bent.joints[0].name === 'LeftArm' && DEFORM_DEG === 15, JSON.stringify(bent).slice(0, 160));
}

// ---------- 10) axisTracksToThreeClip với THREE giả ----------
{
  const calls = [];
  const FakeTHREE = {
    AnimationClip: class { constructor(name, duration, tracks) { this.name = name; this.duration = duration; this.tracks = tracks; } },
    QuaternionKeyframeTrack: class { constructor(name, times, values) { this.name = name; this.times = times; this.values = values; calls.push(name); } },
  };
  const clip = axisTracksToThreeClip(FakeTHREE, walk.tracks, { armL: 'mixamorig:LeftArm', thighL: 'mixamorig:LeftUpLeg' }, walk.duration, 'walk');
  check('axisTracksToThreeClip: tạo clip với track theo tên xương thật', clip.tracks.length >= 2
    && clip.tracks.some((t) => t.name === 'mixamorig:LeftArm.quaternion'), `${clip.tracks.length} tracks`);
  check('axisTracksToThreeClip: thiếu THREE -> throw rõ', (() => { try { axisTracksToThreeClip(null, [], {}, 0, 'x'); return false; } catch (e) { return /THREE/.test(e.message); } })());
}

// ---------- 11) static checks: HTML + app ----------
check('html: import map three@0.160.0 jsdelivr', htmlSrc.includes('three@0.160.0') && htmlSrc.includes('cdn.jsdelivr.net'));
check('html: đủ id điều khiển chính', ['btn-import-char', 'btn-import-mocap', 'btn-retarget', 'btn-measure', 'btn-play', 'btn-stop', 'seek', 'btn-export-glb', 'btn-export-bvh', 'btn-export-manifest', 'btn-deform', 'measure-result', 'flags-list', 'progress-box', 'clip-list'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ honesty + không xuất FBX', htmlSrc.includes('không phải AI cloud') && htmlSrc.includes('không xuất được FBX trực tiếp'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('html: 390px không tràn (override viewer-layout 1 cột)', htmlSrc.includes('@media (max-width: 900px)') && htmlSrc.includes('grid-template-columns: 1fr'));
check('app: FBXLoader.parse đồng bộ, KHÔNG parseAsync', /new FBXLoader\(\)\.parse\(buf, ''\)/.test(appSrc) && !/FBXLoader\(\)\.parseAsync/.test(appSrc));
check('app: GLTFLoader.parseAsync cho .glb (đúng API)', /new GLTFLoader\(\)\.parseAsync\(buf, ''\)/.test(appSrc));
check('app: chống dồn tư thế (resetPose trước action mới)', appSrc.includes('viewer.resetPose()') && appSrc.indexOf('viewer.resetPose()') < appSrc.indexOf('mixer.clipAction'));
check('app: ProgressBar + runSteps + onCancel (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps(') && appSrc.includes('onCancel'));
check('app: tái dùng importMocap/parseBVH/autoMap (không viết lại)', appSrc.includes("from './mocap-import.js'") && appSrc.includes("from './mocap-bvh.js'") && appSrc.includes("from './mapping.js'"));
check('app: kiểm biến dạng bằng import rigbiendang (không copy engine)', appSrc.includes("from './rigbiendang.js'") && appSrc.includes('detectDeformation') && !/function detectDeformation/.test(appSrc));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+|token\s*=\s*['"][A-Za-z0-9]{16,}/i.test(appSrc));
check('html: không lọt secret', !/api[_-]?key|password\s*=/i.test(htmlSrc));

// ---------- 12) hồi quy: initApp không chạy trên trang khác (builder 3b) ----------
// Lỗi console thật ở probe 2026-12-01: batch/cleaner/blender/trimmer/
// motion-library import studio-app làm thư viện, initApp chạy vô điều
// kiện -> Viewer cần #viewport + setStep cần #next-label -> TypeError.
// Guard: chỉ init khi #file-mocap tồn tại (chỉ có ở trang studio).
{
  const guardIdx = appSrc.indexOf("document.getElementById('file-mocap')");
  const initIdx = appSrc.indexOf('initApp().catch');
  check('app: initApp có guard #file-mocap (chỉ chạy trên trang studio)', guardIdx >= 0 && initIdx > guardIdx && initIdx - guardIdx < 200);
  check('app: chỉ 1 lần gọi initApp().catch (không init vô điều kiện)', (appSrc.match(/initApp\(\)\.catch/g) || []).length === 1);
  const otherPages = ['fbx-mocap-batch', 'fbx-mocap-cleaner', 'fbx-mocap-blender', 'fbx-mocap-trimmer', 'fbx-motion-library', 'fbx-video-mocap', 'fbx-clip-library'];
  check('html: #file-mocap chỉ có ở trang studio (guard có tác dụng)', otherPages.every((p) => !fs.readFileSync(path.resolve(REPO, `tools/${p}.html`), 'utf8').includes('id="file-mocap"')) && htmlSrc.includes('id="file-mocap"'));
}

// ---------- summary ----------
const summary = {
  pass, fail,
  i18nKeys: i18nKeys.length,
  cmuClips: cmuIndex.length,
  cmuOk,
  walkHandSwingL: walkAudit?.handSwing.L.rangeM ?? null,
  walkHandSwingR: walkAudit?.handSwing.R.rangeM ?? null,
  walkScore: walkAudit?.score ?? null,
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
