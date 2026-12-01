// test-fbx-mocap-batch.js — test js/fbx-mocap-batch-app.js +
// tools/fbx-mocap-batch.html.
// 1) Hàng đợi thuần (tạo/cập nhật/thống kê/file tiếp theo/ETA).
// 2) splitParsedFile: BVH thật (CMU) + animations giả (THREE-style).
// 3) REAL CMU BVH 12/12 tách được clip.
// 4) Static checks: đủ id, script Blender 5.1, Hủy thật, không secret.
// Writes test/test-fbx-mocap-batch.json. Run: node test/test-fbx-mocap-batch.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeQueueEntry, makeQueue, updateEntry, queueStats, nextPending,
  estimateRemainingMs, splitParsedFile, batchFileNames, batchSummary,
} from '../js/fbx-mocap-batch-app.js';
import { clipStats, auditClip } from '../js/fbx-mocap-studio-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-batch.json');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');
const APP = path.resolve(REPO, 'js/fbx-mocap-batch-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-mocap-batch.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');
const cmuIndex = JSON.parse(fs.readFileSync(path.join(CMU_DIR, 'index.json'), 'utf8'));

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const fakeFile = (name, size) => ({ name, size });

// ---------- 1) hàng đợi ----------
{
  const q = makeQueue([fakeFile('a.fbx', 1000), fakeFile('b.bvh', 2000), fakeFile('c.glb', 3000)]);
  check('makeQueue: 3 entry, id duy nhất', q.length === 3 && new Set(q.map((e) => e.id)).size === 3);
  check('makeQueueEntry: trạng thái ban đầu queued, progress 0', q.every((e) => e.status === 'queued' && e.progress === 0));
  let st = queueStats(q);
  check('queueStats: total 3, queued 3, bytes 6000, 0%', st.total === 3 && st.queued === 3 && st.bytesTotal === 6000 && st.percent === 0);
  check('nextPending: file đầu tiên', nextPending(q)?.name === 'a.fbx');
  const q2 = updateEntry(q, q[0].id, { status: 'done', progress: 100, clips: 2 });
  check('updateEntry: không mutate mảng gốc', q[0].status === 'queued' && q2[0].status === 'done' && q2[0].clips === 2);
  st = queueStats(q2);
  check('queueStats sau 1 xong: done 1, percent 33', st.done === 1 && st.percent === 33 && st.clips === 2, `percent=${st.percent}`);
  const q3 = updateEntry(q2, q2[1].id, { status: 'failed', error: 'bad file' });
  st = queueStats(q3);
  check('queueStats sau 1 lỗi: failed 1, percent 67', st.failed === 1 && st.percent === 67);
  check('nextPending: bỏ qua done/failed', nextPending(q3)?.name === 'c.glb');
  check('nextPending: hết hàng đợi -> null', nextPending(q3.map((e) => ({ ...e, status: 'done' }))) === null);
  check('estimateRemainingMs: 1/3 xong sau 1000ms -> còn ~2000ms', estimateRemainingMs(1, 3, 1000) === 2000);
  check('estimateRemainingMs: chưa xong file nào -> null', estimateRemainingMs(0, 3, 1000) === null);
  check('estimateRemainingMs: xong hết -> null', estimateRemainingMs(3, 3, 1000) === null);
  check('queueStats rỗng: total 0, percent 0', queueStats([]).total === 0 && queueStats([]).percent === 0);
}

// ---------- 2) splitParsedFile ----------
// Animations giả dạng THREE.AnimationClip ({name, duration, tracks}).
function fakeAnimations() {
  const times = [0, 0.5, 1];
  return [
    { name: 'Walk', duration: 1, tracks: [{ name: 'Hips.quaternion', times, values: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }] },
    { name: 'Run', duration: 1, tracks: [{ name: 'Hips.quaternion', times, values: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }] },
  ];
}
{
  const r = splitParsedFile({ fileName: 'char.fbx', animations: fakeAnimations() });
  check('split FBX: 2 clip, đúng tên', r.clips.length === 2 && r.clips[0].name === 'Walk' && r.clips[1].name === 'Run');
  check('split FBX: clip có track chuẩn', r.clips[0].tracks.length === 3 && r.clips[0].tracks[0].unit === 'deg');
  const rEmpty = splitParsedFile({ fileName: 'empty.fbx', animations: [] });
  check('split FBX rỗng: 0 clip + warning', rEmpty.clips.length === 0 && rEmpty.warnings.length > 0);
  const rNoTrack = splitParsedFile({ fileName: 'x.fbx', animations: [{ name: 'NoTrack', duration: 1, tracks: [] }] });
  check('split clip không track: bị bỏ + warning', rNoTrack.clips.length === 0 && rNoTrack.warnings.length > 0);
  const bvhText = fs.readFileSync(path.join(CMU_DIR, '02_01.bvh'), 'utf8');
  const rBvh = splitParsedFile({ fileName: '02_01.bvh', bvhText });
  check('split BVH Walk: 1 clip, 344 frame', rBvh.clips.length === 1 && clipStats(rBvh.clips[0]).frames === 344);
  check('split BVH: clip có positionScale (đơn vị BVH)', typeof rBvh.clips[0].positionScale === 'number' && rBvh.clips[0].positionScale < 0.1, `scale=${rBvh.clips[0].positionScale}`);
}

// ---------- 3) REAL CMU: 12/12 ----------
let totalClips = 0;
for (const e of cmuIndex) {
  const bvhText = fs.readFileSync(path.join(CMU_DIR, e.file), 'utf8');
  const r = splitParsedFile({ fileName: e.file, bvhText });
  const ok = r.clips.length === 1 && clipStats(r.clips[0]).frames === e.frames;
  check(`CMU ${e.file}: tách 1 clip, ${e.frames} frame`, ok);
  if (ok) totalClips++;
}
check('CMU batch: 12/12 file tách được', totalClips === 12, `${totalClips}/12`);

// ---------- 4) tên file + summary ----------
{
  const names = batchFileNames('char.fbx', 'Walk');
  check('batchFileNames: bvh + manifest', names.bvh === 'char-walk.bvh' && names.manifest === 'char-manifest.json');
  const q = makeQueue([fakeFile('a.fbx', 100)]);
  const q2 = updateEntry(q, q[0].id, { status: 'done', clips: 2, auditScore: 88 });
  const s = batchSummary(q2);
  check('batchSummary: 1 dòng/file, có điểm audit', s.lines.length === 1 && s.lines[0].includes('88') && s.done === 1);
  const a = auditClip(splitParsedFile({ fileName: '02_01.bvh', bvhText: fs.readFileSync(path.join(CMU_DIR, '02_01.bvh'), 'utf8') }).clips[0]);
  check('audit clip batch (Walk thật): score 0-100', a.score >= 0 && a.score <= 100, `score=${a.score}`);
}

// ---------- 5) static checks ----------
check('html: đủ id (thêm file/chạy/xóa/xuất/hàng đợi)', ['btn-add', 'btn-start', 'btn-clear', 'btn-export-all', 'queue-list', 'queue-count', 'batch-result', 'progress-box'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ không ZIP + không xuất FBX', htmlSrc.includes('không nén ZIP') && htmlSrc.includes('không xuất được FBX trực tiếp'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: ProgressBar + runSteps + onCancel (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps(') && appSrc.includes('onCancel'));
check('app: tách BVH qua bvhToStudioClip (kèm tỉ lệ đơn vị)', appSrc.includes('bvhToStudioClip('));
check('app: xuất BVH + manifest từng file', appSrc.includes('exportBVHText(') && appSrc.includes('buildManifest('));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

const summary = { pass, fail, cmuFiles: cmuIndex.length, totalClips, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
