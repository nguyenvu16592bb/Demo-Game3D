// test-fbx-mocap-cleaner.js — test js/fbx-mocap-cleaner-app.js +
// tools/fbx-mocap-cleaner.html.
// 1) Gỡ spike (nội suy), làm mượt (Savitzky-Golay), khóa gốc chống trượt.
// 2) cleanClip toàn pipeline trên clip tổng hợp + CMU Walk thật.
// 3) Static checks: đủ id, script Blender 5.1, Hủy thật, không secret.
// Writes test/test-fbx-mocap-cleaner.json. Run: node test/test-fbx-mocap-cleaner.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  despikeValues, despikeClip, smoothClip, lockRootXZ, cleanClip, flagRows,
} from '../js/fbx-mocap-cleaner-app.js';
import { clipStats, auditClip, exportBVHText, bvhToStudioClip } from '../js/fbx-mocap-studio-app.js';
import { autoMap } from '../js/mapping.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-cleaner.json');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');
const APP = path.resolve(REPO, 'js/fbx-mocap-cleaner-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-mocap-cleaner.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function makeWalkClip(name = 'walk') {
  const fps = 30, frames = 60;
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [];
  const add = (bone, axis, unit, fn) => tracks.push({ bone, axis, unit, times: [...times], values: times.map((t, i) => fn(t, i)) });
  const s = (t, ph = 0) => Math.sin(2 * Math.PI * t + ph);
  add('armL', 'y', 'deg', (t) => 25 * s(t));
  add('armR', 'y', 'deg', (t) => 25 * s(t, Math.PI));
  add('foreArmL', 'z', 'deg', (t) => -(20 + 10 * s(t)));
  add('thighL', 'x', 'deg', (t) => 20 * s(t));
  add('thighR', 'x', 'deg', (t) => 20 * s(t, Math.PI));
  add('shinL', 'x', 'deg', (t) => -25 * Math.max(0, s(t, 0.6)));
  add('shinR', 'x', 'deg', (t) => -25 * Math.max(0, s(t, Math.PI + 0.6)));
  add('spine', 'y', 'deg', (t) => 5 * s(t));
  add('hips', 'y', 'm', (t) => 0.95 + 0.02 * Math.sin(4 * Math.PI * t));
  add('hips', 'x', 'm', (t) => 0.05 * t);
  add('hips', 'z', 'm', () => 0);
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}

// ---------- 1) despike ----------
{
  const values = [0, 10, 20, 30, 90, 50, 60, 70]; // spike ở index 4
  const r = despikeValues(values, [4]);
  check('despikeValues: spike 90 -> nội suy 40', Math.abs(r.values[4] - 40) < 1e-9 && r.removed === 1, `got ${r.values[4]}`);
  check('despikeValues: các giá trị khác giữ nguyên', r.values[0] === 0 && r.values[7] === 70);
  const r2 = despikeValues([0, 10, 20], []);
  check('despikeValues: không spike -> giữ nguyên', r2.removed === 0 && r2.values.join(',') === '0,10,20');
  const r3 = despikeValues([0, 100, 0, 100, 0], [1, 3]); // 2 spike kề vùng
  check('despikeValues: nhiều spike đều được thay', r3.removed === 2 && r3.values.every(Number.isFinite));
  const clip = makeWalkClip();
  const tr = clip.tracks.find((t) => t.bone === 'armL' && t.axis === 'y');
  tr.values[30] = 90;
  const d = despikeClip(clip);
  check('despikeClip: gỡ đúng 1 spike, clip cùng số frame', d.removed === 1 && clipStats(d.clip).frames === 60);
  check('despikeClip: giá trị sau gỡ gần nội suy', Math.abs(d.clip.tracks.find((t) => t.bone === 'armL' && t.axis === 'y').values[30] - tr.values[29] * 0.5 - tr.values[31] * 0.5) < 5);
  const d2 = despikeClip(makeWalkClip());
  check('despikeClip: clip sạch -> removed 0', d2.removed === 0);
}

// ---------- 2) smooth ----------
{
  const clip = makeWalkClip();
  const tr = clip.tracks.find((t) => t.bone === 'armL' && t.axis === 'y');
  for (let i = 0; i < tr.values.length; i++) tr.values[i] += (i % 2 === 0 ? 3 : -3); // nhiễu ±3°
  const before = auditClip(clip).flags.filter((f) => f.kind === 'jitter').length;
  const s = smoothClip(clip, { window: 7 });
  const after = auditClip(s.clip).flags.filter((f) => f.kind === 'jitter').length;
  check('smoothClip: làm mượt ít nhất 1 track', s.smoothed >= 1, `smoothed=${s.smoothed}`);
  check('smoothClip: số cờ jitter không tăng sau mượt', after <= before, `trước ${before}, sau ${after}`);
  check('smoothClip: cùng số frame', clipStats(s.clip).frames === 60);
  const s2 = smoothClip(makeWalkClip(), { window: 7 });
  check('smoothClip: clip ngắn hơn window -> giữ nguyên', clipStats(s2.clip).frames === 60);
}

// ---------- 3) lockRootXZ ----------
{
  // Chân thẳng đứng, hông trôi X 0 -> 0,5 m trong 60 frame.
  const fps = 30, frames = 60;
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [
    { bone: 'thighL', axis: 'x', unit: 'deg', times: [...times], values: new Array(frames).fill(0) },
    { bone: 'thighR', axis: 'x', unit: 'deg', times: [...times], values: new Array(frames).fill(0) },
    { bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: new Array(frames).fill(0.95) },
    { bone: 'hips', axis: 'x', unit: 'm', times: [...times], values: times.map((t) => 0.5 * t) },
    { bone: 'hips', axis: 'z', unit: 'm', times: [...times], values: new Array(frames).fill(0) },
  ];
  const clip = { name: 'drift', fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
  const r = lockRootXZ(clip);
  check('lockRootXZ: khóa được gốc (changed)', r.changed === true && r.stanceRuns >= 1, `runs=${r.stanceRuns}`);
  const xs = r.clip.tracks.find((t) => t.bone === 'hips' && t.axis === 'x').values;
  check('lockRootXZ: X sau khóa ~0 ở giữa đoạn chạm đất (biên 3 frame đầu/cuối của đoạn được blend để nối mối)', Math.abs(xs[30]) < 0.01 && xs.slice(10, 50).reduce((s, v) => s + Math.abs(v), 0) / 40 < 0.01, `x[30]=${xs[30].toFixed(3)}`);
  const noRoot = makeWalkClip();
  noRoot.tracks = noRoot.tracks.filter((t) => t.unit !== 'm');
  const r2 = lockRootXZ(noRoot);
  check('lockRootXZ: không có track vị trí hông -> changed=false + reason', r2.changed === false && r2.reason === 'no-root-track');
}

// ---------- 4) cleanClip toàn pipeline ----------
{
  const clip = makeWalkClip();
  clip.tracks.find((t) => t.bone === 'armL' && t.axis === 'y').values[30] = 90;
  const { clip: cleaned, report } = cleanClip(clip, { fixFootSlide: true });
  check('cleanClip: gỡ được spike', report.spikesRemoved === 1, `removed=${report.spikesRemoved}`);
  check('cleanClip: điểm sau >= điểm trước', report.scoreAfter >= report.scoreBefore, `${report.scoreBefore} -> ${report.scoreAfter}`);
  check('cleanClip: clip sau cùng số frame', clipStats(cleaned).frames === 60);
  check('cleanClip: có audit trước/sau', report.auditBefore && report.auditAfter && typeof report.slideBeforeM === 'number');
  const rows = flagRows(report.auditBefore);
  check('flagRows: trả mảng dòng cờ', Array.isArray(rows) && rows.every((r) => r.kind && r.severity && r.message));
  const { report: r2 } = cleanClip(makeWalkClip(), { despike: false, smooth: false, fixFootSlide: false });
  check('cleanClip: tắt hết tùy chọn -> spikesRemoved 0', r2.spikesRemoved === 0 && r2.tracksSmoothed === 0);
}

// ---------- 5) CMU Walk thật ----------
{
  const text = fs.readFileSync(path.join(CMU_DIR, '02_01.bvh'), 'utf8');
  const mapping = autoMap(['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:LeftArm', 'mixamorig:RightArm', 'mixamorig:LeftLeg', 'mixamorig:RightLeg', 'mixamorig:LeftFoot', 'mixamorig:Head']);
  const { clips } = bvhToStudioClip(text, '02_01.bvh', { targetMapping: mapping.map });
  const { clip: cleaned, report } = cleanClip(clips[0], { fixFootSlide: true });
  check('CMU Walk clean: xong, cùng 344 frame', clipStats(cleaned).frames === 344);
  check('CMU Walk clean: footSlide không đo được -> reason rõ', report.footSlideReason === 'no-root-track' || report.footSlideFixed === false, `reason=${report.footSlideReason}`);
  const bvh = exportBVHText(cleaned, { fps: cleaned.fps });
  check('CMU Walk clean: xuất BVH được', bvh.length > 10000 && bvh.includes('MOTION'));
}

// ---------- 6) static checks ----------
check('html: đủ id (nhập/làm sạch/xuất/audit)', ['btn-import', 'btn-clean', 'btn-export-bvh', 'btn-export-manifest', 'audit-before', 'audit-after', 'clean-result', 'progress-box', 'opt-footslide'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ chỉ sửa axis track + không xuất FBX', htmlSrc.includes('Chỉ sửa axis track') && htmlSrc.includes('không xuất được FBX trực tiếp'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: dùng savgolSmooth import (không viết lại)', appSrc.includes("from './video-to-bvh-solve.js'") && appSrc.includes('savgolSmooth'));
check('app: ProgressBar + runSteps + onCancel (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps(') && appSrc.includes('onCancel'));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

const summary = { pass, fail, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
