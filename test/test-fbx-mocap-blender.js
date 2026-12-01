// test-fbx-mocap-blender.js — test js/fbx-mocap-blender-app.js +
// tools/fbx-mocap-blender.html.
// API thật: blendWeightAt(frame, {framesA, fadeFrames, weight}),
// seamError(clip) -> {maxDeg, worst}, blendClips(...) -> {clip, outFrames,
// fade, seam}. Crossfade: trọng số w ramp 0->w trong cửa sổ, giữ w sau đó.
// 1) Resample về lưới fps chung, 2) trọng số crossfade, 3) lỗi mối nối,
// 4) blend crossfade, 5) blend layer, 6) 2 fps khác nhau, 7) static.
// Writes test/test-fbx-mocap-blender.json. Run: node test/test-fbx-mocap-blender.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resampleClipToFps, blendWeightAt, seamError, blendClips,
} from '../js/fbx-mocap-blender-app.js';
import { clipStats, auditClip } from '../js/fbx-mocap-studio-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-blender.json');
const APP = path.resolve(REPO, 'js/fbx-mocap-blender-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-mocap-blender.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function makeClip(name, fps, frames, fn) {
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [{ bone: 'armL', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => fn(t)) }];
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}
const walkA = makeClip('walkA', 30, 60, (t) => 25 * Math.sin(2 * Math.PI * t));
const idleB = makeClip('idleB', 30, 60, (t) => 5 * Math.sin(2 * Math.PI * t + 1));

// ---------- 1) resample ----------
{
  const r = resampleClipToFps(walkA, 60);
  check('resample 30->60fps: 119 frame', clipStats(r).frames === 119, `frames=${clipStats(r).frames}`);
  check('resample: giá trị giữ dạng sóng (f60 ~ sin)', Math.abs(r.tracks[0].values[30] - 25 * Math.sin(2 * Math.PI * 0.5)) < 1, `v=${r.tracks[0].values[30].toFixed(1)}`);
  const r2 = resampleClipToFps(makeClip('x', 24, 48, (t) => 10 * t), 30);
  check('resample 24->30fps: đúng frame', clipStats(r2).frames === Math.round(47 / 24 * 30) + 1, `frames=${clipStats(r2).frames}`);
  const r3 = resampleClipToFps(walkA, 30);
  check('resample cùng fps: giữ nguyên giá trị', r3.tracks[0].values.every((v, i) => v === walkA.tracks[0].values[i]));
}

// ---------- 2) trọng số crossfade (frame-based) ----------
// framesA=60, fade=10 -> cửa sổ 50..60, weight 0.5.
{
  check('blendWeightAt: trước cửa sổ = 0', blendWeightAt(0, { framesA: 60, fadeFrames: 10, weight: 0.5 }) === 0);
  check('blendWeightAt: giữa cửa sổ = weight/2', blendWeightAt(55, { framesA: 60, fadeFrames: 10, weight: 0.5 }) === 0.25);
  check('blendWeightAt: sau cửa sổ = weight', blendWeightAt(60, { framesA: 60, fadeFrames: 10, weight: 0.5 }) === 0.5);
  check('blendWeightAt: weight 0.8 thì ramp tới 0.8', blendWeightAt(70, { framesA: 60, fadeFrames: 10, weight: 0.8 }) === 0.8);
  check('blendWeightAt: fade 0 -> nhảy thẳng', blendWeightAt(59, { framesA: 60, fadeFrames: 0, weight: 0.5 }) === 0 && blendWeightAt(60, { framesA: 60, fadeFrames: 0, weight: 0.5 }) === 0.5);
}

// ---------- 3) lỗi mối nối (clip đơn: cuối vs đầu) ----------
{
  const a = makeClip('a', 30, 30, () => 10);
  check('seamError: clip hằng số -> maxDeg 0', seamError(a).maxDeg === 0);
  const c = makeClip('c', 30, 30, (t) => 10 + 30 * t); // 10 -> 10+30*(29/30)=39
  check('seamError: lệch cuối-đầu 29°', Math.abs(seamError(c).maxDeg - 29) < 0.01, `maxDeg=${seamError(c).maxDeg}`);
  const d = makeClip('d', 30, 30, (t) => 10 + 5 * t);
  check('seamError: lệch 4.83° + ghi track tệ nhất', Math.abs(seamError(d).maxDeg - 4.83) < 0.01 && seamError(d).worst === 'armL.y', JSON.stringify(seamError(d)));
  check('seamError: clip không track deg -> 0', seamError({ name: 'e', fps: 30, duration: 1, tracks: [] }).maxDeg === 0);
}

// ---------- 4) blend crossfade ----------
// blendClips trả {clip, outFrames, fade, seam}; weight 0.5: ww ramp 0->0.5.
{
  const out = blendClips(walkA, idleB, { weight: 0.5, crossfadeFrames: 10, mode: 'crossfade' });
  check('crossfade: trả {clip, outFrames, fade, seam}', out.clip && out.outFrames === 110 && out.fade === 10 && out.seam);
  check('crossfade: tổng frame = nA+nB-fade', clipStats(out.clip).frames === 60 + 60 - 10, `frames=${clipStats(out.clip).frames}`);
  check('crossfade: frame đầu = A', Math.abs(out.clip.tracks[0].values[0] - walkA.tracks[0].values[0]) < 1e-9);
  check('crossfade: frame cuối = 0.5*A_last + 0.5*B_last (w=0.5)', (() => {
    const n = clipStats(out.clip).frames;
    const expect = walkA.tracks[0].values[59] * 0.5 + idleB.tracks[0].values[59] * 0.5;
    return Math.abs(out.clip.tracks[0].values[n - 1] - expect) < 1e-9;
  })());
  check('crossfade: giữa cửa sổ fade ww=0.25', (() => {
    const i = 55; // cửa sổ 50..59, ww = (5/10)*0.5 = 0.25
    const expect = walkA.tracks[0].values[i] * 0.75 + idleB.tracks[0].values[i - 50] * 0.25;
    return Math.abs(out.clip.tracks[0].values[i] - expect) < 1e-9;
  })());
  check('crossfade: tên + mode ghi trong clip', out.clip.name.includes('walkA') && out.clip.name.includes('idleB') && out.clip.name.includes('crossfade'));
  const a = auditClip(out.clip);
  check('crossfade: audit được, score 0-100', a.score >= 0 && a.score <= 100, `score=${a.score}`);
  const full = blendClips(walkA, idleB, { weight: 1, crossfadeFrames: 10, mode: 'crossfade' });
  check('crossfade w=1: frame cuối = B', Math.abs(full.clip.tracks[0].values[clipStats(full.clip).frames - 1] - idleB.tracks[0].values[59]) < 1e-9);
  const out0 = blendClips(walkA, idleB, { weight: 0.5, crossfadeFrames: 0, mode: 'crossfade' });
  check('crossfade fade=0: tổng = nA+nB', clipStats(out0.clip).frames === 120);
}

// ---------- 5) blend layer ----------
{
  const out = blendClips(walkA, idleB, { weight: 0.5, mode: 'layer' });
  check('layer: dài bằng clip dài hơn', clipStats(out.clip).frames === 60);
  check('layer: frame 0 = A (delta B = 0 ở frame 0)', Math.abs(out.clip.tracks[0].values[0] - walkA.tracks[0].values[0]) < 1e-9);
  check('layer: giữa clip = A + w*(B-B0)', (() => {
    const i = 30;
    const b0 = idleB.tracks[0].values[0];
    const expect = walkA.tracks[0].values[i] + 0.5 * (idleB.tracks[0].values[i] - b0);
    return Math.abs(out.clip.tracks[0].values[i] - expect) < 1e-9;
  })());
  const outFull = blendClips(walkA, idleB, { weight: 1, mode: 'layer' });
  check('layer weight=1: biên độ lớn hơn A', Math.max(...outFull.clip.tracks[0].values.map(Math.abs)) > Math.max(...walkA.tracks[0].values.map(Math.abs)));
  check('layer: mode sai -> throw rõ', (() => { try { blendClips(walkA, idleB, { mode: 'nope' }); return false; } catch (e) { return /mode/i.test(e.message); } })());
  const short = makeClip('short', 30, 30, (t) => 5 * Math.sin(2 * Math.PI * t));
  const outShort = blendClips(walkA, short, { weight: 0.5, mode: 'layer' });
  check('layer A dài hơn B: dài bằng A, B hết thì delta giữ ở B cuối', clipStats(outShort.clip).frames === 60 && Math.abs(outShort.clip.tracks[0].values[50] - (walkA.tracks[0].values[50] + 0.5 * (short.tracks[0].values[29] - short.tracks[0].values[0]))) < 1e-9);
}

// ---------- 6) blend 2 fps khác nhau ----------
{
  const a24 = makeClip('a24', 24, 48, (t) => 20 * Math.sin(2 * Math.PI * t));
  const out = blendClips(a24, idleB, { weight: 0.5, crossfadeFrames: 10, mode: 'crossfade', fps: 30 });
  check('blend 2 fps khác: về 30fps chung khi truyền fps:30, không lỗi', out.clip.fps === 30 && clipStats(out.clip).frames > 0);
}

// ---------- 7) static checks ----------
check('html: đủ id (nạp A/B/nhân vật/trộn/xuất)', ['btn-load-a', 'btn-load-b', 'btn-load-char', 'btn-blend', 'btn-export-bvh', 'btn-export-glb', 'btn-export-manifest', 'mode', 'weight', 'fade', 'blend-result'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ crossfade + layer + không xuất FBX', htmlSrc.includes('crossfade') && htmlSrc.includes('chồng lớp') && htmlSrc.includes('không xuất được FBX trực tiếp'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: dùng resampleTrackValues import (không viết lại)', appSrc.includes('resampleTrackValues'));
check('app: ProgressBar + runSteps + onCancel (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps(') && appSrc.includes('onCancel'));
check('app: preview skeleton CMU 31 khớp khi chưa có nhân vật', appSrc.includes('JOINT_ORDER') && appSrc.includes('buildPreviewSkeleton'));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

const summary = { pass, fail, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
