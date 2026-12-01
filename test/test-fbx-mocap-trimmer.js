// test-fbx-mocap-trimmer.js — test js/fbx-mocap-trimmer-app.js +
// tools/fbx-mocap-trimmer.html.
// API thật: endFrame là frame BAO GỒM (inclusive): validateRange yêu cầu
// end < frames và end-start >= 2; loopClip(times>=2, {blendSeamFrames});
// splitClip throw khi ranges rỗng; findLoopPoint -> {startFrame, endFrame,
// seamError}, minLen = nửa clip, lấy mẫu mỗi 5 frame; trimExportNames(base,
// clipName) -> {bvh, manifest}.
// Writes test/test-fbx-mocap-trimmer.json. Run: node test/test-fbx-mocap-trimmer.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateRange, trimClip, loopClip, splitClip, findLoopPoint, trimExportNames,
} from '../js/fbx-mocap-trimmer-app.js';
import { clipStats } from '../js/fbx-mocap-studio-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-trimmer.json');
const APP = path.resolve(REPO, 'js/fbx-mocap-trimmer-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-mocap-trimmer.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function makeClip(name, fps = 30, frames = 120) {
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [
    { bone: 'armL', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => 25 * Math.sin(2 * Math.PI * t)) },
    { bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: times.map((t) => 0.95 + 0.02 * Math.sin(4 * Math.PI * t)) },
  ];
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}
const walk = makeClip('walk', 30, 120);

// ---------- 1) validateRange (end inclusive) ----------
{
  check('validateRange: khoảng hợp lệ', validateRange(10, 50, 120).ok === true);
  check('validateRange: start<0 bị chặn', validateRange(-1, 50, 120).ok === false);
  check('validateRange: end=frames (ngoài clip) bị chặn', validateRange(10, 120, 120).ok === false);
  check('validateRange: end=frames-1 hợp lệ', validateRange(0, 119, 120).ok === true);
  check('validateRange: start>=end bị chặn', validateRange(50, 50, 120).ok === false);
  check('validateRange: khoảng 1 frame (5-6) bị chặn (cần >=2 frame)', validateRange(5, 6, 120).ok === false);
  check('validateRange: khoảng 2 frame (5-7) hợp lệ', validateRange(5, 7, 120).ok === true);
  check('validateRange: báo rõ lý do', typeof validateRange(50, 10, 120).error === 'string' && validateRange(50, 10, 120).error.length > 0);
}

// ---------- 2) trimClip (end inclusive) ----------
{
  const t = trimClip(walk, 30, 90);
  check('trim 30..90 (bao gồm): 61 frame', clipStats(t).frames === 61, `frames=${clipStats(t).frames}`);
  check('trim: thời gian dời về 0', t.tracks[0].times[0] === 0 && Math.abs(t.duration - 60 / 30) < 1e-9, `dur=${t.duration}`);
  check('trim: giá trị giữ nguyên đoạn cắt', t.tracks[0].values[0] === walk.tracks[0].values[30] && t.tracks[0].values[60] === walk.tracks[0].values[90]);
  check('trim: tên có khoảng frame', t.name.includes('30') && t.name.includes('90'));
  check('trim: track vị trí cũng cắt', t.tracks[1].values[0] === walk.tracks[1].values[30]);
  const t2 = trimClip(walk, 0, 119);
  check('trim toàn clip: giữ 120 frame', clipStats(t2).frames === 120);
  check('trim: khoảng sai -> throw rõ', (() => { try { trimClip(walk, 90, 30); return false; } catch (e) { return /bắt đầu|kết thúc|khoảng/i.test(e.message); } })());
}

// ---------- 3) loopClip ----------
{
  const l = loopClip(walk, 2, { blendSeamFrames: 0 });
  check('loop x2 không blend: 240 frame', clipStats(l).frames === 240, `frames=${clipStats(l).frames}`);
  check('loop x2: vòng 2 lặp đúng giá trị vòng 1', l.tracks[0].values[120] === walk.tracks[0].values[0] && l.tracks[0].values[239] === walk.tracks[0].values[119]);
  check('loop x2: duration = (240-1)/30 (last-time, làm tròn 4 chữ số)', Math.abs(l.duration - 239 / 30) < 1e-3, `dur=${l.duration}`);
  check('loop x2: tên có x2', l.name.includes('x2'));
  const l3 = loopClip(walk, 3, { blendSeamFrames: 0 });
  check('loop x3: 360 frame', clipStats(l3).frames === 360);
  const lb = loopClip(walk, 2, { blendSeamFrames: 5 });
  check('loop blend mối nối: vẫn 240 frame', clipStats(lb).frames === 240);
  check('loop blend mối nối: frame nối không nhảy', (() => {
    const i = 120;
    return Math.abs(lb.tracks[0].values[i] - lb.tracks[0].values[i - 1]) < 5;
  })());
  check('loop x1 -> throw rõ (cần >= 2)', (() => { try { loopClip(walk, 1); return false; } catch (e) { return /2/.test(e.message); } })());
  check('loop 0 lần -> throw rõ', (() => { try { loopClip(walk, 0); return false; } catch (e) { return true; } })());
}

// ---------- 4) splitClip ----------
{
  const parts = splitClip(walk, [{ start: 0, end: 39 }, { start: 40, end: 79 }, { start: 80, end: 119 }]);
  check('split 3 đoạn: 3 clip', parts.length === 3);
  check('split: mỗi đoạn đúng 40 frame', parts.every((p) => clipStats(p).frames === 40));
  check('split: thời gian mỗi đoạn dời về 0', parts.every((p) => p.tracks[0].times[0] === 0));
  check('split: tên đoạn lấy từ range.name khi có', splitClip(walk, [{ name: 'A', start: 0, end: 39 }])[0].name === 'A');
  check('split: đoạn sai -> throw rõ', (() => { try { splitClip(walk, [{ start: 80, end: 40 }]); return false; } catch (e) { return true; } })());
  check('split rỗng -> throw rõ', (() => { try { splitClip(walk, []); return false; } catch (e) { return true; } })());
}

// ---------- 5) findLoopPoint ----------
{
  const lp = findLoopPoint(walk);
  check('findLoopPoint: tìm được điểm lặp', lp && typeof lp.startFrame === 'number' && typeof lp.endFrame === 'number' && lp.endFrame > lp.startFrame);
  check('findLoopPoint: lỗi mối nối nhỏ (sin tuần hoàn 1s)', lp.seamError < 5, `seam=${lp.seamError}`);
  check('findLoopPoint: độ dài >= nửa clip', lp.endFrame - lp.startFrame >= 60, `len=${lp.endFrame - lp.startFrame}`);
  check('findLoopPoint: start trong 20% đầu, end trong 20% cuối', lp.startFrame <= 24 && lp.endFrame >= 96, `start=${lp.startFrame} end=${lp.endFrame}`);
  check('findLoopPoint: clip quá ngắn -> null', findLoopPoint(makeClip('short', 30, 5)) === null);
}

// ---------- 6) tên file xuất ----------
{
  const n = trimExportNames('walk', 'f30-90');
  check('trimExportNames: đủ bvh + manifest', /\.bvh$/.test(n.bvh) && /manifest\.json$/.test(n.manifest), JSON.stringify(n));
  check('trimExportNames: tên có base + clipName', n.bvh.includes('walk') && n.bvh.includes('f30-90'));
  const n2 = trimExportNames('múa quyền', 'f0-30');
  check('trimExportNames: tên có dấu vẫn tải được (chỉ slug phần hậu tố)', /\.bvh$/.test(n2.bvh) && n2.bvh.includes('f0-30'), `bvh=${n2.bvh}`);
}

// ---------- 7) static checks ----------
check('html: đủ id (nhập/khoảng/lặp/tách/tìm lặp/xuất)', ['btn-import', 'start-frame', 'end-frame', 'loop-count', 'btn-find-loop', 'btn-trim', 'btn-loop', 'btn-split', 'result-list', 'btn-export-all', 'progress-box'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ bản gốc giữ trong bộ nhớ + không xuất FBX', htmlSrc.includes('bản gốc giữ trong bộ nhớ') && htmlSrc.includes('không xuất được FBX trực tiếp'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: ProgressBar + runSteps + onCancel (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps(') && appSrc.includes('onCancel'));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

const summary = { pass, fail, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
