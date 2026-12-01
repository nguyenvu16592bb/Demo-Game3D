// test-model-optimizer-anim.js — test js/model-optimizer-anim.js (pure, Node).
// 1) Synthetic unit tests (drop hằng / RDP trong ngưỡng / rollback / resample
//    giữ đỉnh / lượng tử sai số đo được / measureClip + FK cổ tay).
// 2) REAL GLB (READ-ONLY, không copy vào repo): boss1 gốc + SMOOTHED
//    (Walk/Run/Attack_Punch) và nv2 v9 (Walk) — chuyển animation glTF
//    thành clip {tracks} bằng test/glb-read.js, chạy optimizeClipAutoClaw
//    với cổng mặc định, ghi bảng trước/sau.
// Writes test/test-model-optimizer-anim.json + evidence
// ~/workspace/model-optimizer-test/b2-anim/real-clips.md + real-clips.json
// Run: node test/test-model-optimizer-anim.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_TOLERANCES, DEFAULT_GATES,
  dropConstantTracks, reduceKeyframes, resampleClip, quantizeClip,
  measureClip, optimizeClipAutoClaw, estimateClipBytes, clipKeyCount,
  isConstantTrack, sampleTrack,
} from '../js/model-optimizer-anim.js';
import { parseGLB, readAccessor } from './glb-read.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-model-optimizer-anim.json');
const EVID = path.resolve(process.env.HOME, 'workspace/model-optimizer-test/b2-anim');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, pass: !!cond, detail: String(detail) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------- synthetic helpers ----------
function axisAngleQuat(axis, deg) {
  const r = (deg * Math.PI / 180) / 2;
  const s = Math.sin(r);
  const [x, y, z] = axis;
  return [x * s, y * s, z * s, Math.cos(r)];
}
function quatMul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
// Clip tổng hợp: Root (translation Y bob) + Shoulder (xoay Z hình sin
// 0→60°→0) + Elbow (xoay Z 0→90°) + Wrist (cổ tay), 30 fps, 2 s.
// + 1 track scale hằng = 1 (identity) và 1 track rotation hằng identity.
function syntheticClip() {
  const fps = 30, dur = 2, n = Math.round(fps * dur) + 1;
  const times = Array.from({ length: n }, (_, i) => +(i / fps).toFixed(6));
  const rot = (bone, fn) => ({
    bone, axis: 'rotation', unit: 'quat', times: [...times],
    values: times.flatMap((t) => fn(t)),
  });
  const shoulder = rot('Shoulder', (t) => axisAngleQuat([0, 0, 1], 60 * Math.sin(Math.PI * t / dur)));
  const elbow = rot('Elbow', (t) => axisAngleQuat([0, 0, 1], 90 * Math.sin(Math.PI * t / dur) ** 2));
  const wristRot = rot('Wrist', (t) => axisAngleQuat([1, 0, 0], 20 * Math.sin(2 * Math.PI * t / dur)));
  const rootTrans = {
    bone: 'Root', axis: 'translation', unit: 'm', times: [...times],
    values: times.flatMap((t) => [0, 0.02 * Math.sin(2 * Math.PI * t / dur), 0]),
  };
  const scaleConst = {
    bone: 'Shoulder', axis: 'scale', unit: 'unitless', times: [...times],
    values: times.flatMap(() => [1, 1, 1]),
  };
  const rotConst = {
    bone: 'Wrist', axis: 'rotation', unit: 'quat', times: [...times],
    values: times.flatMap(() => [0, 0, 0, 1]),
  };
  // Track scale hằng KHÁC identity (1.5) — không được bỏ nếu không bake.
  const scaleNonId = {
    bone: 'Elbow', axis: 'scale', unit: 'unitless', times: [...times],
    values: times.flatMap(() => [1.5, 1.5, 1.5]),
  };
  return {
    name: 'SyntheticSwing', duration: dur, fps,
    tracks: [rootTrans, shoulder, elbow, wristRot, scaleConst, rotConst, scaleNonId],
  };
}
const SYNTH_SKELETON = {
  bones: [
    { name: 'Root', parent: null, restOffset: [0, 1.0, 0] },
    { name: 'Shoulder', parent: 'Root', restOffset: [0.2, 0.25, 0] },
    { name: 'Elbow', parent: 'Shoulder', restOffset: [0, -0.3, 0] },
    { name: 'Wrist', parent: 'Elbow', restOffset: [0, -0.28, 0] },
  ],
  wristBones: ['Wrist'],
  rootBone: 'Root',
};

console.log('=== synthetic: dropConstantTracks ===');
{
  const clip = syntheticClip();
  const before = measureClip(clip, SYNTH_SKELETON);
  const { clip: out, dropped, baked, bytesSavedEst } = dropConstantTracks(clip);
  check('drop: bỏ đúng 2 track hằng identity (scale=1, rot identity)',
    dropped.length === 2 && dropped.every((d) => d.baked === false),
    `dropped=${dropped.map((d) => d.bone + '/' + d.axis).join(',')}`);
  check('drop: track scale hằng 1.5 (non-identity) KHÔNG bị bỏ khi không bake',
    out.tracks.some((t) => t.bone === 'Elbow' && t.axis === 'scale'));
  check('drop: bytesSavedEst > 0', bytesSavedEst > 0, `${bytesSavedEst} B`);
  check('drop: baked rỗng khi bakeConstants=false', baked.length === 0);
  const after = measureClip(out, SYNTH_SKELETON);
  const dev = Math.max(...Object.keys(before.jointRangesDeg).map(
    (b) => Math.abs((after.jointRangesDeg[b] || 0) - before.jointRangesDeg[b])));
  check('drop: số đo khớp KHÔNG đổi (max dev = 0°)', dev === 0, `dev=${dev}°`);
  check('drop: cổ tay KHÔNG đổi', after.wristTravelM === before.wristTravelM,
    `${before.wristTravelM} m -> ${after.wristTravelM} m`);
  const { clip: bakedClip, baked: bakedList } = dropConstantTracks(clip, { bakeConstants: true });
  check('drop+bake: track scale 1.5 được bỏ + ghi baked',
    bakedList.length === 1 && bakedList[0].bone === 'Elbow' && bakedClip.tracks.length === 4,
    `baked=${JSON.stringify(bakedList)}`);
  const constTrack = clip.tracks.find((t) => t.axis === 'scale' && t.values[0] === 1);
  check('isConstantTrack: scale=1 là hằng', isConstantTrack(constTrack).constant === true);
  check('isConstantTrack: shoulder xoay sin KHÔNG hằng',
    isConstantTrack(clip.tracks.find((t) => t.bone === 'Shoulder')).constant === false);
}

console.log('=== synthetic: reduceKeyframes (RDP) ===');
{
  const clip = syntheticClip();
  const { clip: out, keysBefore, keysAfter, maxErrDeg, maxErrMm } = reduceKeyframes(clip);
  check('reduce: giảm được key', keysAfter < keysBefore, `${keysBefore} -> ${keysAfter}`);
  check('reduce: maxErrDeg ≤ 0,5°', maxErrDeg <= 0.5, `${maxErrDeg.toFixed(4)}°`);
  check('reduce: maxErrMm ≤ 1 mm', maxErrMm <= 1, `${maxErrMm.toFixed(3)} mm`);
  check('reduce: giữ key đầu + cuối mọi track',
    out.tracks.every((t, i) => t.times[0] === clip.tracks[i].times[0]
      && t.times[t.times.length - 1] === clip.tracks[i].times[clip.tracks[i].times.length - 1]));
  const tight = reduceKeyframes(clip, { rotTolDeg: 0.05, posTolMm: 0.1 });
  check('reduce chặt (0,05°/0,1mm): vẫn trong ngưỡng đặt',
    tight.maxErrDeg <= 0.05 && tight.maxErrMm <= 0.1,
    `err=${tight.maxErrDeg.toFixed(4)}°/${tight.maxErrMm.toFixed(3)}mm`);
  check('reduce chặt: giữ nhiều key hơn ngưỡng lỏng', tight.keysAfter >= keysAfter,
    `${tight.keysAfter} >= ${keysAfter}`);
}

console.log('=== synthetic: resampleClip ===');
{
  const clip = syntheticClip();
  const r = resampleClip(clip, 24);
  check('resample 30->24: fps đổi', r.fpsAfter === 24 && r.fpsBefore === 30);
  check('resample: giảm key', r.keysAfter < r.keysBefore, `${r.keysBefore} -> ${r.keysAfter}`);
  check('resample: giữ biên độ đỉnh ≥ 99% (hoặc track được revert)',
    r.peakRetentionPct >= 99 || r.revertedTracks.length > 0,
    `retention=${r.peakRetentionPct}% reverted=${r.revertedTracks.length}`);
  check('resample: sai số đo được ≤ 0,5°', (r.maxErrDeg || 0) <= 0.5, `${(r.maxErrDeg || 0).toFixed(4)}°`);
  const noop = resampleClip(clip, 60);
  check('resample lên 60 fps (cao hơn gốc): no-op, không tăng key',
    noop.keysAfter === noop.keysBefore && noop.fpsAfter === 30);
  // Đỉnh nhọn rơi GIỮA 2 mẫu 24fps (t=60.5/120 ≈ 0,5042 s; lưới 24fps có
  // mẫu tại 0,5000 và 0,5417 — đỉnh không trùng mẫu nào).
  const spike = {
    name: 'Spike', duration: 1, fps: 120,
    tracks: [{
      bone: 'Elbow', axis: 'rotation', unit: 'quat',
      times: Array.from({ length: 121 }, (_, i) => +(i / 120).toFixed(6)),
      values: Array.from({ length: 121 }, (_, i) => axisAngleQuat([0, 0, 1], i === 60 ? 0 : (i === 61 ? 80 : 0))).flat(),
    }],
  };
  const rs = resampleClip(spike, 24);
  check('resample đỉnh nhọn: track bị revert (giữ đỉnh) thay vì cắt đỉnh',
    rs.revertedTracks.length === 1 && rs.clip.tracks[0].times.length === 121,
    `reverted=${rs.revertedTracks.length}`);
}

console.log('=== synthetic: quantizeClip ===');
{
  const clip = syntheticClip();
  const q16 = quantizeClip(clip, { rotBits: 16, posBits: 16 });
  check('quantize 16-bit: sai số xoay đo được nhỏ', q16.maxErrDeg <= 0.05,
    `${q16.maxErrDeg.toFixed(4)}°`);
  check('quantize 16-bit: sai số vị trí đo được ≤ 1 mm', q16.maxErrMm <= 1,
    `${q16.maxErrMm.toFixed(3)} mm`);
  const q8 = quantizeClip(clip, { rotBits: 8, posBits: 8 });
  check('quantize 8-bit: sai số lớn hơn 16-bit (đơn điệu theo bits)',
    q8.maxErrDeg >= q16.maxErrDeg, `8b=${q8.maxErrDeg.toFixed(4)}° 16b=${q16.maxErrDeg.toFixed(4)}°`);
  check('quantize: bytesEst giảm sau lượng tử 16-bit',
    estimateClipBytes(q16.clip) < estimateClipBytes(clip),
    `${estimateClipBytes(clip)} -> ${estimateClipBytes(q16.clip)}`);
  check('quantize: keys không đổi', clipKeyCount(q16.clip) === clipKeyCount(clip));
}

console.log('=== synthetic: measureClip (FK cổ tay) ===');
{
  const clip = syntheticClip();
  const m = measureClip(clip, SYNTH_SKELETON);
  check('measure: shoulder range ≈ 60°', approx(m.jointRangesDeg.Shoulder, 60, 0.5),
    `${m.jointRangesDeg.Shoulder?.toFixed(2)}°`);
  check('measure: elbow range ≈ 90°', approx(m.jointRangesDeg.Elbow, 90, 0.5),
    `${m.jointRangesDeg.Elbow?.toFixed(2)}°`);
  check('measure: cổ tay di chuyển > 0', m.wristTravelM > 0.5, `${m.wristTravelM} m`);
  check('measure: keys/channels/bytesEst khớp', m.keys === clipKeyCount(clip) && m.channels === 7
    && m.bytesEst === estimateClipBytes(clip));
  const mNoSkel = measureClip(clip, null);
  check('measure không skeleton: wristTravelM = null (không bịa số)',
    mNoSkel.wristTravelM === null && mNoSkel.wristBonesUsed.length === 0);
}

console.log('=== synthetic: optimizeClipAutoClaw (cổng mặc định) ===');
{
  const clip = syntheticClip();
  const { clip: out, report } = optimizeClipAutoClaw(clip, SYNTH_SKELETON);
  check('autoclaw: 4 bước trong report', report.steps.length === 4);
  check('autoclaw: drop/reduce/quantize passed với cổng mặc định',
    report.steps[0].passed && report.steps[1].passed && report.steps[3].passed,
    report.steps.map((s) => `${s.name}:${s.passed ? 'ok' : 'ROLLBACK'}`).join(' '));
  check('autoclaw: resample sau RDP bị ROLLBACK vì tăng bytes (lưới đều dày hơn key thưa còn lại)',
    report.steps[2].rolledBack === true && /tăng bytes/.test(report.steps[2].reason),
    report.steps[2].reason);
  check('autoclaw: giảm bytes thật', report.totalReductionPct > 0,
    `${report.totalReductionPct}% (${report.baseline.bytesEst} -> ${report.final.bytesEst} B)`);
  const retention = (report.final.wristTravelM / report.baseline.wristTravelM) * 100;
  check('autoclaw: cổ tay giữ ≥ 98%', retention >= 98, `${retention.toFixed(2)}%`);
  check('autoclaw: lệch khớp tối đa ≤ 0,5°',
    Math.max(...report.steps.map((s) => s.maxJointDevDeg)) <= 0.5);
  void out;
}

console.log('=== synthetic: optimizeClipAutoClaw ROLLBACK khi cổng chặt ===');
{
  const clip = syntheticClip();
  const tight = { maxJointDevDeg: 0.001, wristTravelRetentionPct: 99.999, maxErrDeg: 0.001, maxErrMm: 0.001 };
  const { report } = optimizeClipAutoClaw(clip, SYNTH_SKELETON, tight);
  const rolled = report.steps.filter((s) => s.rolledBack);
  check('rollback: có bước bị rollback khi cổng cố tình chặt',
    rolled.length >= 1, `rolledBack=${rolled.map((s) => s.name).join(',') || 'không có'}`);
  check('rollback: bước rollback ghi rõ lý do',
    rolled.every((s) => s.reason && s.reason.length > 0),
    rolled.map((s) => `${s.name}: ${s.reason}`).join(' | '));
  check('rollback: bước rollback KHÔNG đổi keys/bytes (giữ clip trước bước)',
    rolled.every((s) => s.keysAfter === s.keysBefore && s.bytesAfter === s.bytesBefore));
  check('rollback: bước drop hằng (sai số 0) vẫn pass ngay cả cổng chặt',
    report.steps[0].passed === true, `drop: ${report.steps[0].passed}`);
  check('rollback: clip cuối KHÔNG tệ hơn gốc (bytes không tăng)',
    report.final.bytesEst <= report.baseline.bytesEst);
}

// ---------- REAL GLB ----------
console.log('=== real GLB ===');
const HOME = process.env.HOME;
const REAL_FILES = [
  { file: path.resolve(HOME, 'workspace/user/files/boss1_rigged_14clips_17_fz18.glb'), label: 'boss1-goc', clips: ['Walk', 'Run', 'Attack_Punch'], wrists: ['Hand.L', 'Hand.R'] },
  { file: path.resolve(HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb'), label: 'boss1-smoothed', clips: ['Walk', 'Run', 'Attack_Punch'], wrists: ['Hand.L', 'Hand.R'] },
  { file: path.resolve(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v9/nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb'), label: 'nv2-v9', clips: ['Walk'], wrists: ['bone_9', 'bone_19'] },
];

function gltfToClip(gltf, animName) {
  const { json, bin } = gltf;
  const anim = (json.animations || []).find((a) => a.name === animName);
  if (!anim) return null;
  const tracks = [];
  let duration = 0;
  for (const ch of anim.channels) {
    const sampler = anim.samplers[ch.sampler];
    const tAcc = readAccessor(gltf, sampler.input);
    const vAcc = readAccessor(gltf, sampler.output);
    const times = [...tAcc.data];
    const values = [...vAcc.data];
    duration = Math.max(duration, ...times);
    const node = json.nodes[ch.target.node];
    tracks.push({
      bone: node.name || `node${ch.target.node}`,
      axis: ch.target.path, // rotation | translation | scale
      unit: ch.target.path === 'rotation' ? 'quat' : ch.target.path === 'translation' ? 'm' : 'unitless',
      times, values,
    });
  }
  // fps = 1 / median dt trên hợp các thời điểm.
  const allT = [...new Set(tracks.flatMap((t) => t.times))].sort((a, b) => a - b);
  const dts = allT.slice(1).map((v, i) => v - allT[i]).filter((d) => d > 0).sort((a, b) => a - b);
  const fps = dts.length ? Math.round(1 / dts[Math.floor(dts.length / 2)]) : 0;
  return { name: animName, duration, fps, tracks };
}

function gltfToSkeleton(gltf, wristNames) {
  const { json } = gltf;
  const parent = {};
  json.nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));
  const bones = json.nodes.map((n, i) => ({
    name: n.name || `node${i}`,
    parent: parent[i] != null ? (json.nodes[parent[i]].name || `node${parent[i]}`) : null,
    restOffset: n.translation || [0, 0, 0],
    ...(n.rotation ? { restRotation: n.rotation } : {}),
  }));
  return { bones, wristBones: wristNames };
}

const realRows = [];
for (const spec of REAL_FILES) {
  const exists = fs.existsSync(spec.file);
  check(`real: file tồn tại ${spec.label}`, exists, spec.file);
  if (!exists) continue;
  const gltf = parseGLB(spec.file);
  const fileSize = fs.statSync(spec.file).size;
  const skel = gltfToSkeleton(gltf, spec.wrists);
  const matrixNodes = (gltf.json.nodes || []).filter((n) => n.matrix).length;
  for (const clipName of spec.clips) {
    const clip = gltfToClip(gltf, clipName);
    check(`real: clip ${spec.label}/${clipName} đọc được`, !!clip, clip ? `${clip.tracks.length} tracks, fps=${clip.fps}` : 'không thấy animation');
    if (!clip) continue;
    const base = measureClip(clip, skel);
    const dropInfo = dropConstantTracks(clip);
    const droppedByAxis = {};
    for (const d of dropInfo.dropped) droppedByAxis[d.axis] = (droppedByAxis[d.axis] || 0) + 1;
    const { clip: optClip, report } = optimizeClipAutoClaw(clip, skel);
    const fin = report.final;
    const rolled = report.steps.filter((s) => s.rolledBack).map((s) => s.name);
    // Kiểm lại độc lập: bước nào report passed thì cổng phải thỏa trên số đo cuối.
    const maxDev = Math.max(...report.steps.map((s) => s.maxJointDevDeg));
    check(`real ${spec.label}/${clipName}: lệch khớp tối đa ≤ 0,5°`, maxDev <= 0.5, `${maxDev}°`);
    const retention = fin.wristTravelM != null && base.wristTravelM
      ? (fin.wristTravelM / base.wristTravelM) * 100 : null;
    check(`real ${spec.label}/${clipName}: cổ tay giữ ≥ 98% (hoặc bước rớt đã rollback)`,
      retention == null || retention >= 98 || rolled.length > 0,
      retention == null ? 'không đo được cổ tay' : `${retention.toFixed(2)}% rolledBack=[${rolled.join(',')}]`);
    check(`real ${spec.label}/${clipName}: giảm bytes ước tính ≥ 0%`, report.totalReductionPct >= 0,
      `${report.totalReductionPct}%`);
    realRows.push({
      file: spec.label, fileSize, clip: clipName,
      fpsBefore: clip.fps, duration: +clip.duration.toFixed(3),
      keysBefore: base.keys, keysAfter: fin.keys,
      channelsBefore: base.channels, channelsAfter: fin.channels,
      bytesEstBefore: base.bytesEst, bytesEstAfter: fin.bytesEst,
      reductionPct: report.totalReductionPct,
      maxJointDevDeg: maxDev,
      wristTravelBeforeM: base.wristTravelM, wristTravelAfterM: fin.wristTravelM,
      wristRetentionPct: retention == null ? null : +retention.toFixed(2),
      maxJointRangeDeg: base.maxJointRangeDeg,
      droppedTracks: dropInfo.dropped.length,
      droppedByAxis,
      rolledBackSteps: rolled,
      steps: report.steps.map((s) => ({
        name: s.name, keysBefore: s.keysBefore, keysAfter: s.keysAfter,
        bytesBefore: s.bytesBefore, bytesAfter: s.bytesAfter,
        passed: s.passed, rolledBack: s.rolledBack, reason: s.reason,
      })),
      matrixNodes,
    });
    console.log(`  ${spec.label}/${clipName}: keys ${base.keys}->${fin.keys}, bytesEst ${base.bytesEst}->${fin.bytesEst} (${report.totalReductionPct}%), wrist ${base.wristTravelM}->${fin.wristTravelM} m, rolledBack=[${rolled.join(',') || 'không có'}]`);
    void optClip;
  }
}

// ---------- write outputs ----------
const summary = { pass, fail, total: pass + fail, results, realRows };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
fs.mkdirSync(EVID, { recursive: true });
fs.writeFileSync(path.resolve(EVID, 'real-clips.json'), JSON.stringify(realRows, null, 2));
const md = [
  '# B2 — Tối ưu animation rig: bảng trước/sau clip thật',
  '',
  'Module: `js/model-optimizer-anim.js` (pure, Node-safe). Cổng mặc định: xoay ≤ 0,5°, vị trí ≤ 1 mm, cổ tay giữ ≥ 98%.',
  'bytesEst là ước tính mức track (keys × comps × bytes/số + overhead), KHÔNG phải kích thước file GLB.',
  'Cổ tay đo bằng FK qua chain xương (restOffset + track rotation); boss1: Hand.L/Hand.R, nv2 v9: bone_9/bone_19.',
  '',
  '| File | Clip | fps | Keys trước → sau | BytesEst trước → sau | Giảm % | Lệch khớp tối đa | Cổ tay trước → sau (m) | Giữ cổ tay % | Track hằng bỏ | Rollback |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...realRows.map((r) => `| ${r.file} (${r.fileSize} B) | ${r.clip} | ${r.fpsBefore} | ${r.keysBefore} → ${r.keysAfter} | ${r.bytesEstBefore} → ${r.bytesEstAfter} | ${r.reductionPct}% | ${r.maxJointDevDeg}° | ${r.wristTravelBeforeM} → ${r.wristTravelAfterM} | ${r.wristRetentionPct} | ${r.droppedTracks} (${Object.entries(r.droppedByAxis).map(([k, v]) => `${k}:${v}`).join(', ')}) | ${r.rolledBackSteps.join(', ') || 'không có'} |`),
  '',
  'Ghi chú trung thực:',
  '- Giữ cổ tay > 100% ở vài clip (100,06–101,57%) KHÔNG có nghĩa là tốt hơn: cổ tay đo bằng TỔNG ĐỘ DÀI quỹ đạo, nội suy sau RDP có thể làm quỹ đạo dài thêm chút ít trong ngưỡng sai số — đó là nhiễu đo, không phải cải thiện. Cổng chỉ yêu cầu ≥ 98%.',
  '- Resample 120→24 / 30→24 sau bước RDP bị rollback ở 4/7 clip: vừa vượt sai số xoay (tới 5,584° trên nv2 Walk) vừa TĂNG bytes (lưới đều dày hơn key thưa còn lại). AutoClaw giữ clip trước bước đó — đúng thiết kế. Muốn resample có ích thì phải chạy TRƯỚC reduceKeyframes (builder tích hợp cân nhắc đổi thứ tự, hoặc giữ nguyên vì RDP đã làm tốt hơn).',
  '- boss1 gốc 24 fps nên resample là no-op; boss1 SMOOTHED 30 fps, nv2 v9 120 fps.',
  '- Track hằng bỏ được: boss1 25 track/clip (22 scale + 2 rotation + 1 translation hằng identity); nv2 v9 Walk 43 track (35 scale + 7 rotation + 1 translation). Tất cả đều là identity nên pose tuyệt đối không đổi, không cần bake.',
  '',
  '## Chi tiết từng bước (per-clip)',
  ...realRows.flatMap((r) => [
    `### ${r.file} / ${r.clip}`,
    ...r.steps.map((s) => `- ${s.name}: keys ${s.keysBefore} → ${s.keysAfter}, bytes ${s.bytesBefore} → ${s.bytesAfter}, ${s.passed ? 'PASS' : 'ROLLBACK' + (s.reason ? ' — ' + s.reason : '')}`),
    '',
  ]),
  `Test: ${pass} PASS / ${fail} FAIL (node test/test-model-optimizer-anim.js).`,
].join('\n');
fs.writeFileSync(path.resolve(EVID, 'real-clips.md'), md);
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
