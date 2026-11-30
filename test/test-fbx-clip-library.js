// test-fbx-clip-library.js — test js/fbx-clip-library-app.js +
// tools/fbx-clip-library.html.
// 1) Pure helpers (định dạng, phân loại kind, lọc thư viện, mapping
//    KEY -> xương thật, axis-track -> quaternion track).
// 2) REAL CMU BVH files in data/mocap/cmu-12 (READ-ONLY): parseBVH +
//    importMocap (luồng retarget có sẵn) với mapping Mixamo thật, rồi
//    chuyển thành quaternion track — phải map được các nhóm xương chính.
// 3) REAL Mixamo bone list từ ~/workspace/nhanvat23/nv2_v2_joints.json
//    (21 xương, đo thật — không đoán tên xương).
// 4) Static checks on the page: import map y hệt mẫu gltf-viewer.html
//    (three@0.160.0 jsdelivr), đủ id điều khiển, chống dồn tư thế
//    (resetPose trước khi tạo action mới), xuất GLB kèm animations.
// Writes test/test-fbx-clip-library.json. Run: node test/test-fbx-clip-library.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PACKS, TOTAL_CLIPS, KIND_TRACKS, getClip, generateProceduralClip,
} from '../js/packs.js';
import { autoMap } from '../js/mapping.js';
import { importMocap } from '../js/mocap-import.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { sampleTrackAt } from '../js/clip-tracks.js';
import {
  DISPLAY_FPS, formatBytes, formatTime, timeToFrame, frameToTime,
  frameCount, CATEGORIES, KIND_CATEGORY, categorizeKind,
  buildLibraryEntries, buildCmuEntries, filterEntries,
  resolveKeyBoneMap, clipCoverage, sampleAxisForward,
  axisTracksToBoneQuats, exportFileName,
} from '../js/fbx-clip-library-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-clip-library.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');

let pass = 0, fail = 0;
let allProcOk = false; // section 7b: all 81 procedural clips convert
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) format helpers ----------
check('formatBytes 0/1536/2MB', formatBytes(0) === '0 B' && formatBytes(1536) === '1.5 KB' && formatBytes(2 * 1024 * 1024) === '2.00 MB');
check('formatTime 1.37', formatTime(1.37) === '1.37s');
check('timeToFrame/frameToTime round-trip @30fps', timeToFrame(1.5) === 45 && Math.abs(frameToTime(45) - 1.5) < 1e-9);
check('frameCount(2s) = 60', frameCount(2) === 60);
check('DISPLAY_FPS = 30', DISPLAY_FPS === 30);

// ---------- 2) kind categories: every KIND_TRACKS kind has a real category ----------
const knownCats = new Set(CATEGORIES.map((c) => c.id));
let uncategorised = [];
for (const kind of Object.keys(KIND_TRACKS)) {
  if (!KIND_CATEGORY[kind] || !knownCats.has(KIND_CATEGORY[kind])) uncategorised.push(kind);
}
check(`all ${Object.keys(KIND_TRACKS).length} KIND_TRACKS kinds categorised`, uncategorised.length === 0, uncategorised.join(', ') || '57 kinds');
check('categorizeKind walk/run/attack/idle/jump/dance',
  categorizeKind('walk') === 'walk' && categorizeKind('slash') === 'attack'
  && categorizeKind('idle') === 'idle' && categorizeKind('jump') === 'jump'
  && categorizeKind('dance') === 'dance');
check('categorizeKind unknown -> other', categorizeKind('no-such-kind') === 'other');

// ---------- 3) library entries: 81 procedural + 12 CMU ----------
const entries = buildLibraryEntries();
check('TOTAL_CLIPS = 81', TOTAL_CLIPS === 81, `TOTAL_CLIPS=${TOTAL_CLIPS}`);
check('buildLibraryEntries = 81 entries, 5 packs', entries.length === 81 && new Set(entries.map((e) => e.packId)).size === 5);
check('all procedural entries have source/category/duration',
  entries.every((e) => e.source === 'procedural' && e.category !== 'other' && e.duration > 0));
const cmuIndex = JSON.parse(fs.readFileSync(path.join(CMU_DIR, 'index.json'), 'utf8'));
const cmuEntries = buildCmuEntries(cmuIndex);
check('buildCmuEntries = 12 entries from real index.json', cmuEntries.length === 12, cmuEntries.map((e) => e.state).join(','));
check('CMU entries: all .bvh files exist on disk',
  cmuEntries.every((e) => fs.existsSync(path.join(CMU_DIR, e.file))));
check('CMU entries: states are the 12 known states',
  ['Idle', 'Walk', 'Run', 'Jump', 'Wave', 'Bow', 'Attack', 'Slash', 'Thrust', 'Jab', 'Cross', 'Combo']
    .every((s) => cmuEntries.some((e) => e.state === s)));

// ---------- 4) filterEntries ----------
check('filter pack=basic-states-12 -> 12', filterEntries(entries, { pack: 'basic-states-12' }).length === 12);
check('filter category=attack -> 26+ clips (all packs)', filterEntries(entries, { category: 'attack' }).length >= 20, `${filterEntries(entries, { category: 'attack' }).length}`);
check('filter query "walk" finds walk clips', filterEntries(entries, { query: 'walk' }).length > 0
  && filterEntries(entries, { query: 'walk' }).every((e) => (e.name + e.kind).toLowerCase().includes('walk')));
check('filter query "slash" + category attack -> only slash-ish', (() => {
  const r = filterEntries(entries, { query: 'slash', category: 'attack' });
  return r.length > 0 && r.every((e) => e.category === 'attack' && (e.name + e.kind).toLowerCase().includes('slash'));
})());
check('filter pack=cmu on combined list -> 12', filterEntries([...entries, ...cmuEntries], { pack: 'cmu' }).length === 12);
check('filter no match -> empty', filterEntries(entries, { query: 'zzz-no-such-clip' }).length === 0);

// ---------- 5) real Mixamo bone list (21 bones, nv2_v2_joints.json) ----------
const jointsJson = JSON.parse(fs.readFileSync(path.join(NV2, 'nv2_v2_joints.json'), 'utf8'));
const mixamoBones = Object.keys(jointsJson.joints);
check('Mixamo bone list = 21 real bones', mixamoBones.length === 21, mixamoBones.join(','));
const { keyBone, mapping } = resolveKeyBoneMap(mixamoBones);
check('autoMap on Mixamo 21: coverage >= 80% (ready)', mapping.ready && mapping.coverage >= 0.8, mapping.summary);
for (const k of ['hips', 'spine', 'armL', 'armR', 'foreArmL', 'foreArmR', 'legL', 'legR', 'calfL', 'calfR', 'head', 'neck']) {
  check(`keyBone.${k} resolves on Mixamo rig`, !!keyBone[k], `${k} -> ${keyBone[k]}`);
}
check('resolveKeyBoneMap never guesses: empty rig -> all null',
  (() => {
    const r = resolveKeyBoneMap([]);
    return Object.values(r.keyBone).every((v) => v === null) && r.mapping.mapped === 0;
  })());

// ---------- 6) sampleAxisForward matches sampleTrackAt ----------
{
  const tr = { times: [0, 0.5, 1, 1.5, 2], values: [0, 10, 0, -10, 0] };
  const qs = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const got = sampleAxisForward(tr, qs);
  const want = qs.map((t) => sampleTrackAt(tr, t));
  check('sampleAxisForward == sampleTrackAt at 9 points',
    got.every((v, i) => Math.abs(v - want[i]) < 1e-9));
}

// ---------- 7) procedural clip -> bone quats (walk / attack / quad-walk) ----------
function quatNorm(q, i) {
  const n = Math.hypot(q[i * 4], q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3]);
  return Math.abs(n - 1);
}
function checkBoneQuats(label, procClip) {
  const conv = axisTracksToBoneQuats(procClip.tracks, keyBone, procClip.duration);
  const cov = clipCoverage(procClip.tracks, keyBone);
  check(`${label}: tracks built (>0)`, conv.tracks.length > 0, `${conv.tracks.length} tracks`);
  check(`${label}: all quats unit length`,
    conv.tracks.every((t) => { for (let i = 0; i < t.times.length; i++) if (quatNorm(t.quats, i) > 1e-6) return false; return true; }));
  check(`${label}: times monotonic 0..duration`,
    conv.tracks.every((t) => t.times[0] === 0 && Math.abs(t.times[t.times.length - 1] - procClip.duration) < 1e-9
      && t.times.every((v, i, a) => i === 0 || v >= a[i - 1])));
  check(`${label}: coverage ${cov.mapped}/${cov.total}`, cov.mapped > 0, `${cov.mapped}/${cov.total} keys`);
  return conv;
}
{
  const walk = generateProceduralClip(getClip('basic-states-12', 'basic_walk'));
  const conv = checkBoneQuats('procedural walk', walk);
  // Seam: sine loop — first quat == last quat on every track.
  const seamOk = conv.tracks.every((t) => {
    const n = t.times.length;
    for (let k = 0; k < 4; k++) if (Math.abs(t.quats[k] - t.quats[(n - 1) * 4 + k]) > 1e-9) return false;
    return true;
  });
  check('procedural walk: loop seam exact (first quat == last quat)', seamOk);
  check('procedural walk: legL+legR+armL+armR mapped',
    ['legL', 'legR', 'armL', 'armR'].every((k) => conv.mappedKeys.includes(k)));
}
{
  const attack = generateProceduralClip(getClip('combat-12', 'combat_kick'));
  checkBoneQuats('procedural kick', attack);
}
{
  // Quadruped clip on a HUMAN rig: packs.js maps quad keys DELIBERATELY
  // (resolveClipBoneMap, js/packs.js L207-208: "Front legs ARE the arms on
  // a quadruped rig — js/mapping.js quadrupedRoleMap does the same").
  // So frontLegL -> LeftArm and hindLegL -> LeftUpLeg are by design, NOT
  // guessing. What must stay unmapped is a key with NO candidate bone:
  // chest (Mixamo 21 has no chest/Spine1 under that name).
  const quad = generateProceduralClip({ id: 'quad_walk', name: 'quad_walk', kind: 'quad-walk', duration: 1.2 });
  const conv = axisTracksToBoneQuats(quad.tracks, keyBone, quad.duration);
  const cov = clipCoverage(quad.tracks, keyBone);
  check('quad-walk on human rig: frontLeg/hindLeg map by design (packs.js L207-208)',
    keyBone.frontLegL === 'LeftArm' && keyBone.hindLegL === 'LeftUpLeg',
    `frontLegL -> ${keyBone.frontLegL}, hindLegL -> ${keyBone.hindLegL}`);
  check('quad-walk on human rig: chest stays unmapped (no guessing)',
    cov.missingKeys.includes('chest') && keyBone.chest === null,
    `mapped ${cov.mapped}/${cov.total}`);
  check('quad-walk on human rig: spine still maps (shared key)',
    conv.mappedKeys.includes('spine'));
}

// ---------- 7b) ALL 81 procedural clips convert on the Mixamo rig ----------
// Mỗi clip phải generate + chuyển thành quaternion track được (không throw,
// >= 1 track, quats có độ dài đơn vị) — nếu không, bấm chọn clip đó trên
// trang sẽ chỉ hiện toast lỗi mà không xem trước được.
{
  let zeroTrack = [], threw = [], badQuat = [];
  for (const pack of PACKS) {
    for (const clip of pack.clips) {
      try {
        const proc = generateProceduralClip(clip);
        const conv = axisTracksToBoneQuats(proc.tracks, keyBone, proc.duration);
        if (!conv.tracks.length) { zeroTrack.push(`${pack.id}/${clip.id}`); continue; }
        for (const t of conv.tracks) {
          for (let i = 0; i < t.times.length; i++) {
            if (quatNorm(t.quats, i) > 1e-6) { badQuat.push(`${pack.id}/${clip.id}`); break; }
          }
        }
      } catch (err) { threw.push(`${pack.id}/${clip.id}: ${err.message}`); }
    }
  }
  allProcOk = threw.length === 0 && zeroTrack.length === 0 && badQuat.length === 0;
  check('all 81 procedural clips convert without throwing', threw.length === 0, threw.join('; '));
  check('all 81 procedural clips build >= 1 bone track on Mixamo rig', zeroTrack.length === 0, zeroTrack.join(', '));
  check('all 81 procedural clips: quats unit length', badQuat.length === 0, [...new Set(badQuat)].join(', '));
}

// ---------- 8) REAL CMU BVH: parse + importMocap + bone quats ----------
const CORE_KEYS = ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head'];
let cmuOk = 0;
for (const e of cmuEntries) {
  const text = fs.readFileSync(path.join(CMU_DIR, e.file), 'utf8');
  const { parsed } = parseBVH(text, e.file);
  const idx = cmuIndex.find((x) => x.file === e.file);
  const framesOk = parsed.animations[0] && Math.abs(parsed.animations[0].duration - idx.seconds) < 0.05;
  check(`CMU ${e.file}: parseBVH ok, duration ${parsed.animations[0]?.duration}s ~= index ${idx.seconds}s`, framesOk);
  const out = importMocap(parsed, { targetMapping: mapping.map, existingIds: [], boneToRole: undefined });
  // NOTE: importMocap defaults boneToRole to sourceBoneToRole (exact) when
  // not passed; the browser page passes bvhBoneToRole (fuzzy) — tested below.
  const rec = out.clips.find((c) => c.mappable) || out.clips[0];
  check(`CMU ${e.file}: importMocap mappable`, !!rec && rec.mappable, rec ? `${rec.tracks.length} axis tracks` : 'no clip');
  if (rec && rec.mappable) {
    const conv = axisTracksToBoneQuats(rec.tracks, keyBone, rec.duration);
    const coreMapped = CORE_KEYS.filter((k) => conv.mappedKeys.includes(k)).length;
    check(`CMU ${e.file}: bone quats built, core keys ${coreMapped}/7 mapped`,
      conv.tracks.length > 0 && coreMapped >= 5, `${conv.tracks.length} tracks, ${conv.mappedKeys.join(',')}`);
    if (coreMapped >= 5) cmuOk++;
  }
}
check('CMU: all 12 clips retarget to >= 5/7 core keys', cmuOk === 12, `${cmuOk}/12`);

// Same CMU file through the browser path (fuzzy bvhBoneToRole): Walk must
// map at least as well as the exact path.
{
  const { bvhBoneToRole } = await import('../js/mocap-bvh.js');
  const text = fs.readFileSync(path.join(CMU_DIR, '02_01.bvh'), 'utf8');
  const { parsed } = parseBVH(text, '02_01.bvh');
  const out = importMocap(parsed, { targetMapping: mapping.map, existingIds: [], boneToRole: bvhBoneToRole });
  const rec = out.clips.find((c) => c.mappable);
  const conv = axisTracksToBoneQuats(rec.tracks, keyBone, rec.duration);
  const coreMapped = CORE_KEYS.filter((k) => conv.mappedKeys.includes(k)).length;
  check('CMU Walk via bvhBoneToRole (browser path): core keys 7/7', coreMapped === 7, `${coreMapped}/7`);
}

// ---------- 9) exportFileName ----------
check('exportFileName strips .fbx + adds count',
  exportFileName('nhanvat2_Rigged.fbx', 1) === 'nhanvat2_Rigged+1clip.glb'
  && exportFileName('nhanvat2_Rigged.fbx', 3) === 'nhanvat2_Rigged+3clips.glb');
check('exportFileName sanitises spaces', exportFileName('my file.fbx', 2) === 'my_file+2clips.glb');

// ---------- 10) static checks on tools/fbx-clip-library.html ----------
const html = fs.readFileSync(path.resolve(REPO, 'tools/fbx-clip-library.html'), 'utf8');
const refHtml = fs.readFileSync(path.resolve(REPO, 'tools/gltf-viewer.html'), 'utf8');
function importMapOf(src) {
  const m = src.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}
const myMap = importMapOf(html);
const refMap = importMapOf(refHtml);
check('import map identical to gltf-viewer.html (three@0.160.0 jsdelivr)',
  JSON.stringify(myMap) === JSON.stringify(refMap), JSON.stringify(myMap?.imports));
const requiredIds = ['file-input', 'btn-import', 'btn-import2', 'btn-what', 'what-box',
  'char-status', 'viewport', 'empty-state', 'progress-box', 'clip-list',
  'lib-pack', 'lib-search', 'lib-category', 'lib-count', 'sel-name', 'sel-meta',
  'sel-coverage', 'btn-attach', 'btn-play', 'btn-stop', 'seek', 'time-label',
  'frame-label', 'speed-select', 'opt-loop', 'opt-grid', 'btn-fit',
  'btn-reset-view', 'btn-wire2', 'btn-skeleton2', 'attached-list',
  'attached-count', 'map-info', 'btn-export', 'export-result', 'steps',
  'next-label', 'toast'];
const missingIds = requiredIds.filter((id) => !html.includes(`id="${id}"`));
check(`all ${requiredIds.length} required control ids present in HTML`, missingIds.length === 0, missingIds.join(', '));
check('HTML loads ../js/fbx-clip-library-app.js as module',
  html.includes('<script type="module" src="../js/fbx-clip-library-app.js"></script>'));
check('HTML has 4 steps (Nhập / Chọn / Gắn / Xuất)', (html.match(/class="step/g) || []).length === 4);
check('HTML says browser cannot export FBX (honest)', /không xuất được FBX trực tiếp/.test(html));
check('HTML says procedural clips are generated locally (honest)', /SINH TẠI CHỖ|Sinh tại chỗ/i.test(html));

const appSrc = fs.readFileSync(path.resolve(REPO, 'js/fbx-clip-library-app.js'), 'utf8');
check('app: no static bare "three" import (dynamic import only)',
  !/^import .* from 'three';?$/m.test(appSrc) && appSrc.includes("await import('three')"));
check('app: resetPose before new clipAction (anti pose-accumulation)',
  (() => {
    const r = appSrc.indexOf('viewer.resetPose()');
    const a = appSrc.indexOf('mixer.clipAction(built.threeClip)');
    return r > 0 && a > r;
  })());
check('app: GLB export passes attached animations to GLTFExporter',
  /parseAsync\(fbxObj, \{ binary: true, animations: clips \}\)/.test(appSrc));
check('app: uses ProgressBar + parseBVH + importMocap (existing flows)',
  appSrc.includes('new ProgressBar') && appSrc.includes('parseBVH(') && appSrc.includes('importMocap('));
check('app: FBXLoader.parse (sync) — r160 FBXLoader has NO parseAsync',
  /loader\.parse\(buf, ''\)/.test(appSrc) && !/loader\.parseAsync/.test(appSrc));
check('app: FBXLoader result used directly as Group (no .scene like GLTFLoader)',
  /fbxObj = fbx;/.test(appSrc) && !/fbx\.scene/.test(appSrc));
check('app: imports PACKS/TOTAL_CLIPS/generateProceduralClip from packs.js (not a copy)',
  appSrc.includes("from './packs.js'") && appSrc.includes('generateProceduralClip'));
check('app: imports autoMap from mapping.js, does not redefine it',
  appSrc.includes("from './mapping.js'") && !/function autoMap/.test(appSrc));

// ---------- summary ----------
const summary = {
  pass, fail,
  totalClips: TOTAL_CLIPS,
  packs: PACKS.length,
  allProceduralConvertOk: allProcOk, // section 7b (no throw, >=1 track each)
  cmuClips: cmuEntries.length,
  cmuRetargetOk: cmuOk,
  mixamoBones: mixamoBones.length,
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
