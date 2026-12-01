// test-mocap-track-count.js — BOSS1-WALK-FIX, lỗi 2: đếm sai số track clip
// + thiếu danh sách track (docs/BOSS1-WALK-TRACK-COUNT.md).
// Asserts on REAL files (read-only) + one synthetic Blender-style fixture:
//  - importMocap records EVERY source channel (sourceChannelCount /
//    sourceChannels: bone, type, keyframes, amplitude, converted/dropped)
//    at import time, before conversion;
//  - the UI count (what js/app.js line ~295 now passes to 'mocap.meta')
//    equals the file's channel count, not the converted-track count;
//  - conversion does not drop a channel with real motion whose bone maps
//    to a playback key (boss1 Walk: UpperArm 28 deg, UpperLeg 44 deg);
//  - dropped-with-motion channels (calf/foot, no playback key by design)
//    are still LISTED with their amplitude, never silently lost;
//  - i18n keys for the track table exist in vi + en;
//  - the track-table container + render wiring exist in animation.html / app.js.
// Run: node test/test-mocap-track-count.js
//   (reads ~/workspace/boss1-smooth/*.glb, ~/workspace/motion-clips/cmu-12/*.bvh
//   and ~/workspace/user/files/*.fbx read-only; the Mixamo FBX part needs the
//   three r160 FBXLoader from ~/workspace/basicrig-human-test/node_modules —
//   if it is unavailable that part SKIPs instead of failing;
//   writes test/test-mocap-track-count.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor } from './glb-read.js';
import { parseBVH, bvhBoneToRole } from '../js/mocap-bvh.js';
import {
  importMocap, sourceBoneToRole, PLAYBACK_ROLES,
} from '../js/mocap-import.js';
import { eulerToQuatXYZ } from '../js/clip-tracks.js';
import { t, I18N } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-mocap-track-count.json');
const BOSS1 = path.resolve(process.env.HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
const BVH_FILE = path.resolve(process.env.HOME, 'workspace/motion-clips/cmu-12/02_01.bvh');
const MIXAMO_FBX = path.resolve(process.env.HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx');
let pass = 0, fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;
// The value js/app.js passes to 'mocap.meta' as {tracks} (line ~295).
const uiTrackCount = (c) => c.sourceChannelCount ?? c.tracks.length;
const qDeg = (x, y, z) => eulerToQuatXYZ([x, y, z]);
function quatTrack(name, keys) {
  const times = [], values = [];
  for (const [t, x, y, z] of keys) { times.push(t); values.push(...qDeg(x, y, z)); }
  return { name, times, values };
}
function findChannel(c, bone, type) {
  return (c.sourceChannels || []).find((ch) => ch.bone === bone && ch.type === type);
}
// Max rotation swing (deg) of one converted bone over the clip: max
// angular deviation from its FIRST keyframe — the same measure as
// trackAmplitude on the source channel. (NOT peak-vs-identity: the bind
// rest pose sits mid-swing on boss1, so peak-vs-identity is half the swing
// even though the full motion is preserved.)
function convertedSwingRange(clip, key) {
  const axes = {};
  for (const tr of clip.tracks) {
    if (tr.bone === key && tr.unit === 'deg') axes[tr.axis] = tr;
  }
  if (!axes.x || !axes.y || !axes.z) return null;
  const q0 = eulerToQuatXYZ([axes.x.values[0], axes.y.values[0], axes.z.values[0]]);
  let max = 0;
  for (let i = 0; i < axes.x.times.length; i++) {
    const q = eulerToQuatXYZ([axes.x.values[i], axes.y.values[i], axes.z.values[i]]);
    const d = Math.min(1, Math.abs(q[0] * q0[0] + q[1] * q0[1] + q[2] * q0[2] + q[3] * q0[3]));
    max = Math.max(max, (2 * Math.acos(d) * 180) / Math.PI);
  }
  return max;
}

// ---------- 0. role lookup: Blender dot names + Mixamo unchanged ----------
check('sourceBoneToRole: UpperArm.L -> upperArmL, UpperLeg.L -> thighL, LowerLeg.R -> calfR',
  sourceBoneToRole('UpperArm.L') === 'upperArmL' && sourceBoneToRole('UpperLeg.L') === 'thighL'
  && sourceBoneToRole('LowerLeg.R') === 'calfR',
  `UpperArm.L=${sourceBoneToRole('UpperArm.L')} UpperLeg.L=${sourceBoneToRole('UpperLeg.L')} LowerLeg.R=${sourceBoneToRole('LowerLeg.R')}`);
check('sourceBoneToRole: Shoulder.L -> shoulderL, Foot.L -> footL, Hand.R -> handR',
  sourceBoneToRole('Shoulder.L') === 'shoulderL' && sourceBoneToRole('Foot.L') === 'footL'
  && sourceBoneToRole('Hand.R') === 'handR');
check('sourceBoneToRole: Mixamo exact names unchanged (LeftArm, Hips, fingers null)',
  sourceBoneToRole('mixamorig:LeftArm') === 'upperArmL' && sourceBoneToRole('mixamorigHips') === 'hips'
  && sourceBoneToRole('LeftHandIndex1') === null && sourceBoneToRole('Armature') === null
  && sourceBoneToRole('mixamorigRoot') === null);
check('PLAYBACK_ROLES covers the 7 playback keys (hips/spine-chain/arms/legs/head)',
  PLAYBACK_ROLES.has('hips') && PLAYBACK_ROLES.has('spine') && PLAYBACK_ROLES.has('chest')
  && PLAYBACK_ROLES.has('upperArmL') && PLAYBACK_ROLES.has('thighR') && PLAYBACK_ROLES.has('head')
  && !PLAYBACK_ROLES.has('neck') && !PLAYBACK_ROLES.has('calfL') && !PLAYBACK_ROLES.has('footL'));

// ---------- A. synthetic Blender-style fixture: 22 bones x 3 props, 3 keys ----------
const BONES = ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Hand.L',
  'Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Hand.R',
  'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toe.L',
  'UpperLeg.R', 'LowerLeg.R', 'Foot.R', 'Toe.R'];
const SWING_X = {
  Hips: 6, Spine: 3, Chest: 2, 'UpperArm.L': 28, 'UpperArm.R': 28,
  'LowerArm.L': 2.9, 'LowerArm.R': 2.3, 'UpperLeg.L': 44, 'UpperLeg.R': 44,
  'LowerLeg.L': 20.8, 'LowerLeg.R': 20.9, 'Foot.L': 20.2, 'Foot.R': 20.2,
};
const synthTracks = [];
for (const b of BONES) {
  const amp = SWING_X[b] || 0;
  synthTracks.push(quatTrack(`${b}.quaternion`, [[0, 0, 0, 0], [0.685, amp, 0, 0], [1.37, 0, 0, 0]]));
  const y = b === 'Hips' ? [0, 1.0, 0, 0, 1.0109, 0, 0, 1.0, 0] : [0, 0, 0, 0, 0, 0, 0, 0, 0];
  synthTracks.push({ name: `${b}.position`, times: [0, 0.685, 1.37], values: y });
  synthTracks.push({ name: `${b}.scale`, times: [0, 0.685, 1.37], values: [1, 1, 1, 1, 1, 1, 1, 1, 1] });
}
const synthRest = {};
for (const b of BONES) synthRest[b] = { quaternion: [0, 0, 0, 1], position: [0, 0, 0] };
synthRest.Hips.position = [0, 1.0, 0];
const synth = importMocap({
  fileName: 'boss1-synth.glb', restPose: synthRest, sourceBones: BONES,
  animations: [{ name: 'Walk', duration: 1.37, tracks: synthTracks }],
}, {}).clips[0];
check('synthetic 66ch: sourceChannelCount is 66 (not converted-track count)',
  synth.sourceChannelCount === 66, `sourceChannelCount=${synth.sourceChannelCount} converted=${synth.tracks.length}`);
check('synthetic 66ch: sourceChannels lists all 66 (22 rotation + 22 translation + 22 scale)',
  synth.sourceChannels.length === 66
  && synth.sourceChannels.filter((c) => c.type === 'rotation').length === 22
  && synth.sourceChannels.filter((c) => c.type === 'translation').length === 22
  && synth.sourceChannels.filter((c) => c.type === 'scale').length === 22,
  synth.sourceChannels.map((c) => c.type).join(',').slice(0, 60) + '…');
check('synthetic 66ch: every channel has 3 keyframes',
  synth.sourceChannels.every((c) => c.keyframes === 3));
check('synthetic 66ch: UI count is 66 (what the page shows)',
  uiTrackCount(synth) === 66, `ui=${uiTrackCount(synth)}`);
check('synthetic 66ch: converted tracks are 22 (7 keys x 3 + hips-y)',
  synth.tracks.length === 22 && synth.stats.convertedTracks === 22,
  synth.tracks.map((t) => `${t.bone}.${t.axis}`).join(' '));
check('synthetic 66ch: UpperArm.L 28deg + UpperLeg.L 44deg CONVERTED (real motion kept)',
  findChannel(synth, 'UpperArm.L', 'rotation')?.amplitude === 28
  && findChannel(synth, 'UpperArm.L', 'rotation')?.status === 'converted'
  && findChannel(synth, 'UpperLeg.L', 'rotation')?.amplitude === 44
  && findChannel(synth, 'UpperLeg.L', 'rotation')?.status === 'converted',
  `UpperArm.L=${JSON.stringify(findChannel(synth, 'UpperArm.L', 'rotation'))}`);
check('synthetic 66ch: converted armL/legL swing range matches the source swing (28 / 44 deg)',
  near(convertedSwingRange(synth, 'armL'), 28) && near(convertedSwingRange(synth, 'legL'), 44),
  `armL swing=${convertedSwingRange(synth, 'armL')?.toFixed(1)} legL swing=${convertedSwingRange(synth, 'legL')?.toFixed(1)}`);
check('synthetic 66ch: calf/foot 20deg are LISTED as dropped/no-playback-key, not lost',
  findChannel(synth, 'LowerLeg.L', 'rotation')?.amplitude === 20.8
  && findChannel(synth, 'LowerLeg.L', 'rotation')?.status === 'dropped'
  && findChannel(synth, 'LowerLeg.L', 'rotation')?.reason === 'no-playback-key'
  && findChannel(synth, 'Foot.L', 'rotation')?.amplitude === 20.2
  && findChannel(synth, 'Foot.L', 'rotation')?.status === 'dropped',
  `calf=${JSON.stringify(findChannel(synth, 'LowerLeg.L', 'rotation'))}`);
check('synthetic 66ch: Root rotation dropped/unmapped-bone, all scale dropped/scale-not-animated',
  findChannel(synth, 'Root', 'rotation')?.status === 'dropped'
  && findChannel(synth, 'Root', 'rotation')?.reason === 'unmapped-bone'
  && synth.sourceChannels.filter((c) => c.type === 'scale').every((c) => c.status === 'dropped' && c.reason === 'scale-not-animated' && c.amplitude === 0));
check('synthetic 66ch: Hips translation 10.9mm converted, other translations dropped',
  findChannel(synth, 'Hips', 'translation')?.amplitude === 10.9
  && findChannel(synth, 'Hips', 'translation')?.status === 'converted'
  && synth.sourceChannels.filter((c) => c.type === 'translation' && c.bone !== 'Hips')
    .every((c) => c.status === 'dropped' && c.reason === 'only-hips-position-played'));
check('synthetic 66ch: stats used 22 / ignored 44 (was 6/60 before the fix)',
  synth.stats.usedTracks === 22 && synth.stats.ignoredTracks === 44,
  JSON.stringify(synth.stats));

// ---------- B. REAL boss1 Walk GLB ----------
const gltf = parseGLB(BOSS1);
const walk = gltf.json.animations.find((a) => a.name === 'Walk');
const skinJoints = gltf.json.skins[0].joints.map((ji) => gltf.json.nodes[ji].name);
const restPose = {};
for (const n of gltf.json.nodes) {
  if (n.name) restPose[n.name] = { quaternion: n.rotation || [0, 0, 0, 1], position: n.translation || [0, 0, 0] };
}
const propOf = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
const walkTracks = walk.channels.map((ch) => {
  const node = gltf.json.nodes[ch.target.node];
  const s = walk.samplers[ch.sampler];
  return {
    name: `${node.name}.${propOf[ch.target.path]}`,
    times: [...readAccessor(gltf, s.input).data],
    values: [...readAccessor(gltf, s.output).data],
  };
});
const walkClip = importMocap({
  fileName: 'boss1_rigged_14clips_SMOOTHED.glb', restPose, sourceBones: skinJoints,
  animations: [{ name: 'Walk', duration: 1.37, tracks: walkTracks }],
}, {}).clips[0];
check('real boss1 Walk: file has 66 GLB channels, record counts 66',
  walk.channels.length === 66 && walkClip.sourceChannelCount === 66,
  `file=${walk.channels.length} record=${walkClip.sourceChannelCount}`);
check('real boss1 Walk: UI count is 66 (was 10 before the fix)',
  uiTrackCount(walkClip) === 66, `ui=${uiTrackCount(walkClip)} converted=${walkClip.tracks.length}`);
check('real boss1 Walk: table lists all 66 rows, every channel 42 keyframes',
  walkClip.sourceChannels.length === 66
  && walkClip.sourceChannels.every((c) => c.keyframes === 42));
check('real boss1 Walk: converted tracks are 22, duration 1.37s, 42 frames',
  walkClip.tracks.length === 22 && near(walkClip.duration, 1.37, 0.01) && walkClip.frames === 42,
  `converted=${walkClip.tracks.length} duration=${walkClip.duration} frames=${walkClip.frames}`);
check('real boss1 Walk: UpperArm.L/R amplitude 28.0deg converted, UpperLeg.L/R 44.0deg converted',
  near(findChannel(walkClip, 'UpperArm.L', 'rotation')?.amplitude, 28)
  && findChannel(walkClip, 'UpperArm.L', 'rotation')?.status === 'converted'
  && near(findChannel(walkClip, 'UpperArm.R', 'rotation')?.amplitude, 28)
  && near(findChannel(walkClip, 'UpperLeg.L', 'rotation')?.amplitude, 44)
  && findChannel(walkClip, 'UpperLeg.L', 'rotation')?.status === 'converted',
  `UpperArm.L=${JSON.stringify(findChannel(walkClip, 'UpperArm.L', 'rotation'))} UpperLeg.L=${JSON.stringify(findChannel(walkClip, 'UpperLeg.L', 'rotation'))}`);
check('real boss1 Walk: converted armL/legL swing range matches source swing (~28 / ~44 deg)',
  near(convertedSwingRange(walkClip, 'armL'), 28, 1.5) && near(convertedSwingRange(walkClip, 'legL'), 44, 1.5),
  `armL swing=${convertedSwingRange(walkClip, 'armL')?.toFixed(1)} legL swing=${convertedSwingRange(walkClip, 'legL')?.toFixed(1)}`);
check('real boss1 Walk: calf 20.8deg + foot 20.2deg LISTED dropped/no-playback-key',
  near(findChannel(walkClip, 'LowerLeg.L', 'rotation')?.amplitude, 20.8)
  && findChannel(walkClip, 'LowerLeg.L', 'rotation')?.status === 'dropped'
  && near(findChannel(walkClip, 'Foot.L', 'rotation')?.amplitude, 20.2)
  && findChannel(walkClip, 'Foot.L', 'rotation')?.status === 'dropped',
  `calf=${JSON.stringify(findChannel(walkClip, 'LowerLeg.L', 'rotation'))}`);
check('real boss1 Walk: Hips translation 10.9mm converted; only Root is unmapped',
  near(findChannel(walkClip, 'Hips', 'translation')?.amplitude, 10.9)
  && findChannel(walkClip, 'Hips', 'translation')?.status === 'converted'
  && JSON.stringify(walkClip.unmappedSourceBones) === JSON.stringify(['Root']),
  `unmapped=${walkClip.unmappedSourceBones.join(',')}`);

// ---------- C. REAL CMU BVH 02_01.bvh ----------
// "Channel" here = one (joint, property) track — the same unit as a GLB
// channel / THREE track, and the unit parseBVH emits: one rotation track
// per joint + one position track for the root. Counted independently from
// the HIERARCHY text (ROOT/JOINT lines). The file ALSO carries 96 scalar
// CHANNELS values per frame (31 joints: root 6 + 30 x 3) — those are the
// components inside the 32 tracks, not 96 separate tracks.
const bvhText = fs.readFileSync(BVH_FILE, 'utf8');
const bvhJoints = (bvhText.match(/^\s*(ROOT|JOINT)\s+\w+/gm) || []).length;
const fileChannels = bvhJoints + 1; // 31 rotation tracks + 1 root position track
const scalarChannels = [...bvhText.matchAll(/CHANNELS\s+(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
const bvhFrames = Number((bvhText.match(/Frames:\s*(\d+)/) || [])[1] || 0);
const { parsed: bvhParsed } = parseBVH(bvhText, '02_01.bvh');
const bvhClip = importMocap(bvhParsed, { boneToRole: bvhBoneToRole }).clips[0];
check('real CMU 02_01.bvh: parsed track count equals independent file channel count',
  bvhParsed.animations[0].tracks.length === fileChannels,
  `parsed=${bvhParsed.animations[0].tracks.length} file=${fileChannels} (${bvhJoints} joints + root position; ${scalarChannels} scalar CHANNELS values) frames=${bvhFrames}`);
check('real CMU 02_01.bvh: record counts all file channels, UI count matches file',
  bvhClip.sourceChannelCount === fileChannels
  && bvhClip.sourceChannels.length === fileChannels
  && uiTrackCount(bvhClip) === fileChannels,
  `record=${bvhClip.sourceChannelCount} ui=${uiTrackCount(bvhClip)} converted=${bvhClip.tracks.length}`);
check('real CMU 02_01.bvh: every listed channel has the file frame count',
  bvhClip.sourceChannels.every((c) => c.keyframes === bvhFrames),
  `frames=${bvhFrames}`);
check('real CMU 02_01.bvh: converted tracks are only 7-key bones',
  bvhClip.mappable && bvhClip.tracks.length > 0
  && bvhClip.tracks.every((tr) => ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head'].includes(tr.bone)),
  `converted=${bvhClip.tracks.length} bones=${[...new Set(bvhClip.tracks.map((t) => t.bone))].join(',')}`);

// ---------- D. REAL Mixamo FBX (best-effort: needs three r160 FBXLoader) ----------
let fbxSkipped = null;
try {
  globalThis.window = { URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} } };
  globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, setAttribute() {} }), createElement: () => ({ style: {}, getContext: () => null }) };
  const { FBXLoader } = await import('file:///home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm/loaders/FBXLoader.js');
  const buf = fs.readFileSync(MIXAMO_FBX);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const anim = obj.animations[0];
  const fbxBones = [];
  const fbxRest = {};
  obj.traverse((o) => {
    if (o.isBone) {
      fbxBones.push(o.name);
      fbxRest[o.name] = {
        quaternion: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w],
        position: [o.position.x, o.position.y, o.position.z],
      };
    }
  });
  const fbxClip = importMocap({
    fileName: 'nhanvat2_1_mixamo_202228-28230600.fbx', restPose: fbxRest, sourceBones: fbxBones,
    animations: [{
      name: anim.name, duration: anim.duration,
      tracks: anim.tracks.map((tr) => ({ name: tr.name, times: [...tr.times], values: [...tr.values] })),
    }],
  }, {}).clips[0];
  check('real Mixamo FBX: file has 35 THREE tracks, record counts 35, UI count 35',
    anim.tracks.length === 35 && fbxClip.sourceChannelCount === 35 && uiTrackCount(fbxClip) === 35,
    `file=${anim.tracks.length} record=${fbxClip.sourceChannelCount} ui=${uiTrackCount(fbxClip)} converted=${fbxClip.tracks.length}`);
  check('real Mixamo FBX: table lists all 35 rows with bone/type/keyframes/amplitude',
    fbxClip.sourceChannels.length === 35
    && fbxClip.sourceChannels.every((c) => c.bone && c.type && c.keyframes >= 1 && c.amplitude !== undefined && c.status),
    `rows=${fbxClip.sourceChannels.length}`);
} catch (e) {
  fbxSkipped = String(e && e.message ? e.message : e);
  console.log(`SKIP  Mixamo FBX (three FBXLoader unavailable): ${fbxSkipped}`);
}

// ---------- E. i18n keys + UI wiring (static, no browser needed) ----------
const TRACK_KEYS = ['mocap.trackTable.title', 'mocap.trackTable.bone', 'mocap.trackTable.type',
  'mocap.trackTable.keys', 'mocap.trackTable.amp', 'mocap.trackTable.status',
  'mocap.trackTable.rotation', 'mocap.trackTable.translation', 'mocap.trackTable.scale',
  'mocap.trackTable.converted', 'mocap.trackTable.dropped', 'mocap.trackTable.note',
  'mocap.trackTable.r.unmapped-bone', 'mocap.trackTable.r.no-playback-key',
  'mocap.trackTable.r.scale-not-animated', 'mocap.trackTable.r.only-hips-position-played',
  'mocap.trackTable.r.duplicate-role-bone', 'mocap.trackTable.r.track-single-keyframe'];
check('i18n: all mocap.trackTable.* keys exist in vi and en',
  TRACK_KEYS.every((k) => I18N.vi[k] !== undefined && I18N.en[k] !== undefined),
  `missing vi: ${TRACK_KEYS.filter((k) => I18N.vi[k] === undefined).join(',') || 'none'}; en: ${TRACK_KEYS.filter((k) => I18N.en[k] === undefined).join(',') || 'none'}`);
check('i18n: track-table title renders the 66 count (vi)',
  t('vi', 'mocap.trackTable.title', { name: 'Walk', n: 66, converted: 22 }).includes('66')
  && t('en', 'mocap.trackTable.title', { name: 'Walk', n: 66, converted: 22 }).includes('66'));
const appJs = fs.readFileSync(path.join(DIR, '..', 'js', 'app.js'), 'utf8');
const animHtml = fs.readFileSync(path.join(DIR, '..', 'tools', 'animation.html'), 'utf8');
check('UI wiring: app.js counts sourceChannelCount in mocap.meta + renders the track table',
  appJs.includes('c.sourceChannelCount ?? c.tracks.length')
  && appJs.includes('function renderTrackTable()')
  && appJs.includes('renderTrackTable();'));
check('UI wiring: animation.html has the track-table container + horizontal scroll (no overflow at 390px)',
  animHtml.includes('id="track-table-wrap"') && animHtml.includes('id="track-table-body"')
  && animHtml.includes('overflow-x:auto') && animHtml.includes('id="track-table-title"'));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  pass, fail,
  synthetic66: { sourceChannelCount: synth.sourceChannelCount, converted: synth.tracks.length, stats: synth.stats },
  boss1Walk: { fileChannels: walk.channels.length, sourceChannelCount: walkClip.sourceChannelCount, ui: uiTrackCount(walkClip), converted: walkClip.tracks.length, frames: walkClip.frames },
  cmu0201: { fileChannels, sourceChannelCount: bvhClip.sourceChannelCount, ui: uiTrackCount(bvhClip), converted: bvhClip.tracks.length, frames: bvhFrames },
  mixamoFbx: fbxSkipped ? { skipped: fbxSkipped } : { fileTracks: 35 },
  checks: results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
