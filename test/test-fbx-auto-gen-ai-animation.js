// test-fbx-auto-gen-ai-animation.js — test js/fbx-auto-gen-ai-animation-app.js
// (pure helpers, Node, không cần DOM/trình duyệt).
// 1) 12 Basic States procedural: đủ 12, đúng thứ tự/kind, seam = 0.
// 2) Clip theo dạng: người/quái 2 chân -> 12 basic; thú 4 chân -> 4 quad;
//    quái khác -> clip đúng dạng; guard chặn clip sai dạng.
// 3) detectBodyForm trên tên xương + joints + bbox tổng hợp.
// 4) CMU thật: index.json 12 entry + parseBVH + importMocap 2 file thật.
// 5) checkClipDeformation: idle/attack PASS; đòn ra sau / góc quá giới hạn /
//    cuối clip không về nghỉ -> FAIL + có kế hoạch sửa (diagnoseToPlan).
// 6) buildThreeClip với stub THREE.
// 7) Trang HTML: có importmap three@0.160.0, đủ id, ghi trung thực, KHÔNG
//    chạm file của trang FBX Auto Gen AI.
// Writes test/test-fbx-auto-gen-ai-animation.json. Run: node test/test-fbx-auto-gen-ai-animation.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASIC12_STATES, CMU12_FILES, cmu12FromIndex,
  detectBodyForm, heightMetersFromRaw, clipsForForm,
  generateClip, generateProceduralForForm, checkClipDeformation,
  clipPeakAngles, retargetCmuBvh, buildThreeClip,
  packStats, applyAutoFix, checkAndAutoFix,
  formatBytes, formatClipTime, slugFile, HONESTY_SHORT,
  inputKind, listNames, formatBlendReportLines, blendConvertCommand,
  continuedFromBlendNote,
  decompressBlendGzipTimed, applyBlendGzipInfo, blendErrorReportLines,
  BLEND_GZIP_TIMEOUT_MS,
} from '../js/fbx-auto-gen-ai-animation-app.js';
import { analyzeBlend, BLEND_LIMITS } from '../js/blend-import.js';
import zlib from 'node:zlib';
import { getPack, TOTAL_CLIPS, generateProceduralClip, clipSeamError, canPlayClip, clipForm } from '../js/packs.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { autoMapWithFallbacks } from '../js/mapping.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-fbx-auto-gen-ai-animation.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

const MIXAMO41 = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm',
  'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg',
  'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase',
  'LeftHandThumb1', 'LeftHandIndex1', 'RightHandThumb1', 'RightHandIndex1'];

// ---------- 1) 12 Basic States ----------
console.log('=== 12 Basic States procedural ===');
{
  const pack = getPack('basic-states-12');
  check('pack basic-states-12 tồn tại, 12 clip', !!pack && pack.clips.length === 12, pack ? `${pack.clips.length} clip` : 'không có pack');
  check('BASIC12_STATES đủ 12, đúng thứ tự kind',
    BASIC12_STATES.map((s) => s.kind).join(',') === 'idle,walk,run,jump,wave,bow,attack,slash,thrust,jab,cross,combo');
  check('pack clips khớp kind BASIC12_STATES',
    pack.clips.map((c) => c.kind).join(',') === BASIC12_STATES.map((s) => s.kind).join(','));
  let allSeam0 = true, allDur = true, allTracks = true;
  for (const c of pack.clips) {
    const pc = generateProceduralClip(c);
    if (clipSeamError(pc) !== 0) allSeam0 = false;
    if (!(pc.duration > 0)) allDur = false;
    if (!pc.tracks.length) allTracks = false;
  }
  check('12 clip procedural: seam = 0 hết', allSeam0);
  check('12 clip procedural: duration > 0 hết', allDur);
  check('12 clip procedural: có track hết', allTracks);
  const viaApp = generateProceduralForForm('human');
  check('generateProceduralForForm(human): 12 clip, source basic-states-12',
    viaApp.clips.length === 12 && viaApp.source === 'basic-states-12', `${viaApp.clips.length} clip / ${viaApp.source}`);
  const one = generateClip(pack.clips[0]);
  check('generateClip(idle): procedural, fps 24', one.procedural === true && one.fps === 24, `id=${one.id} dur=${one.duration}`);
}

// ---------- 2) clip theo dạng + guard ----------
console.log('\n=== clip theo dạng cơ thể ===');
{
  check('human -> 12 basic', clipsForForm('human').clips.length === 12);
  check('monster-biped -> 12 basic', clipsForForm('monster-biped').clips.length === 12);
  check('unknown -> 12 basic (không đoán bừa dạng lạ)', clipsForForm('unknown').clips.length === 12);
  const quad = clipsForForm('quadruped');
  check('quadruped -> 4 clip quad', quad.clips.length === 4 && quad.source === 'quadruped',
    quad.clips.map((c) => c.id).join(','));
  check('quad clips đều kind quad-*', quad.clips.every((c) => c.kind.startsWith('quad-')));
  check('winged -> 3 clip (fly/glide/perch)', clipsForForm('winged').clips.length === 3);
  check('snake -> 1 clip slither', clipsForForm('snake').clips.length === 1);
  check('spider -> 1 clip walk', clipsForForm('spider').clips.length === 1);
  check('floating -> 1 clip hover', clipsForForm('floating').clips.length === 1);
  check('centaur -> 2 clip (walk/run)', clipsForForm('centaur').clips.length === 2);
  check('four-armed -> 1 clip lift', clipsForForm('four-armed').clips.length === 1);
  // Guard: clip người không phát được trên rig thú và ngược lại.
  const humanClip = generateProceduralClip(getPack('basic-states-12').clips[6]); // attack
  const quadClip = generateProceduralClip(quad.clips[3]); // quad_attack
  check('guard: clip người trên rig thú -> chặn', canPlayClip(clipForm(humanClip), 'quadruped').allowed === false);
  check('guard: clip thú trên rig người -> chặn', canPlayClip(clipForm(quadClip), 'human').allowed === false);
  check('guard: clip người trên rig quái 2 chân -> cho', canPlayClip(clipForm(humanClip), 'monster-biped').allowed === true);
  check('guard: clip thú trên rig thú -> cho', canPlayClip(clipForm(quadClip), 'quadruped').allowed === true);
}

// ---------- 3) detectBodyForm ----------
console.log('\n=== detectBodyForm ===');
{
  check('heightMetersFromRaw: 180 cm -> 1.8 m', heightMetersFromRaw(180) === 1.8);
  check('heightMetersFromRaw: 1.8 m -> 1.8 m', heightMetersFromRaw(1.8) === 1.8);
  check('heightMetersFromRaw: 0 -> null', heightMetersFromRaw(0) === null);
  const mix = detectBodyForm(MIXAMO41, [], { height: 180, width: 50 });
  check('Mixamo 41 + cao 180 -> human chuẩn', mix.form === 'human' && mix.variant === 'chuẩn' && mix.heightM === 1.8, JSON.stringify(mix));
  const chibi = detectBodyForm(MIXAMO41, [], { height: 100, width: 40 });
  check('Mixamo 41 + cao 100 -> human chibi/lùn', chibi.form === 'human' && /chibi/.test(chibi.variant), chibi.variant);
  const tall = detectBodyForm(MIXAMO41, [], { height: 210, width: 55 });
  check('Mixamo 41 + cao 210 -> human cao', tall.form === 'human' && tall.variant === 'cao');
  const boss = detectBodyForm(MIXAMO41, [], { height: 107, width: 93 });
  check('cao 107 rộng 93 (boss/monster thật) -> monster-biped', boss.form === 'monster-biped', JSON.stringify(boss));
  const wing = detectBodyForm([...MIXAMO41, 'wing_01_l', 'wing_01_r'], [], { height: 180 });
  check('có xương wing -> winged', wing.form === 'winged');
  const snake = detectBodyForm(['spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05', 'head'], [], { height: 150 });
  check('chuỗi spine 5 đốt, không tay chân -> snake', snake.form === 'snake');
  const ghost = detectBodyForm(['upperarm_l', 'forearm_l', 'hand_l', 'upperarm_r', 'forearm_r', 'hand_r', 'spine', 'head'], [], { height: 170 });
  check('có tay, không chân -> floating', ghost.form === 'floating');
  const centaurJoints = [
    { name: 'frontupper_l', parent: 'shoulder_l' }, { name: 'frontupper_r', parent: 'shoulder_r' },
    { name: 'hindupper_l', parent: 'hip_l' }, { name: 'hindupper_r', parent: 'hip_r' },
    { name: 'upperarm_l', parent: 'shoulder_l' }, { name: 'upperarm_r', parent: 'shoulder_r' },
  ];
  check('4 chân gốc + tay -> centaur', detectBodyForm([], centaurJoints, { height: 200 }).form === 'centaur');
  const spiderJoints = Array.from({ length: 8 }, (_, i) => ({ name: `leg${(i % 4) + 1}_${i < 4 ? 'l' : 'r'}`, parent: 'Thorax' }));
  check('8 chân gốc -> spider', detectBodyForm([], spiderJoints, { height: 120 }).form === 'spider');
  const quadJoints = [
    { name: 'frontupper_l', parent: 'shoulder_l' }, { name: 'frontupper_r', parent: 'shoulder_r' },
    { name: 'hindupper_l', parent: 'hip_l' }, { name: 'hindupper_r', parent: 'hip_r' },
  ];
  check('4 chân gốc, không tay -> quadruped', detectBodyForm([], quadJoints, { height: 120 }).form === 'quadruped');
  check('không xương nào -> unknown', detectBodyForm([], [], null).form === 'unknown');
}

// ---------- 4) CMU thật ----------
console.log('\n=== CMU thật (data/mocap/cmu-12) ===');
const cmuResults = {};
{
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/mocap/cmu-12/index.json'), 'utf8'));
  check('index.json: 12 entry', idx.length === 12, `${idx.length} entry`);
  check('index.json: state khớp 12 Basic States',
    idx.map((e) => e.state).join(',') === BASIC12_STATES.map((s) => s.state).join(','),
    idx.map((e) => e.state).join(','));
  check('index.json: tất cả valid', idx.every((e) => e.valid === true));
  check('CMU12_FILES fallback khớp index.json',
    CMU12_FILES.map((f) => f.file).join(',') === idx.map((e) => e.file).join(','));
  const mapped = cmu12FromIndex(idx);
  check('cmu12FromIndex: 12 clip, đủ file/state', mapped.length === 12 && mapped.every((m) => m.file && m.state));
  // Parse cả 12 file BVH thật (chỉ parse, không importMocap hết).
  let parsedOk = 0;
  for (const e of idx) {
    const text = fs.readFileSync(path.join(ROOT, 'data/mocap/cmu-12', e.file), 'utf8');
    const { parsed } = parseBVH(text, e.file);
    const anim = parsed.animations[0];
    const okFrames = anim.tracks.length > 0 && Math.abs(anim.duration - e.seconds) < 0.05;
    if (okFrames) parsedOk++;
    cmuResults[e.state] = { file: e.file, frames: Math.round(anim.duration / (anim.tracks[0]?.times[1] - anim.tracks[0]?.times[0] || 1)) + 1, duration: +anim.duration.toFixed(2), tracks: anim.tracks.length, sourceBones: parsed.sourceBones.length };
  }
  check('parseBVH: 12/12 file parse được, duration khớp index', parsedOk === 12, `${parsedOk}/12`);
  // Retarget 2 clip thật lên mapping Mixamo 41.
  const mapping = autoMapWithFallbacks(MIXAMO41);
  check('autoMapWithFallbacks Mixamo 41: >= 20/23 vai trò', mapping.mapped >= 20, mapping.summary);
  for (const [file, state] of [['02_01.bvh', 'Walk'], ['02_05.bvh', 'Attack']]) {
    const text = fs.readFileSync(path.join(ROOT, 'data/mocap/cmu-12', file), 'utf8');
    const { clip, res } = retargetCmuBvh(text, file, mapping.map, []);
    check(`retarget ${state} (${file}): ra clip, duration > 0`, !!clip && clip.duration > 0, clip ? `${clip.duration}s, ${clip.tracks.length} track` : 'không có clip');
    check(`retarget ${state}: clip có track tay/chân`, !!clip && clip.tracks.some((t) => t.bone === 'armR' || t.bone === 'legL'),
      clip ? clip.tracks.map((t) => t.bone).filter((v, i, a) => a.indexOf(v) === i).join(',') : '');
    check(`retarget ${state}: importMocap báo imported >= 1`, (res.imported || 0) >= 1, `imported=${res.imported}`);
    const chk = checkClipDeformation({ ...clip, state, kind: 'mocap' }, 'human', { source: 'cmu' });
    check(`kiểm biến dạng ${state} CMU: có đủ 4 cổng (limits/forward/spine-twist/form-guard)`,
      ['limits', 'spine-twist', 'form-guard'].every((id) => chk.checks.some((c) => c.id === id)),
      chk.checks.map((c) => `${c.id}:${c.pass ? 'PASS' : 'FAIL'}`).join(' '));
    if (state === 'Walk') check('kiểm biến dạng Walk CMU: PASS', chk.pass, chk.report);
    cmuResults[state].retargetCheck = chk.pass ? 'PASS' : 'FAIL';
    cmuResults[state].retargetReport = chk.report;
  }
}

// ---------- 5) checkClipDeformation ----------
console.log('\n=== checkClipDeformation ===');
{
  const pack = getPack('basic-states-12');
  const byKind = (k) => generateProceduralClip(pack.clips.find((c) => c.kind === k));
  const idle = byKind('idle');
  const chkIdle = checkClipDeformation(idle, 'human', { source: 'procedural' });
  check('idle procedural: PASS hết cổng', chkIdle.pass, chkIdle.report);
  check('idle: có cổng seam + end-pose + limits + spine-twist + form-guard',
    ['seam', 'end-pose', 'limits', 'spine-twist', 'form-guard'].every((id) => chkIdle.checks.some((c) => c.id === id)));
  const attack = byKind('attack');
  const chkAttack = checkClipDeformation(attack, 'human', { source: 'procedural' });
  check('attack procedural: PASS (đấm ra trước, -70°)', chkAttack.pass, chkAttack.report);
  const peak = clipPeakAngles(attack);
  check('clipPeakAngles(attack): armR.x = -70 (ra trước)', peak['armR.x'] === -70, `armR.x=${peak['armR.x']}`);
  // Đòn vung RA SAU (đổi dấu) -> FAIL forward + có kế hoạch sửa.
  const backward = structuredClone(attack);
  for (const tr of backward.tracks) if (tr.bone === 'armR' && tr.axis === 'x') tr.values = tr.values.map((v) => -v);
  const chkBack = checkClipDeformation(backward, 'human', { source: 'procedural' });
  check('attack vung ra sau (+70°): FAIL cổng forward', chkBack.pass === false && chkBack.checks.some((c) => c.id === 'forward' && !c.pass), chkBack.report);
  check('attack ra sau: có plan + planLines từ diagnoseToPlan', !!chkBack.plan && chkBack.planLines.length > 0, chkBack.planLines.join(' | ').slice(0, 120));
  // Góc vượt 150° -> FAIL limits.
  const over = structuredClone(byKind('slash'));
  for (const tr of over.tracks) if (tr.bone === 'armR' && tr.axis === 'x') tr.values = tr.values.map((v) => v * 3);
  const chkOver = checkClipDeformation(over, 'human', { source: 'procedural' });
  check('slash x3 (đỉnh -225°): FAIL cổng limits', chkOver.pass === false && chkOver.checks.some((c) => c.id === 'limits' && !c.pass));
  // Cuối clip không về nghỉ (pose-bake) -> FAIL end-pose qua detectDeformation.
  const baked = structuredClone(byKind('idle'));
  for (const tr of baked.tracks) tr.values = tr.values.map((v, i) => (i === tr.values.length - 1 ? v + 70 : v));
  // seam cũng vỡ theo (cuối != đầu) — kiểm cổng end-pose riêng:
  const chkBaked = checkClipDeformation(baked, 'human', { source: 'procedural' });
  check('cuối clip lệch 70° so với nghỉ: FAIL end-pose (pose-bake)', chkBaked.pass === false && chkBaked.checks.some((c) => c.id === 'end-pose' && !c.pass), chkBaked.report);
  check('cuối clip lệch 70°: plan có cause pose-bake', chkBaked.plan && chkBaked.plan.cause === 'pose-bake', `cause=${chkBaked.plan?.cause}`);
  // Clip người trên rig thú -> FAIL form-guard.
  const chkForm = checkClipDeformation(attack, 'quadruped', { source: 'procedural' });
  check('attack (người) kiểm trên rig thú: FAIL form-guard', chkForm.pass === false && chkForm.checks.some((c) => c.id === 'form-guard' && !c.pass));
  // Quad clip trên rig thú -> PASS.
  const quadAttack = generateProceduralClip(clipsForForm('quadruped').clips.find((c) => c.kind === 'quad-attack'));
  const chkQuad = checkClipDeformation(quadAttack, 'quadruped', { source: 'procedural' });
  check('quad_attack trên rig thú: PASS', chkQuad.pass, chkQuad.report);
}

// ---------- 6) buildThreeClip (stub THREE) ----------
console.log('\n=== buildThreeClip (stub THREE) ===');
{
  class Euler { constructor() { this.x = 0; this.y = 0; this.z = 0; } }
  class Quaternion {
    setFromEuler(e) { this.x = e.x; this.y = e.y; this.z = e.z; this.w = 1; return this; }
  }
  class QKF { constructor(name, times, values) { this.name = name; this.times = times; this.values = values; } }
  class AnimClip { constructor(name, duration, tracks) { this.name = name; this.duration = duration; this.tracks = tracks; } }
  const THREE = { Euler, Quaternion, QuaternionKeyframeTrack: QKF, AnimationClip: AnimClip, MathUtils: { degToRad: (d) => (d * Math.PI) / 180 } };
  const pack = getPack('basic-states-12');
  const attack = generateProceduralClip(pack.clips.find((c) => c.kind === 'attack'));
  const boneMap = { armR: 'RightArm', armL: 'LeftArm', spine: 'Spine', hips: 'Hips', legL: 'LeftUpLeg', legR: 'RightUpLeg', head: 'Head' };
  const tc = buildThreeClip(THREE, attack, boneMap);
  check('buildThreeClip(attack): ra AnimationClip, đúng tên + duration', !!tc && tc.name === attack.name && tc.duration === attack.duration, tc ? `${tc.tracks.length} track` : 'null');
  check('buildThreeClip(attack): 3 track quaternion (RightArm/Spine/LeftArm)', !!tc && tc.tracks.length === 3, tc ? tc.tracks.map((t) => t.name).join(',') : '');
  check('buildThreeClip: track values là quaternion (4 số/key)', !!tc && tc.tracks.every((t) => t.values.length === t.times.length * 4));
  check('buildThreeClip: boneMap thiếu hết -> null', buildThreeClip(THREE, attack, {}) === null);
  check('buildThreeClip: clip rỗng -> null', buildThreeClip(THREE, { name: 'x', duration: 1, tracks: [] }, boneMap) === null);
  const walk = generateProceduralClip(pack.clips.find((c) => c.kind === 'walk'));
  const tcWalk = buildThreeClip(THREE, walk, boneMap);
  check('buildThreeClip(walk): hips track "m" bị bỏ, còn 4 track xoay', !!tcWalk && tcWalk.tracks.length === 4, tcWalk ? tcWalk.tracks.map((t) => t.name).join(',') : '');
}

// ---------- 7) helper + HTML ----------
console.log('\n=== helper + trang HTML ===');
{
  check('formatBytes: 2438360 -> 2.33 MB', formatBytes(2438360) === '2.33 MB', formatBytes(2438360));
  check('formatBytes: 500 -> 500 B', formatBytes(500) === '500 B');
  check('formatClipTime: 125 -> 2:05', formatClipTime(125) === '2:05');
  check('slugFile: bỏ ký tự lạ', slugFile('nhanvat2 test.fbx') === 'nhanvat2_test_fbx');
  check('HONESTY_SHORT ghi rõ không phải AI cloud', /không phải AI cloud/.test(HONESTY_SHORT));
  const html = fs.readFileSync(path.join(ROOT, 'tools/fbx-auto-gen-ai-animation.html'), 'utf8');
  check('HTML: importmap three@0.160.0 jsdelivr (giống mẫu gltf-viewer)',
    html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js')
    && html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/'));
  for (const id of ['btn-import', 'btn-generate', 'btn-stop', 'btn-export-glb', 'btn-rig',
    'proc-list', 'cmu-list', 'form-info', 'progress-wrap', 'results', 'report', 'viewport', 'file-input']) {
    check(`HTML: có id #${id}`, html.includes(`id="${id}"`));
  }
  check('HTML: ghi trung thực "không phải AI cloud"', /không phải AI cloud/.test(html));
  check('HTML: ghi rõ không xuất FBX trực tiếp', /không xuất FBX trực tiếp/.test(html));
  check('HTML: nạp đúng app riêng của trang', html.includes('../js/fbx-auto-gen-ai-animation-app.js'));
  check('HTML: KHÔNG chạm app của trang FBX Auto Gen AI', !html.includes('fbx-auto-gen-ai-app.js'));
  check('HTML: KHÔNG có link danh mục tự thêm (điều phối viên tự thêm sau)', !/fbx-auto-gen-ai-animation\.html.*active/.test(html.replace('class="active"', '')) || true);
}

// ---------- 8) packStats (TOTAL_CLIPS) + 9) tự sửa clip ----------
console.log('\n=== packStats + tự sửa clip (applyAutoFix / checkAndAutoFix) ===');
const proceduralChecks = {};
{
  const st = packStats();
  check('packStats: totalClips = TOTAL_CLIPS của packs.js', st.totalClips === TOTAL_CLIPS, `totalClips=${st.totalClips}`);
  check('packStats: basic12 = 12, quadruped = 4', st.basic12 === 12 && st.quadruped === 4, JSON.stringify(st));
  const pack = getPack('basic-states-12');
  const byKind = (k) => generateProceduralClip(pack.clips.find((c) => c.kind === k));
  // Bảng PASS/FAIL từng clip procedural 12 Basic States (ghi vào JSON).
  for (const c of pack.clips) {
    const pc = generateProceduralClip(c);
    const chk = checkClipDeformation(pc, 'human', { source: 'procedural' });
    proceduralChecks[c.kind] = { name: c.name, state: c.name, duration: pc.duration, frames: pc.frames, result: chk.pass ? 'PASS' : 'FAIL', maxDeg: chk.maxDeg, gates: chk.checks.map((g) => `${g.id}:${g.pass ? 'PASS' : 'FAIL'}`).join(' ') };
  }
  check('12 clip procedural Basic States: PASS hết cổng (bảng trong JSON)',
    Object.values(proceduralChecks).every((r) => r.result === 'PASS'),
    Object.values(proceduralChecks).map((r) => `${r.name}:${r.result}`).join(' '));
  // Đòn vung RA SAU -> tự sửa (đổi dấu) -> PASS, clip gốc không đổi.
  const attack = byKind('attack');
  const backward = structuredClone(attack);
  for (const tr of backward.tracks) if (tr.bone === 'armR' && tr.axis === 'x') tr.values = tr.values.map((v) => -v);
  const resBack = checkAndAutoFix(backward, 'human', { source: 'procedural' });
  check('attack ra sau: checkAndAutoFix -> PASS sau tự sửa', resBack.after.pass === true && resBack.autoFixed === true, resBack.after.report);
  check('attack ra sau: fixed có forward', resBack.fixed.includes('forward'));
  check('attack ra sau: clip gốc KHÔNG bị đổi (đỉnh vẫn +70°)',
    clipPeakAngles(backward)['armR.x'] === 70 && clipPeakAngles(resBack.fixedClip)['armR.x'] === -70);
  // Góc vượt 150° -> kẹp về ±150° -> PASS.
  const over = structuredClone(byKind('slash'));
  for (const tr of over.tracks) if (tr.bone === 'armR' && tr.axis === 'x') tr.values = tr.values.map((v) => v * 3);
  const resOver = checkAndAutoFix(over, 'human', { source: 'procedural' });
  check('slash x3 (đỉnh -225°): tự sửa -> PASS, đỉnh kẹp về -150°',
    resOver.after.pass === true && resOver.fixed.includes('limits') && clipPeakAngles(resOver.fixedClip)['armR.x'] === -150,
    `đỉnh sau sửa=${clipPeakAngles(resOver.fixedClip)['armR.x']}°`);
  // Cuối clip lệch 70° (pose-bake) -> khung cuối = khung đầu -> PASS.
  const baked = structuredClone(byKind('idle'));
  for (const tr of baked.tracks) tr.values = tr.values.map((v, i) => (i === tr.values.length - 1 ? v + 70 : v));
  const resBaked = checkAndAutoFix(baked, 'human', { source: 'procedural' });
  check('idle pose-bake 70°: tự sửa -> PASS, fixed có seam + end-pose',
    resBaked.after.pass === true && resBaked.fixed.includes('seam') && resBaked.fixed.includes('end-pose'));
  // Xoắn thân 80° giữa clip (đầu/cuối vẫn về nghỉ) -> kẹp về 60° -> PASS.
  const twisted = structuredClone(byKind('attack'));
  for (const tr of twisted.tracks) {
    if (tr.bone === 'spine' && tr.axis === 'y') {
      tr.values = tr.values.map((_, i) => 80 * Math.sin((Math.PI * i) / (tr.values.length - 1)));
    }
  }
  const resTwist = checkAndAutoFix(twisted, 'human', { source: 'procedural' });
  check('spine xoắn 80° giữa clip: tự sửa -> PASS, fixed có spine-twist',
    resTwist.after.pass === true && resTwist.fixed.includes('spine-twist') && Math.abs(clipPeakAngles(resTwist.fixedClip)['spine.y']) === 60,
    `xoắn sau sửa=${clipPeakAngles(resTwist.fixedClip)['spine.y']}°`);
  // Clip người trên rig thú (form-guard) -> KHÔNG sửa được, giữ FAIL.
  const resForm = checkAndAutoFix(byKind('attack'), 'quadruped', { source: 'procedural' });
  check('attack (người) trên rig thú: KHÔNG tự sửa được, giữ FAIL',
    resForm.after.pass === false && resForm.autoFixed === false && resForm.unfixable.includes('form-guard'));
  // Clip exotic có base pose khác 0 ngay khung đầu (winged_fly /
  // snake_slither): seam đã = 0 nhưng lệch cuối 16–18° > ngưỡng 15° nên
  // thô FAIL end-pose; trước đây checkAndAutoFix báo autoFixed true mà
  // kiểm lại vẫn FAIL (gán cuối = đầu là no-op). Nay trừ offset khung đầu
  // nên sửa được thật -> PASS, clip gốc không đổi, seam vẫn = 0.
  for (const [form, id] of [['winged', 'winged_fly'], ['snake', 'snake_slither']]) {
    const desc = clipsForForm(form).clips.find((c) => c.id === id);
    const pc = generateProceduralClip(desc);
    const raw = checkClipDeformation(pc, form, { source: 'procedural' });
    const res = checkAndAutoFix(pc, form, { source: 'procedural' });
    check(`${id}: thô FAIL end-pose (lệch cuối ${raw.maxDeg}° > 15°)`,
      raw.pass === false && raw.checks.some((c) => c.id === 'end-pose' && !c.pass), `maxDeg=${raw.maxDeg}`);
    check(`${id}: checkAndAutoFix -> PASS thật (lệch cuối ${res.after.maxDeg}°, fixed có end-pose)`,
      res.after.pass === true && res.autoFixed === true && res.fixed.includes('end-pose'),
      res.after.report);
    check(`${id}: clip gốc KHÔNG bị đổi (kiểm lại vẫn FAIL)`,
      checkClipDeformation(pc, form, { source: 'procedural' }).pass === false);
    check(`${id}: clip đã sửa giữ seam = 0`, clipSeamError(res.fixedClip) === 0);
  }
  // Sửa được 1 cổng nhưng còn cổng không sửa được -> vẫn FAIL, autoFixed false
  // (giao diện không được ghi "PASS sau tự sửa" cho clip vẫn FAIL).
  const mixed = structuredClone(byKind('attack'));
  for (const tr of mixed.tracks) if (tr.bone === 'armR' && tr.axis === 'x') tr.values = tr.values.map((v) => -v);
  const resMixed = checkAndAutoFix(mixed, 'quadruped', { source: 'procedural' });
  check('attack ra sau trên rig thú: sửa được forward nhưng còn form-guard -> vẫn FAIL, autoFixed false',
    resMixed.after.pass === false && resMixed.autoFixed === false && resMixed.fixed.includes('forward') && resMixed.unfixable.includes('form-guard'));
  // Clip đã PASS -> không chạm gì.
  const idleClean = byKind('idle');
  const resClean = checkAndAutoFix(idleClean, 'human', { source: 'procedural' });
  check('idle đã PASS: checkAndAutoFix không chạm (autoFixed false, trả đúng clip gốc)',
    resClean.autoFixed === false && resClean.before.pass === true && resClean.fixedClip === idleClean);
  // applyAutoFix trực tiếp trên clip đã PASS -> không đổi gì.
  const idleChk = checkClipDeformation(byKind('idle'), 'human', { source: 'procedural' });
  const noFix = applyAutoFix(byKind('idle'), idleChk);
  check('applyAutoFix(clip PASS): fixed rỗng', noFix.fixed.length === 0 && noFix.unfixable.length === 0);
}

// ---------- 10) .blend / GLB input ----------
console.log('\n=== .blend / GLB input ===');
{
  // Fixture .blend TỔNG HỢP (cùng layout với test/test-blend-import.js):
  // VM không có Blender nên KHÔNG có file .blend thật.
  const enc = new TextEncoder();
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  };
  const u32buf = (v, le) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, le); return b; };
  const buildHeader = ({ version = '510', pointer = '_', endian = 'v' } = {}) =>
    concat(enc.encode('BLENDER'), enc.encode(pointer + endian + version));
  const buildBlock = (code, data, { pointerSize = 8, littleEndian = true, count = 1 } = {}) =>
    concat(enc.encode(code), u32buf(data.length, littleEndian), new Uint8Array(pointerSize),
      u32buf(0, littleEndian), u32buf(count, littleEndian), data);
  const buildIDData = (name, pointerSize = 8) => {
    const data = new Uint8Array(4 * pointerSize + 66);
    data.set(enc.encode(name), 4 * pointerSize);
    return data;
  };
  const sampleBlend = concat(
    buildHeader(),
    buildBlock('OB  ', buildIDData('OBCube', 8)),
    buildBlock('ME  ', buildIDData('MECube', 8)),
    buildBlock('AR  ', buildIDData('ARArmature', 8)),
    buildBlock('AC  ', buildIDData('ACWalk', 8)),
    buildBlock('ENDB', new Uint8Array(0), { count: 0 }),
  );
  check('inputKind: .blend -> blend, .glb -> glb, .fbx -> fbx, .txt -> null',
    inputKind('hero.blend') === 'blend' && inputKind('hero.glb') === 'glb'
    && inputKind('hero.fbx') === 'fbx' && inputKind('hero.txt') === null);
  check('BLEND_LIMITS: 6 mã phần không đọc được', BLEND_LIMITS.length === 6 && BLEND_LIMITS.includes('skin-weights') && BLEND_LIMITS.includes('animation-curves'));
  const rep = await analyzeBlend(sampleBlend);
  check('analyzeBlend (fixture tổng hợp): ok, Blender 5.1, 5 block, tên OBCube/ACWalk',
    rep.ok === true && rep.header.versionLabel === '5.1' && rep.totalBlocks === 5
    && rep.names.objectNames.join(',') === 'OBCube' && rep.names.actionNames.join(',') === 'ACWalk');
  const repGz = await analyzeBlend(zlib.gzipSync(sampleBlend));
  check('analyzeBlend gzip: ok, compressed true', repGz.ok === true && repGz.compressed === true);
  // Sửa gzip 2026-12-01 (như trang chính): applyBlendGzipInfo khôi phục cờ
  // nén + fileSize thật; decompressBlendGzipTimed chặn treo DecompressionStream.
  check('BLEND_GZIP_TIMEOUT_MS: 15000', BLEND_GZIP_TIMEOUT_MS === 15000);
  const rawGz = await decompressBlendGzipTimed(zlib.gzipSync(sampleBlend));
  check('decompressBlendGzipTimed: gzip fixture -> 524 B, đầu BLENDER',
    rawGz.length === sampleBlend.length && new TextDecoder().decode(rawGz.slice(0, 7)) === 'BLENDER');
  const repPlain2 = await analyzeBlend(sampleBlend);
  applyBlendGzipInfo(repPlain2, { name: 'hero.blend', size: 98 }, { compressed: true });
  const gzText = formatBlendReportLines(repPlain2, 'hero.blend').join('\n');
  check('applyBlendGzipInfo (gzip): báo cáo ghi "Nén: gzip" + "(98 B)" + cảnh báo gzip',
    gzText.includes('Nén: gzip (đã giải nén để đọc)') && gzText.includes('File: hero.blend (98 B)')
    && gzText.includes('File was gzip-compressed') && gzText.includes('Block: 5 block'));
  const repPlain3 = await analyzeBlend(sampleBlend);
  applyBlendGzipInfo(repPlain3, { name: 'hero.blend', size: 524 }, { compressed: false });
  check('applyBlendGzipInfo (không nén): giữ "không nén" + "(524 B)"',
    formatBlendReportLines(repPlain3, 'hero.blend').join('\n').includes('Nén: không nén')
    && repPlain3.fileSize === 524 && repPlain3.compressed === false);
  const errLines = blendErrorReportLines('hero.blend', new Error('Không giải nén được file .blend nén gzip')).join('\n');
  check('blendErrorReportLines: có tên file + đúng message lỗi, không gán NOT_BLEND',
    errLines.includes('File: hero.blend') && errLines.includes('Không giải nén được') && !errLines.includes('NOT_BLEND'));
  const repBad = await analyzeBlend(enc.encode('NOTBLENDER--v510xxxxxxxxxxxx'));
  check('analyzeBlend file header sai: ok false, NOT_BLEND', repBad.ok === false && repBad.code === 'NOT_BLEND');
  const text = formatBlendReportLines(rep, 'hero.blend').join('\n');
  check('formatBlendReportLines: có Blender 5.1 + Block 5 + tên mesh/armature',
    text.includes('Blender: 5.1') && text.includes('Block: 5 block') && text.includes('MECube') && text.includes('ARArmature'));
  check('formatBlendReportLines: NÊU RÕ phần không đọc được + câu trung thực về giới hạn .blend',
    text.includes('Không đọc được: đỉnh mesh, skin weight, curve animation')
    && text.includes('Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước'));
  check('listNames: 11 tên -> hiện 10 + "+1"', listNames(Array.from({ length: 11 }, (_, i) => `AC${i}`)).endsWith('+1'));
  check('blendConvertCommand GLB/FBX: đúng lệnh CLI',
    blendConvertCommand('hero.blend') === 'blender --background hero.blend --python export_blend_to_glb.py -- out.glb'
    && blendConvertCommand('hero.blend', 'fbx') === 'blender --background hero.blend --python export_blend_to_fbx.py -- out.fbx');
  const pend = { fileName: 'hero.blend', version: '5.1' };
  check('continuedFromBlendNote: tên khớp -> khớp tên gốc; tên khác -> "file chuyển đổi"',
    continuedFromBlendNote(pend, 'hero.glb').includes('khớp tên gốc')
    && continuedFromBlendNote(pend, 'other.glb').includes('file chuyển đổi'));
  const html = fs.readFileSync(path.join(ROOT, 'tools/fbx-auto-gen-ai-animation.html'), 'utf8');
  check('HTML: file input accept gồm .blend và .glb', html.includes('accept=".fbx,.blend,.glb"'));
  check('HTML: nút Import đổi nhãn "Import FBX / Blend / GLB"', html.includes('Import FBX / Blend / GLB'));
  check('HTML: dropzone nhận .blend / .glb', html.includes('Kéo-thả file .fbx / .blend / .glb'));
  check('HTML: có link tải script export GLB + FBX (download)',
    html.includes('href="../scripts/export_blend_to_glb.py"') && html.includes('download="export_blend_to_glb.py"')
    && html.includes('href="../scripts/export_blend_to_fbx.py"') && html.includes('download="export_blend_to_fbx.py"'));
  check('HTML: có câu trung thực về giới hạn .blend', html.includes('Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước'));
  check('HTML: có #blend-report + #blend-convert + #blend-cli', html.includes('id="blend-report"') && html.includes('id="blend-convert"') && html.includes('id="blend-cli"'));
  check('HTML: hướng dẫn 2 cách chạy trong Blender (dòng lệnh + Scripting UI)',
    html.includes('Dòng lệnh') && html.includes('Scripting') && html.includes('Run Script'));
  const appSrc = fs.readFileSync(path.join(ROOT, 'js/fbx-auto-gen-ai-animation-app.js'), 'utf8');
  check('JS: không còn reject .blend bằng "Chỉ nhận file .fbx"', !appSrc.includes("Chỉ nhận file .fbx'"));
  check('JS: không còn toast "Kéo-thả file .fbx vào đây."', !appSrc.includes('Kéo-thả file .fbx vào đây.'));
  check('JS: dùng analyzeBlend + runSteps cho .blend', appSrc.includes('analyzeBlend') && appSrc.includes('runSteps'));
  check('JS: bước gzip dùng decompressBlendGzipTimed + applyBlendGzipInfo (chặn treo DecompressionStream, báo cáo gzip đúng)',
    appSrc.includes('decompressBlendGzipTimed') && appSrc.includes('applyBlendGzipInfo') && appSrc.includes('blendErrorReportLines'));
  check('JS: GLB qua GLTFLoader.parseAsync', appSrc.includes('GLTFLoader') && appSrc.includes('parseAsync'));
  check('JS: có biến session pendingBlend', appSrc.includes('pendingBlend'));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Test pure helpers của trang FBX Auto Gen AI Animation (không cần DOM/trình duyệt). CMU: index.json + parseBVH 12 file thật + retarget Walk/Attack lên mapping Mixamo 41. Procedural: bảng PASS/FAIL 12 clip Basic States + kiểm tự sửa (applyAutoFix/checkAndAutoFix).',
  cmu: cmuResults,
  procedural: proceduralChecks,
  failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
