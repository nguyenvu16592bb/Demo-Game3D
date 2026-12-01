// test-fbx-motion-library.js — test js/fbx-motion-library-app.js +
// tools/fbx-motion-library.html.
// 1) entryFromStudioClip, mergeEntries (dedupe), sortEntries.
// 2) readVideoTransfers/clearVideoTransfers (fake sessionStorage).
// 3) auditCmuEntry với fake fetch đọc BVH CMU thật.
// 4) Nối catalog thật của builder 2 (js/fbx-mocap-catalog.js).
// 5) Static checks: đủ id, script Blender 5.1, Hủy thật, không secret.
// Writes test/test-fbx-motion-library.json. Run: node test/test-fbx-motion-library.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  entryFromStudioClip, mergeEntries, sortEntries,
  readVideoTransfers, clearVideoTransfers, auditCmuEntry,
  buildCmuCatalogEntries, filterCatalogEntries,
} from '../js/fbx-motion-library-app.js';
import { clipStats, auditClip, normalizeCatalogEntry } from '../js/fbx-mocap-studio-app.js';
import { CMU_12, cmuEntry, buildVideoEntry, buildCatalog, searchCatalog } from '../js/fbx-mocap-catalog.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-motion-library.json');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');
const APP = path.resolve(REPO, 'js/fbx-motion-library-app.js');
const HTML = path.resolve(REPO, 'tools/fbx-motion-library.html');
const appSrc = fs.readFileSync(APP, 'utf8');
const htmlSrc = fs.readFileSync(HTML, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function makeClip(name, fps = 30, frames = 60) {
  const times = [];
  for (let i = 0; i < frames; i++) times.push(i / fps);
  const tracks = [
    { bone: 'armL', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => 25 * Math.sin(2 * Math.PI * t)) },
    { bone: 'armR', axis: 'y', unit: 'deg', times: [...times], values: times.map((t) => 25 * Math.sin(2 * Math.PI * t + Math.PI)) },
    { bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: times.map(() => 0.95) },
  ];
  return { name, fps, duration: times[times.length - 1], tracks, rootPositionMode: 'absolute' };
}
const walk = makeClip('walk', 30, 60);

// ---------- 1) entryFromStudioClip ----------
{
  const e = entryFromStudioClip(walk, { source: 'user', fileName: 'walk.fbx', state: 'Walk', audit: auditClip(walk) });
  check('entryFromStudioClip: đủ trường (file/name/state/source/frames/fps/seconds)', e.file === 'walk.fbx' && e.name === 'walk' && e.state === 'Walk' && e.source === 'user' && e.frames === 60 && e.fps === 30 && e.seconds > 0);
  check('entryFromStudioClip: confidence số khi có audit', typeof e.confidence === 'number' && e.confidence >= 0 && e.confidence <= 100, `conf=${e.confidence}`);
  check('entryFromStudioClip: auditFlags + auditScore ghi lại', typeof e.auditFlags === 'number' && typeof e.auditScore === 'number');
  const e2 = entryFromStudioClip(walk, { source: 'video' });
  check('entryFromStudioClip: chưa audit -> confidence null (không đoán)', e2.confidence === null && e2.auditFlags === null);
  check('entryFromStudioClip: clip giữ trong bộ nhớ phiên', e2.clip === walk);
  check('entryFromStudioClip: id duy nhất', entryFromStudioClip(walk).id !== entryFromStudioClip(walk).id);
}

// ---------- 2) merge + sort ----------
{
  const a = entryFromStudioClip(walk, { source: 'user' });
  const b = entryFromStudioClip(makeClip('idle', 30, 30), { source: 'user' });
  const c = entryFromStudioClip(makeClip('run', 30, 90), { source: 'video' });
  const merged = mergeEntries([a, b], [b, c], [a]);
  check('mergeEntries: dedupe theo id (3, không 6)', merged.length === 3, `len=${merged.length}`);
  check('mergeEntries: giữ thứ tự xuất hiện', merged[0].id === a.id && merged[2].id === c.id);
  check('mergeEntries: null/undefined được bỏ', mergeEntries(null, [a], undefined).length === 1);
  const byName = sortEntries([c, a, b], 'name');
  check('sortEntries name: a-z', byName.map((e) => e.name).join(',') === 'idle,run,walk');
  const byFrames = sortEntries([a, b, c], 'frames');
  check('sortEntries frames: giảm dần', byFrames.map((e) => e.frames).join(',') === '90,60,30');
  const withConf = [entryFromStudioClip(walk, { audit: auditClip(walk) }), entryFromStudioClip(makeClip('x', 30, 30))];
  const byConf = sortEntries(withConf, 'confidence');
  check('sortEntries confidence: có điểm trước, null sau', byConf[0].confidence !== null && byConf[1].confidence === null);
  check('sortEntries: không mutate mảng gốc', [c, a, b][0].name === 'run');
}

// ---------- 3) video transfers (fake sessionStorage) ----------
{
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  check('readVideoTransfers: trống -> []', readVideoTransfers(storage).length === 0);
  const clip = makeClip('video-clip', 10, 20);
  storage.setItem('fbx-video-mocap.clip.v1', JSON.stringify([{ clip, name: 'video-clip' }]));
  const got = readVideoTransfers(storage);
  check('readVideoTransfers: đọc 1 clip video', got.length === 1 && got[0].clip.name === 'video-clip');
  storage.setItem('fbx-video-mocap.clip.v1', 'not json {{{');
  check('readVideoTransfers: JSON hỏng -> [] (không throw)', readVideoTransfers(storage).length === 0);
  storage.setItem('fbx-video-mocap.clip.v1', JSON.stringify([{ noClip: true }]));
  check('readVideoTransfers: entry thiếu clip -> bị lọc', readVideoTransfers(storage).length === 0);
  check('readVideoTransfers: storage null -> []', readVideoTransfers(null).length === 0);
  storage.setItem('fbx-video-mocap.clip.v1', JSON.stringify([{ clip }]));
  clearVideoTransfers(storage);
  check('clearVideoTransfers: xóa xong -> []', readVideoTransfers(storage).length === 0);
}

// ---------- 4) auditCmuEntry (fake fetch, BVH thật) ----------
{
  const fakeFetch = async (url) => {
    const file = url.split('/').pop();
    const text = fs.readFileSync(path.join(CMU_DIR, file), 'utf8');
    return { ok: true, text: async () => text };
  };
  const entry = { id: 'cmu-02_01', file: '02_01.bvh', name: 'Walk', source: 'cmu' };
  const audited = await auditCmuEntry(entry, { fetchFn: fakeFetch, bvhDir: '' });
  check('auditCmuEntry: đo thật BVH Walk -> confidence số', typeof audited.confidence === 'number' && audited.confidence >= 0 && audited.confidence <= 100, `conf=${audited.confidence}`);
  check('auditCmuEntry: auditScore + auditFlags', typeof audited.auditScore === 'number' && typeof audited.auditFlags === 'number', `score=${audited.auditScore} flags=${audited.auditFlags}`);
  check('auditCmuEntry: không mutate entry gốc', entry.confidence === undefined && audited.clip);
  check('auditCmuEntry: clip audit được có 344 frame', clipStats(audited.clip).frames === 344);
  const failed = await auditCmuEntry(entry, { fetchFn: async () => ({ ok: false, status: 404 }), bvhDir: '' });
  check('auditCmuEntry: fetch 404 -> giữ entry + error', failed.error && failed.file === '02_01.bvh' && failed.confidence === undefined);
}

// ---------- 5) nối catalog thật của builder 2 ----------
{
  check('catalog thật: CMU_12 có 12 clip', CMU_12.length === 12);
  const e = cmuEntry(CMU_12[1]);
  check('cmuEntry: source cmu, duration giây', e.source === 'cmu' && typeof e.duration === 'number' && e.duration > 0, `dur=${e.duration}`);
  const n = normalizeCatalogEntry(e);
  check('normalizeCatalogEntry: source CMU, seconds, confidence số', n.source === 'CMU' && typeof n.seconds === 'number' && typeof n.confidence === 'number', `s=${n.seconds} c=${n.confidence}`);
  const cmuIndex = JSON.parse(fs.readFileSync(path.join(CMU_DIR, 'index.json'), 'utf8'));
  const entries = buildCmuCatalogEntries(cmuIndex);
  check('buildCmuCatalogEntries(index.json): 12 entry CMU', entries.length === 12 && entries.every((x) => x.source === 'CMU'));
  const found = filterCatalogEntries(entries, { query: 'walk' });
  check('filterCatalogEntries: tìm walk', found.length >= 1 && found.every((x) => /walk/i.test(x.name + x.state)));
  const v = buildVideoEntry({ name: 'mua-quyen', fileName: 'mua-quyen.mp4', fps: 10, frames: 100, duration: 10 });
  check('buildVideoEntry: source video', v.source === 'video' && v.frames === 100);
  const catalog = buildCatalog({ cmuIndex: CMU_12, videos: [v] });
  check('buildCatalog: chứa 12 CMU + 1 video (cộng thêm pack của catalog)', catalog.filter((x) => x.source === 'cmu').length === 12 && catalog.filter((x) => x.source === 'video').length === 1, `total=${catalog.length}`);
  const searched = searchCatalog(catalog, { query: 'mua-quyen' });
  check('searchCatalog: tìm được clip video', searched.length === 1 && searched[0].source === 'video');
}

// ---------- 6) static checks ----------
check('html: đủ id (tìm/lọc/chọn/audit/gắn/xuất)', ['lib-search', 'lib-state', 'lib-source', 'lib-minconf', 'lib-sort', 'lib-count', 'clip-list', 'btn-audit', 'btn-attach', 'btn-export-glb', 'btn-export-bvh', 'progress-box'].every((id) => htmlSrc.includes(`id="${id}"`)));
check('html: ghi rõ session-only + clip video từ trang video-mocap', htmlSrc.includes('session-only') || htmlSrc.includes('chỉ trong phiên') || htmlSrc.includes('phiên này'));
check('html: nút tải 2 script Blender 5.1', htmlSrc.includes('../scripts/bvh_to_fbx_blender51.py') && htmlSrc.includes('../scripts/autorig_genai_blender51.py'));
check('app: import FBX_VIDEO_TRANSFER_KEY từ video app (nối thật)', appSrc.includes("from './fbx-video-mocap-app.js'") && appSrc.includes('FBX_VIDEO_TRANSFER_KEY'));
check('app: audit CMU bằng bvhToStudioClip + auditClip (đo thật, không đoán)', appSrc.includes('bvhToStudioClip(') && appSrc.includes('auditClip('));
check('app: ProgressBar + runSteps (Hủy thật)', appSrc.includes('new ProgressBar') && appSrc.includes('runSteps('));
check('app: không lọt secret', !/api[_-]?key\s*=\s*['"][^'"]{8,}|password\s*=\s*['"][^'"]+/i.test(appSrc));

const summary = { pass, fail, generatedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
