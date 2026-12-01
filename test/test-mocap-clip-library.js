// test-mocap-clip-library.js — Mocap Clip Library (js/mocap-clip-library.js).
// Pure logic: danh mục 17 clip, lọc/sắp xếp/tìm, cờ kiểm, BVH parse + FK +
// góc khớp, retarget qua importMocap, xuất BVH round-trip, thêm BVH của user.
// Run: node test/test-mocap-clip-library.js — writes test/test-mocap-clip-library.json.
// Số liệu kỳ vọng đọc từ file thật:
//  * 5 clip video: ~/workspace/monk-form-mocap/report.json +
//    ~/workspace/monster-mocap/{walk_real,idle,attack,walk_ai}/report.json
//    (đối chiếu trực tiếp khi các file đó có mặt; bỏ qua khi vắng).
//  * 12 clip CMU: ../data/mocap/cmu-12/index.json (đối chiếu trực tiếp).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIP_CATALOG, VIDEO_CLIPS, CMU_CLIPS, CMU_CREDIT,
  flagCount, flagSummary, jointLabel,
  filterClips, sortClips, clipById,
  formatPresence, formatSeconds, formatBytes,
  parseBvhHierarchy, buildPoseSampler, frameJointAngles, jointAngleDeg,
  retargetBvhText, autoTargetMapping, sourceJointsForBvh, clipToBVHText,
  addUserClip, restPositions, SKELETON_SEGMENTS, CMU_PARENTS,
  quatMultiply, quatApply, sampleAxisTrack,
} from '../js/mocap-clip-library.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-mocap-clip-library.json');
const REPO = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL${detail ? ' — ' + detail : ''}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- 1. danh mục: 17 clip (5 video + 12 CMU) ----------
check('catalog-total-17', CLIP_CATALOG.length === 17, `got ${CLIP_CATALOG.length}`);
check('catalog-video-5', VIDEO_CLIPS.length === 5, `got ${VIDEO_CLIPS.length}`);
check('catalog-cmu-12', CMU_CLIPS.length === 12, `got ${CMU_CLIPS.length}`);
check('catalog-ids-unique', new Set(CLIP_CATALOG.map((c) => c.id)).size === 17);
check('catalog-all-cmu31', CLIP_CATALOG.every((c) => c.skeleton === 'CMU 31'));
check('catalog-cmu-in-repo', CMU_CLIPS.every((c) => c.inRepo && c.bvhPath && c.frames > 0));
check('catalog-video-outside-repo', VIDEO_CLIPS.every((c) => !c.inRepo && c.bvhPath === null));
check('catalog-cmu-credit', CMU_CREDIT.includes('mocap.cs.cmu.edu') && CMU_CREDIT.includes('NSF EIA-0196217'));
check('catalog-video-frames', VIDEO_CLIPS.every((c) => c.frames === 144 || c.frames === 240));
check('catalog-cmu-fps-120', CMU_CLIPS.every((c) => c.fps === 120));
check('catalog-video-fps-24', VIDEO_CLIPS.every((c) => c.fps === 24));

// ---------- 2. đối chiếu 12 clip CMU với data/mocap/cmu-12/index.json thật ----------
try {
  const idx = JSON.parse(fs.readFileSync(path.join(REPO, 'data/mocap/cmu-12/index.json'), 'utf8'));
  check('cmu-index-12-rows', idx.length === 12, `got ${idx.length}`);
  let ok = true, bad = '';
  for (const row of idx) {
    const c = CMU_CLIPS.find((x) => x.bvhFile === row.file);
    if (!c) { ok = false; bad = `missing ${row.file}`; break; }
    if (c.frames !== row.frames || c.seconds !== row.seconds || c.bytes !== row.bytes
      || c.fps !== row.fps || !c.name.startsWith(row.state)) {
      ok = false; bad = `${row.file}: catalog ${c.frames}f/${c.seconds}s/${c.bytes}B vs index ${row.frames}f/${row.seconds}s/${row.bytes}B`; break;
    }
    const onDisk = fs.statSync(path.join(REPO, 'data/mocap/cmu-12', row.file));
    if (onDisk.size !== row.bytes) { ok = false; bad = `${row.file}: disk ${onDisk.size}B vs index ${row.bytes}B`; break; }
  }
  check('cmu-catalog-matches-index-json', ok, bad);
} catch (e) {
  check('cmu-catalog-matches-index-json', false, `cannot read index.json: ${e.message}`);
}

// ---------- 3. đối chiếu 5 clip video với report.json thật (khi có mặt) ----------
const REPORTS = {
  'video-monkform': '/home/hatch/workspace/monk-form-mocap/report.json',
  'video-monster-walk': '/home/hatch/workspace/monster-mocap/walk_real/report.json',
  'video-monster-idle': '/home/hatch/workspace/monster-mocap/idle/report.json',
  'video-monster-attack': '/home/hatch/workspace/monster-mocap/attack/report.json',
  'video-monster-walk-ai': '/home/hatch/workspace/monster-mocap/walk_ai/report.json',
};
for (const [id, rp] of Object.entries(REPORTS)) {
  const clip = clipById(CLIP_CATALOG, id);
  if (!fs.existsSync(rp)) { check(`report-present-${id}`, false, 'report.json vắng — bỏ qua đối chiếu'); continue; }
  const rep = JSON.parse(fs.readFileSync(rp, 'utf8'));
  // report dùng snake_case (time_s/value_deg), catalog dùng camelCase.
  const flagsOk = clip.flags.length === rep.audit_flags.length && clip.flags.every((f, i) => {
    const r = rep.audit_flags[i];
    return f.frame === r.frame && f.timeS === r.time_s && f.joint === r.joint
      && f.valueDeg === r.value_deg && f.limit[0] === r.limit[0] && f.limit[1] === r.limit[1];
  });
  check(`report-${id}-frames-presence-height-flags`,
    clip.frames === rep.frames_total
    && approx(clip.presence, rep.mean_presence, 1e-12)
    && approx(clip.heightM, rep.estimated_height_m, 1e-9)
    && clip.flags.length === rep.audit_flag_count && flagsOk,
    `catalog ${clip.frames}f pres=${clip.presence} h=${clip.heightM} flags=${clip.flags.length} vs report ${rep.frames_total}f pres=${rep.mean_presence} h=${rep.estimated_height_m} flags=${rep.audit_flag_count}`);
  // audit min/max/mean từng khớp trong catalog phải khớp report.audit
  let auditOk = true, auditBad = '';
  for (const [joint, stats] of Object.entries(rep.audit || {})) {
    const got = clip.audit?.[joint];
    if (!got || got.min !== stats.min || got.max !== stats.max || got.mean !== stats.mean) {
      auditOk = false; auditBad = `${joint}: catalog ${JSON.stringify(got)} vs report ${JSON.stringify(stats)}`; break;
    }
  }
  check(`report-${id}-audit-table`, auditOk, auditBad);
}

// ---------- 4. cờ kiểm ----------
const monk = clipById(CLIP_CATALOG, 'video-monkform');
const attack = clipById(CLIP_CATALOG, 'video-monster-attack');
check('flags-monkform-16', flagCount(monk) === 16, `got ${flagCount(monk)}`);
check('flags-attack-3', flagCount(attack) === 3, `got ${flagCount(attack)}`);
check('flags-attack-frames-69-71-72',
  attack.flags.map((f) => f.frame).join(',') === '69,71,72'
  && attack.flags.every((f) => f.joint === 'wrist_L'));
check('flags-monkform-wristR-146',
  monk.flags.some((f) => f.frame === 146 && f.joint === 'wrist_R' && f.valueDeg === 75.5));
check('flags-monkform-ankles-15',
  monk.flags.filter((f) => f.joint.startsWith('ankle_')).length === 15);
check('flags-summary-monkform',
  flagSummary(monk) === '16 cờ: 1× Cổ tay phải, 7× Cổ chân trái, 8× Cổ chân phải', flagSummary(monk));
check('flags-summary-clean', flagSummary(clipById(CLIP_CATALOG, 'video-monster-walk')) === '0 cờ');
check('joint-labels', jointLabel('wrist_L') === 'Cổ tay trái' && jointLabel('ankle_R') === 'Cổ chân phải'
  && jointLabel('elbow_L') === 'Khuỷu trái' && jointLabel('unknown_joint') === 'unknown_joint');

// ---------- 5. lọc / tìm / sắp xếp ----------
check('filter-flagged-only-2',
  (() => { const l = filterClips(CLIP_CATALOG, { flags: 'flagged' }); return l.length === 2 && l.every((c) => flagCount(c) > 0); })(),
  filterClips(CLIP_CATALOG, { flags: 'flagged' }).map((c) => c.id).join(','));
check('filter-flagged-ids',
  filterClips(CLIP_CATALOG, { flags: 'flagged' }).map((c) => c.id).sort().join(',') === 'video-monkform,video-monster-attack');
check('filter-clean-15', filterClips(CLIP_CATALOG, { flags: 'clean' }).length === 15);
check('filter-source-video-5', filterClips(CLIP_CATALOG, { source: 'video' }).length === 5);
check('filter-source-cmu-12', filterClips(CLIP_CATALOG, { source: 'cmu' }).length === 12);
check('filter-source-user-0', filterClips(CLIP_CATALOG, { source: 'user' }).length === 0);
check('filter-search-walk',
  (() => { const l = filterClips(CLIP_CATALOG, { query: 'walk' }); return l.length === 3 && l.some((c) => c.id === 'video-monster-walk') && l.some((c) => c.id === 'video-monster-walk-ai') && l.some((c) => c.id.startsWith('cmu-02-01')); })(),
  filterClips(CLIP_CATALOG, { query: 'walk' }).map((c) => c.id).join(','));
check('filter-search-monster-4', filterClips(CLIP_CATALOG, { query: 'monster' }).length === 4);
check('filter-search-cmu-file', filterClips(CLIP_CATALOG, { query: '140_06' }).length === 1);
check('filter-search-empty', filterClips(CLIP_CATALOG, { query: 'zzz-khong-co' }).length === 0);
check('filter-combined-video-flagged',
  filterClips(CLIP_CATALOG, { source: 'video', flags: 'flagged' }).length === 2);
check('sort-confidence-desc-first-last',
  (() => { const s = sortClips(CLIP_CATALOG, 'confidence-desc'); return s[0].id === 'video-monster-walk-ai' && s[4].id === 'video-monster-attack' && s.slice(5).every((c) => c.presence === null); })(),
  sortClips(CLIP_CATALOG, 'confidence-desc').slice(0, 6).map((c) => c.id).join(','));
check('sort-flags-desc-first', sortClips(CLIP_CATALOG, 'flags-desc')[0].id === 'video-monkform');
check('sort-name-asc', (() => { const s = sortClips(CLIP_CATALOG, 'name'); return s[0].name < s[1].name && s[s.length - 1].name >= s[0].name; })());
check('sort-duration-desc-first', sortClips(CLIP_CATALOG, 'duration-desc')[0].id === 'cmu-140-06');
check('sort-frames-desc-first', sortClips(CLIP_CATALOG, 'frames-desc')[0].frames === 3563);
check('sort-does-not-mutate', (() => { const before = CLIP_CATALOG.map((c) => c.id).join(','); sortClips(CLIP_CATALOG, 'name'); return CLIP_CATALOG.map((c) => c.id).join(',') === before; })());
check('clip-by-id-missing', clipById(CLIP_CATALOG, 'khong-co') === null);

// ---------- 6. format ----------
check('format-presence-video', formatPresence(monk) === '99.72%');
check('format-presence-cmu', formatPresence(CMU_CLIPS[0]) === '— (mocap thật, không đo presence)');
check('format-seconds', formatSeconds(monk) === '10.00 s' && formatSeconds(CMU_CLIPS[0]) === '29.69 s');
check('format-bytes', formatBytes(2692800) === '2.57 MB' && formatBytes(512) === '512 B' && formatBytes(1536) === '1.5 KB' && formatBytes(null) === '—');

// ---------- 7. skeleton nghỉ CMU 31 ----------
const rest = restPositions();
check('rest-31-joints', Object.keys(rest).length === 31, `got ${Object.keys(rest).length}`);
check('rest-hips-y', approx(rest.Hips[1], 0.95));
check('rest-head-above-hips', rest.Head[1] > rest.Hips[1] && rest.LeftFoot[1] < rest.Hips[1]);
check('rest-parents-31', Object.keys(CMU_PARENTS).length === 31);
check('skeleton-segments', SKELETON_SEGMENTS.length >= 20 && SKELETON_SEGMENTS.every(([a, b]) => rest[a] && rest[b]),
  `${SKELETON_SEGMENTS.length} segments`);

// ---------- 8. toán quaternion / góc khớp ----------
check('quat-multiply-identity', (() => { const q = quatMultiply([0, 0, 0, 1], [0.5, 0.5, 0.5, 0.5]); return q.every((v, i) => approx(v, [0.5, 0.5, 0.5, 0.5][i])); })());
check('quat-apply-identity', (() => { const v = quatApply([0, 0, 0, 1], [1, 2, 3]); return v.every((x, i) => approx(x, [1, 2, 3][i])); })());
check('joint-angle-right-angle', approx(jointAngleDeg([1, 0, 0], [0, 0, 0], [0, 1, 0]), 90, 1e-6));
check('joint-angle-straight', approx(jointAngleDeg([1, 0, 0], [0, 0, 0], [-1, 0, 0]), 180, 1e-6));
check('joint-angle-degenerate-null', jointAngleDeg([0, 0, 0], [0, 0, 0], [1, 0, 0]) === null);
check('sample-axis-track-interp', (() => { const tr = { times: [0, 1, 2], values: [0, 10, 20] }; return sampleAxisTrack(tr, 0.5) === 5 && sampleAxisTrack(tr, 2) === 20 && sampleAxisTrack(tr, -1) === 0 && sampleAxisTrack(tr, 9) === 20; })());

// ---------- 9. BVH thật: parse + FK + góc khớp + retarget + xuất BVH ----------
const CMU_WALK = path.join(REPO, 'data/mocap/cmu-12/02_01.bvh');
const MONSTER_WALK = '/home/hatch/workspace/monster-mocap/walk_real/MonsterWalk.bvh';
const bvhText = fs.readFileSync(CMU_WALK, 'utf8');
let hier = null, parsed = null, sampler = null;
try {
  hier = parseBvhHierarchy(bvhText);
  check('bvh-hierarchy-walk-frames', hier.frames === 344, `got ${hier.frames}`);
  check('bvh-hierarchy-walk-frametime', approx(hier.frameTime, 1 / 120, 1e-5), `got ${hier.frameTime} (file ghi .0083333)`);
  check('bvh-hierarchy-joints-31', hier.joints.filter((j) => !j.isEndSite).length === 31,
    `got ${hier.joints.filter((j) => !j.isEndSite).length}`);
  check('bvh-hierarchy-root-hips', hier.joints[0].name === 'Hips');
} catch (e) { check('bvh-hierarchy-walk', false, e.message); }

try {
  const { parseBVH } = await import('../js/mocap-bvh.js');
  ({ parsed } = parseBVH(bvhText, '02_01.bvh'));
  sampler = buildPoseSampler(hier, parsed);
  check('sampler-frames-344', sampler.frames === 344);
  check('sampler-root-hips', sampler.rootName === 'Hips');
  // BVH CMU không dùng mét (stature nghỉ ~23,6 đơn vị) -> sampler tự scale về 1,7 m.
  check('sampler-cmu-scale-normalized', sampler.scale > 0.05 && sampler.scale < 0.1, `scale=${sampler.scale}`);
  check('sampler-frame0-hips-meter-range', (() => { const p0 = sampler.sample(0).positions; return p0.Hips[1] > 0.5 && p0.Hips[1] < 1.5; })(), `Hips y=${sampler.sample(0).positions.Hips[1]}`);
  const p0 = sampler.sample(0).positions;
  check('sampler-frame0-feet-below-hips', p0.LeftFoot[1] < p0.Hips[1] && p0.RightFoot[1] < p0.Hips[1]);
  check('sampler-frame100-differs', (() => { const p1 = sampler.sample(100).positions; return Math.abs(p1.Hips[0] - p0.Hips[0]) > 0.01 || Math.abs(p1.Hips[2] - p0.Hips[2]) > 0.01; })());
  const angles = frameJointAngles(p0);
  check('angles-frame0-in-range',
    ['elbowL', 'elbowR', 'kneeL', 'kneeR'].every((k) => angles[k] === null || (angles[k] >= 0 && angles[k] <= 180)),
    JSON.stringify(angles));
  // Đi bộ: gối phải gập theo frame (frame 0 vs frame 40 khác nhau rõ).
  const a40 = frameJointAngles(sampler.sample(40).positions);
  check('angles-walk-knee-varies',
    angles.kneeR !== null && a40.kneeR !== null && Math.abs(a40.kneeR - angles.kneeR) > 1,
    `kneeR f0=${angles.kneeR} f40=${a40.kneeR}`);
} catch (e) { check('sampler-cmu-walk', false, e.message); }

// Retarget BVH CMU về chính skeleton nguồn (targetMapping null) phải mappable.
try {
  const { clip, res } = retargetBvhText(bvhText, '02_01.bvh', null, []);
  check('retarget-cmu-source-mappable', clip && clip.mappable === true && res.imported === 1,
    `mappable=${clip?.mappable} imported=${res.imported}`);
  check('retarget-cmu-frames', clip.frames === 344, `got ${clip?.frames}`);
  check('retarget-cmu-tracks', Array.isArray(clip.tracks) && clip.tracks.length > 0, `${clip.tracks?.length} tracks`);
} catch (e) { check('retarget-cmu-source', false, e.message); }

// Auto-map xương nhanvat2_Rigged.glb (đọc tên xương thật từ GLB) + retarget MonsterWalk lên đó.
try {
  const glbPath = '/home/hatch/workspace/nhanvat23/nhanvat2_Rigged.glb';
  let boneNames = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
  if (fs.existsSync(glbPath)) {
    const b = fs.readFileSync(glbPath);
    const len = b.readUInt32LE(12);
    const gltf = JSON.parse(b.slice(20, 20 + len).toString());
    boneNames = (gltf.nodes || []).filter((n) => n.name).map((n) => n.name);
  }
  const tm = autoTargetMapping(boneNames);
  check('automap-nhanvat2-coverage', tm.mapped >= 7, tm.summary);
  check('automap-nhanvat2-hips', tm.map.hips === 'Hips' || tm.map.hips === 'Hips');
  const mwText = fs.existsSync(MONSTER_WALK) ? fs.readFileSync(MONSTER_WALK, 'utf8') : null;
  if (!mwText) { check('retarget-monsterwalk-nhanvat2', false, 'MonsterWalk.bvh vắng ngoài repo'); }
  else {
    const { clip } = retargetBvhText(mwText, 'MonsterWalk.bvh', tm.map, []);
    check('retarget-monsterwalk-nhanvat2-mappable', clip && clip.mappable === true, `mappable=${clip?.mappable}`);
    check('retarget-monsterwalk-frames-144', clip.frames === 144, `got ${clip?.frames}`);
    // Xuất BVH đã gắn (7 khớp chính) rồi parse lại được.
    const mwHier = parseBvhHierarchy(mwText);
    const { parseBVH } = await import('../js/mocap-bvh.js');
    const { parsed: mwParsed } = parseBVH(mwText, 'MonsterWalk.bvh');
    const joints = sourceJointsForBvh(mwHier, mwParsed);
    check('source-joints-31', joints.length === 31, `got ${joints.length}`);
    const outText = clipToBVHText(clip, tm.map, joints);
    check('bvh-export-returns-text', typeof outText === 'string' && outText.length > 1000,
      `type=${typeof outText} len=${typeof outText === 'string' ? outText.length : 'n/a'} (buildBVH trả object {text,...} — phải lấy .text)`);
    const outHier = parseBvhHierarchy(outText);
    check('bvh-export-roundtrip-frames', outHier.frames === 144, `got ${outHier.frames}`);
    check('bvh-export-roundtrip-hierarchy', outHier.joints.length > 0 && outText.includes('HIERARCHY') && outText.includes('MOTION'));
    // BVH gốc MonsterWalk parse lại: 144 frame, 31 khớp, đơn vị mét (không scale).
    check('bvh-monsterwalk-144f-31j', mwHier.frames === 144 && mwHier.joints.filter((j) => !j.isEndSite).length === 31);
    const { parsed: mwParsed2 } = await import('../js/mocap-bvh.js').then((m) => m.parseBVH(mwText, 'MonsterWalk.bvh'));
    const mwSampler = buildPoseSampler(mwHier, mwParsed2);
    check('sampler-videoclip-scale-1', mwSampler.scale === 1, `scale=${mwSampler.scale}`);
    check('sampler-videoclip-hips-meter', (() => { const p = mwSampler.sample(0).positions; return p.Hips[1] > 0.5 && p.Hips[1] < 1.2; })(),
      `Hips y=${mwSampler.sample(0).positions.Hips[1]}`);
  }
} catch (e) { check('retarget-monsterwalk-nhanvat2', false, e.message); }

// bvhPath của CMU phải đúng từ thư mục tools/ (trang ở tools/*.html).
check('cmu-bvhpath-from-tools',
  CMU_CLIPS.every((c) => c.bvhPath.startsWith('../data/mocap/cmu-12/')
    && fs.existsSync(path.join(REPO, 'tools', c.bvhPath))),
  CMU_CLIPS.map((c) => c.bvhPath).join(', '));

// parseBvhHierarchy: file hỏng phải throw, không crash lặng.
check('bvh-parse-empty-throws', (() => { try { parseBvhHierarchy(''); return false; } catch { return true; } })());
check('bvh-parse-garbage-throws', (() => { try { parseBvhHierarchy('not a bvh at all'); return false; } catch { return true; } })());

// ---------- 10. thêm BVH của user ----------
{
  const res = addUserClip(CLIP_CATALOG, 'MyWalk.bvh', bvhText);
  check('add-user-clip-ok', res.ok === true && res.entry.source === 'user' && res.entry.frames === 344,
    res.error || `${res.entry?.frames} frames`);
  check('add-user-clip-not-in-catalog', CLIP_CATALOG.length === 17 && res.clips.length === 18);
  check('add-user-clip-has-bvhtext', typeof res.entry.bvhText === 'string' && res.entry.bvhText.length > 1000);
  check('add-user-clip-filterable', filterClips(res.clips, { source: 'user' }).length === 1);
  const bad = addUserClip(CLIP_CATALOG, 'bad.bvh', 'hello world');
  check('add-user-clip-bad-rejected', bad.ok === false && typeof bad.error === 'string');
}

// ---------- ghi kết quả ----------
const summary = { pass, fail, total: pass + fail, results };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${pass} PASS / ${fail} FAIL — wrote ${OUT}`);
process.exit(fail ? 1 : 0);
