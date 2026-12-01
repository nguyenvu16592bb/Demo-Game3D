// test-fbx-mocap-catalog.js — test js/fbx-mocap-catalog.js.
// 1) 12 clip CMU trong catalog khớp từng trường với data/mocap/cmu-12/index.json.
// 2) auditTracks đo lại từ 12 file .bvh THẬT: số spike (tổng / khung 1 /
//    giữa clip) + bước xoay lớn nhất phải khớp CMU_AUDIT từng số.
// 3) Pack (81 clip), upload + video (session-only), registry, tìm/lọc,
//    attachAudit, describeEntry.
// Writes test/test-fbx-mocap-catalog.json. Run: node test/test-fbx-mocap-catalog.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBVH } from '../js/mocap-bvh.js';
import {
  CMU_12, CMU_AUDIT, CMU_FPS, CMU_JOINTS, SPIKE_DEG_PER_FRAME,
  SOURCE_LABELS, sourceLabel, reliabilityLabel, quatAngleDeg,
  auditTracks, auditSummary, cmuEntry, packEntry, buildPackEntries,
  buildUploadEntry, buildVideoEntry, attachAudit, buildCatalog,
  searchCatalog, filterBySource, filterByDuration, catalogSummary,
  createClipRegistry, describeEntry,
} from '../js/fbx-mocap-catalog.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-mocap-catalog.json');
const CMU_DIR = path.resolve(REPO, 'data/mocap/cmu-12');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) CMU_12 khớp index.json thật ----------
const indexJson = JSON.parse(fs.readFileSync(path.join(CMU_DIR, 'index.json'), 'utf8'));
check('CMU_12 = 12 entries', CMU_12.length === 12);
check('index.json thật = 12 entries', indexJson.length === 12);
{
  let mism = [];
  for (const row of indexJson) {
    const c = CMU_12.find((x) => x.file === row.file);
    if (!c) { mism.push(`${row.file}: thiếu trong CMU_12`); continue; }
    for (const k of ['state', 'bytes', 'joints', 'frames', 'fps', 'seconds']) {
      if (c[k] !== row[k]) mism.push(`${row.file}.${k}: catalog ${c[k]} != index ${row[k]}`);
    }
    if (c.cmuLabel !== row.cmu_label) mism.push(`${row.file}.cmuLabel: catalog ${c.cmuLabel} != index ${row.cmu_label}`);
  }
  check('CMU_12 khớp từng trường index.json (state/label/bytes/joints/frames/fps/seconds)', mism.length === 0, mism.join('; ') || '12/12 khớp');
}
check('CMU: tất cả 12 file .bvh tồn tại trên đĩa',
  CMU_12.every((e) => fs.existsSync(path.join(CMU_DIR, e.file))));
check('CMU_FPS = 120, CMU_JOINTS = 31', CMU_FPS === 120 && CMU_JOINTS === 31);

// ---------- 2) cmuEntry: audit + độ tin cậy ----------
{
  const e = cmuEntry(CMU_12.find((x) => x.file === '02_01.bvh'));
  check('cmuEntry Walk: id/source/fps/frames/duration/joints',
    e.id === 'cmu:02_01.bvh' && e.source === 'cmu' && e.fps === 120 && e.frames === 344
    && e.duration === 2.87 && e.joints === 31, JSON.stringify({ id: e.id, fps: e.fps, frames: e.frames }));
  check('cmuEntry Walk: audit structural + spike đo sẵn (7 tổng, 7 khung 1, 0 giữa)',
    e.audit.status === 'structural' && e.audit.spike.total === 7 && e.audit.spike.atStart === 7
    && e.audit.spike.mid === 0 && e.audit.spike.maxDeg === 89.1);
  check('cmuEntry Walk: footSlide not-computed kèm lý do (không bịa số)',
    e.audit.footSlide.status === 'not-computed' && /world bàn chân/.test(e.audit.footSlide.reason));
  check('cmuEntry Walk: reliability high',
    e.reliability.level === 'high' && e.reliability.label === 'cao');
  const thrust = cmuEntry(CMU_12.find((x) => x.file === '135_09.bvh'));
  check('cmuEntry Thrust: 33 spike giữa clip (nhiễu nhất) + ghi chú kiểm bằng mắt',
    thrust.audit.spike.mid === 33 && /kiểm bằng mắt/.test(thrust.audit.notes.join(' ')));
}

// ---------- 3) auditTracks đo lại từ 12 file .bvh THẬT ----------
{
  let mism = [];
  let measuredMid = {};
  for (const row of CMU_12) {
    const text = fs.readFileSync(path.join(CMU_DIR, row.file), 'utf8');
    const { parsed } = parseBVH(text, row.file);
    const audit = auditTracks(parsed.animations[0].tracks);
    const want = CMU_AUDIT[row.file];
    measuredMid[row.file] = audit.spike.mid;
    if (!want) { mism.push(`${row.file}: thiếu CMU_AUDIT`); continue; }
    if (audit.spike.total !== want.spikeTotal) mism.push(`${row.file}.total ${audit.spike.total} != ${want.spikeTotal}`);
    if (audit.spike.atStart !== want.spikeAtStart) mism.push(`${row.file}.atStart ${audit.spike.atStart} != ${want.spikeAtStart}`);
    if (audit.spike.mid !== want.spikeMid) mism.push(`${row.file}.mid ${audit.spike.mid} != ${want.spikeMid}`);
    if (Math.abs(audit.spike.maxDeg - want.maxDeg) > 0.05) mism.push(`${row.file}.maxDeg ${audit.spike.maxDeg} != ${want.maxDeg}`);
    if (!(audit.limbJoints.handL && audit.limbJoints.handR && audit.limbJoints.footL && audit.limbJoints.footR)) {
      mism.push(`${row.file}: thiếu khớp tay/chân trong track`);
    }
    if (audit.status !== 'measured') mism.push(`${row.file}: status ${audit.status}`);
  }
  check('auditTracks trên 12 BVH thật khớp CMU_AUDIT từng số (total/atStart/mid/maxDeg)', mism.length === 0, mism.join('; ') || '12/12 khớp');
  check('auditTracks: 7/12 clip sạch giữa clip (mid=0), Thrust nhiễu nhất (33)',
    Object.values(measuredMid).filter((v) => v === 0).length === 7 && measuredMid['135_09.bvh'] === 33,
    JSON.stringify(measuredMid));
  check('auditSummary đo thật: clip sạch -> "chỉ pop khung đầu", Thrust -> "kiểm bằng mắt"',
    /chỉ pop khung đầu/.test(auditSummary({ status: 'measured', spike: { total: 7, mid: 0 } }))
    && /kiểm bằng mắt/.test(auditSummary({ status: 'measured', spike: { total: 48, mid: 33 } })));
}

// ---------- 4) auditTracks tổng hợp ----------
check('quatAngleDeg: trùng = 0, ngược = 180, vuông góc = 90',
  Math.abs(quatAngleDeg([0, 0, 0, 1], [0, 0, 0, 1])) < 1e-9
  && Math.abs(quatAngleDeg([0, 0, 0, 1], [1, 0, 0, 0]) - 180) < 1e-9
  && Math.abs(quatAngleDeg([0, 0, 0, 1], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]) - 90) < 1e-9);
{
  // Axis track độ: nhảy 40° trong 1 khung -> 1 spike; nhảy 5° -> không.
  const a = auditTracks([
    { bone: 'LeftHand', axis: 'x', times: [0, 1, 2, 3], values: [0, 40, 45, 50] },
    { bone: 'LeftFoot', axis: 'x', times: [0, 1, 2, 3], values: [0, 5, 10, 15] },
  ]);
  check('auditTracks axis: 1 spike (>25°) ở khung 1, tay/chân đủ',
    a.spike.total === 1 && a.spike.atStart === 1 && a.spike.mid === 0
    && a.limbJoints.handL && a.limbJoints.footL, JSON.stringify(a.spike));
  const empty = auditTracks([]);
  check('auditTracks rỗng: status measured, spike 0, ghi chú rõ',
    empty.spike.total === 0 && /Không có track/.test(empty.notes.join(' ')));
  // Hồi quy: position track (3 số/khung — vị trí gốc) KHÔNG được tính
  // spike xoay (lỗi cũ: so từng thành phần phẳng nên ra 200 spike giả).
  const posOnly = auditTracks([
    { name: 'Hips.position', times: [0, 1, 2, 3], values: [0, 0.5, 0, 0.1, 0.5, 0, 0.2, 0.5, 0, 0.3, 0.5, 0] },
  ]);
  check('auditTracks position track: không tính spike (spike 0)',
    posOnly.spike.total === 0 && posOnly.spike.maxDeg === 0, JSON.stringify(posOnly.spike));
  const custom = auditTracks(
    [{ bone: 'LeftHand', axis: 'x', times: [0, 1, 2], values: [0, 30, 60] }],
    { thresholdDeg: 35 });
  check('auditTracks ngưỡng tùy chỉnh (35°): nhảy 30° không tính spike',
    custom.spike.total === 0, `total=${custom.spike.total}`);
}
check('SPIKE_DEG_PER_FRAME = 25', SPIKE_DEG_PER_FRAME === 25);

// ---------- 5) pack entries ----------
{
  const packs = buildPackEntries();
  check('buildPackEntries = 81 clip procedural', packs.length === 81, `n=${packs.length}`);
  check('pack entries: fps/joints null (không bịa), audit na, reliability medium',
    packs.every((e) => e.source === 'pack' && e.fps === null && e.joints === null
      && e.audit.status === 'na' && e.reliability.level === 'medium'));
  check('packEntry giữ kind/duration/packName', packs[0].kind && packs[0].duration > 0 && packs[0].packName);
  check('sourceLabel: cmu/pack/upload/video đều có nhãn',
    sourceLabel('cmu') && sourceLabel('pack') && sourceLabel('upload') && sourceLabel('video'));
  check('reliabilityLabel high/medium/low/unknown',
    reliabilityLabel('high') === 'cao' && reliabilityLabel('medium') === 'trung bình'
    && reliabilityLabel('low') === 'thấp' && reliabilityLabel('unknown') === 'chưa rõ');
}

// ---------- 6) upload + video entries (session-only) ----------
{
  const up = buildUploadEntry({ name: 'my-walk', fileName: 'my-walk.bvh', fps: 120, frames: 300, duration: 2.5, joints: 31, bytes: 12345 });
  check('buildUploadEntry: source upload, audit pending, reliability unknown',
    up.source === 'upload' && up.audit.status === 'pending' && up.reliability.level === 'unknown'
    && up.fps === 120 && up.frames === 300 && up.joints === 31);
  check('buildUploadEntry không có meta: fps/frames null, duration 0, vẫn có id',
    (() => { const e = buildUploadEntry({}); return e.id.startsWith('upload:') && e.fps === null && e.duration === 0; })());
  const vid = buildVideoEntry({ name: 'video-punch', fileName: 'video-punch.bvh', fps: 30, frames: 90, duration: 3, joints: 31, videoSource: 'phone.mp4' });
  check('buildVideoEntry: source video, audit pending, reliability medium (kém chắc hơn CMU)',
    vid.source === 'video' && vid.audit.status === 'pending' && vid.reliability.level === 'medium'
    && vid.videoSource === 'phone.mp4');
  check('buildVideoEntry ghi chú: độ chính xác phụ thuộc video gốc',
    /phụ thuộc góc quay/.test(vid.audit.notes.join(' ')));
}

// ---------- 7) buildCatalog + summary + registry ----------
{
  const cat = buildCatalog();
  check('buildCatalog mặc định = 93 (12 CMU + 81 pack)', cat.length === 93, `n=${cat.length}`);
  const s = catalogSummary(cat);
  check('catalogSummary: total 93, cmu 12, pack 81, upload 0, video 0',
    s.total === 93 && s.cmu === 12 && s.pack === 81 && s.upload === 0 && s.video === 0);
  const up = buildUploadEntry({ name: 'u1' });
  const vid = buildVideoEntry({ name: 'v1' });
  const cat2 = buildCatalog({ uploads: [up], videos: [vid] });
  check('buildCatalog + 1 upload + 1 video = 95, summary đếm đủ',
    cat2.length === 95 && catalogSummary(cat2).upload === 1 && catalogSummary(cat2).video === 1);
  const cat3 = buildCatalog({ cmuIndex: indexJson });
  check('buildCatalog từ index.json thật = 12 entry CMU, id khớp CMU_12',
    cat3.filter((e) => e.source === 'cmu').length === 12
    && cat3.filter((e) => e.source === 'cmu').every((e) => CMU_12.some((c) => `cmu:${c.file}` === e.id)));
  const reg = createClipRegistry();
  reg.add(up);
  reg.add(vid);
  check('registry: add 2, count 2, entries là bản sao', reg.count() === 2 && reg.entries.length === 2);
  check('registry: remove 1 -> count 1, remove sai id -> false',
    reg.remove(up.id) === true && reg.count() === 1 && reg.remove('no-such-id') === false);
  reg.clear();
  check('registry: clear -> count 0', reg.count() === 0);
  check('registry: add entry không id -> throw',
    (() => { try { reg.add({}); return false; } catch { return true; } })());
}

// ---------- 8) tìm / lọc ----------
{
  const cat = buildCatalog();
  check('searchCatalog "walk": có CMU Walk + pack walk, không có Attack',
    (() => {
      const r = searchCatalog(cat, { query: 'walk' });
      return r.some((e) => e.id === 'cmu:02_01.bvh') && r.every((e) => /walk/i.test(`${e.name} ${e.kind || ''} ${e.state || ''}`));
    })());
  check('searchCatalog source=cmu -> đúng 12', searchCatalog(cat, { source: 'cmu' }).length === 12);
  check('searchCatalog source=video trên catalog mặc định -> 0 (chưa có clip video)',
    searchCatalog(cat, { source: 'video' }).length === 0);
  check('searchCatalog source=video sau khi thêm 1 clip video -> 1',
    searchCatalog(buildCatalog({ videos: [buildVideoEntry({ name: 'v1' })] }), { source: 'video' }).length === 1);
  check('filterBySource upload trên catalog mặc định -> 0', filterBySource(cat, 'upload').length === 0);
  check('filterByDuration 1..3s: toàn clip trong khoảng, có Walk 2.87s, không có Idle 29.69s',
    (() => {
      const r = filterByDuration(cat, 1, 3);
      return r.length > 0 && r.every((e) => e.duration >= 1 && e.duration <= 3)
        && r.some((e) => e.id === 'cmu:02_01.bvh') && !r.some((e) => e.id === 'cmu:140_06.bvh');
    })());
  check('searchCatalog query rỗng + source all -> toàn bộ 93',
    searchCatalog(cat, {}).length === 93);
}

// ---------- 9) attachAudit cập nhật độ tin cậy ----------
{
  const up = buildUploadEntry({ name: 'u1' });
  const clean = attachAudit(up, auditTracks([
    { bone: 'LeftArm', axis: 'x', times: [0, 1, 2], values: [0, 2, 4] },
  ]));
  check('attachAudit sạch (0 spike giữa): reliability -> high',
    clean.reliability.level === 'high' && clean.audit.status === 'measured');
  const noisy = attachAudit(up, {
    status: 'measured',
    limbJoints: { handL: true, handR: true, footL: true, footR: true, joints: [] },
    spike: { total: 20, atStart: 2, mid: 18, maxDeg: 90, worst: [], thresholdDeg: 25 },
    footSlide: { status: 'not-computed', reason: 'x' },
    notes: [],
  });
  check('attachAudit nhiễu (18 spike giữa): reliability -> low',
    noisy.reliability.level === 'low');
  check('attachAudit không sửa entry gốc', up.audit.status === 'pending' && up.reliability.level === 'unknown');
}

// ---------- 10) describeEntry + static ----------
{
  const e = cmuEntry(CMU_12[1]);
  const d = describeEntry(e);
  check('describeEntry: có tên + nguồn + fps/khung/khớp + audit + tin cậy',
    /Walk/.test(d) && /CMU/.test(d) && /120 fps/.test(d) && /344 khung/.test(d)
    && /31 khớp/.test(d) && /Audit/.test(d) && /cao/.test(d), d);
  check('describeEntry(null) -> "—"', describeEntry(null) === '—');
}
{
  const src = fs.readFileSync(path.resolve(REPO, 'js/fbx-mocap-catalog.js'), 'utf8');
  check('catalog: import PACKS từ packs.js (tái dùng, không copy danh mục)',
    src.includes("from './packs.js'") && src.includes('PACKS'));
  check('catalog: không có DOM (document/window) và không import three',
    !/document\./.test(src) && !/window\./.test(src) && !/from 'three'/.test(src));
  check('catalog: provenance mở — SOURCE_LABELS có đủ cmu/pack/upload/video',
    ['cmu', 'pack', 'upload', 'video'].every((s) => SOURCE_LABELS[s]));
  const libSrc = fs.readFileSync(path.resolve(REPO, 'js/fbx-clip-library-app.js'), 'utf8');
  check('clip-library app import catalog (không copy logic)',
    libSrc.includes("from './fbx-mocap-catalog.js'"));
}

// ---------- summary ----------
const summary = {
  pass, fail,
  cmuClips: CMU_12.length,
  packClips: buildPackEntries().length,
  catalogTotal: buildCatalog().length,
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
