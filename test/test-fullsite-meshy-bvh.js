// test-fullsite-meshy-bvh.js — Node tests for the full-site fix round:
//   (1) meshy-pipeline Diagnose crash "Cannot read properties of undefined
//       (reading '1')" — collectDiagnosisFacts passed the sampled-points
//       array as `bbox` to checkGroundAndOrigin(bbox); the fixed call passes
//       the bbox only. (2) BVH export crash on 3 pages — callers passed the
//       whole {frames, dt} object from procClipToBVHFrames into buildBVH
//       ("frames is not iterable"), basicaccurig's rename made duplicate
//       names + self-parent ("Maximum call stack size exceeded"), and all
//       three callers did new Blob([bvhObject]) instead of bvh.text.
// Run: node test/test-fullsite-meshy-bvh.js
// No THREE, no DOM — pure modules only.
// Format: one line per check, final summary line "N PASS / M FAIL".
import { procClipToBVHFrames, buildBVH } from '../js/bvh-export.js';
import { EXPORT_PRESETS, renameJointsToExport } from '../js/basicaccurig-export.js';
import { checkGroundAndOrigin } from '../js/meshy-limits.js';
import { diagnoseCharacter } from '../js/meshy-cloud.js';
import { diagnoseRig5 } from '../js/meshy-examples.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';

let pass = 0, fail = 0;
const failedNames = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failedNames.push(name); console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
function throwsClear(name, fn, re) {
  try { fn(); check(name, false, 'không throw'); }
  catch (e) { check(name, re.test(e.message || ''), `throw: ${(e.message || '').slice(0, 100)}`); }
}

// ---------- fixtures ----------
const rig = generateRig('standard64', 1.7);
const map = autoMap(rig.joints.map((j) => j.name)).map;
// Procedural clip like the pages' (2 s, 24 frames, arm swing + hips bob).
const clip = {
  name: 'Walk', duration: 2, frames: 24,
  tracks: [
    { bone: 'hips', axis: 'y', unit: 'm', times: [0, 1, 2], values: [0, 0.02, 0] },
    { bone: 'armL', axis: 'z', times: [0, 1, 2], values: [0, 10, 0] },
    { bone: 'armR', axis: 'z', times: [0, 1, 2], values: [0, -10, 0] },
    { bone: 'legL', axis: 'x', times: [0, 1, 2], values: [0, 20, 0] },
  ],
};

// Minimal BVH parser: HIERARCHY + MOTION, frame/joint counts, row widths.
function parseBVH(text) {
  const lines = text.split('\n');
  const motionIdx = lines.findIndex((l) => l.trim() === 'MOTION');
  const joints = lines.filter((l) => /^(ROOT|JOINT) /.test(l.trim())).map((l) => l.trim().split(/\s+/)[1]);
  const frames = parseInt(((lines[motionIdx + 1] || '').match(/Frames:\s*(\d+)/) || [])[1], 10);
  const frameTime = parseFloat(((lines[motionIdx + 2] || '').match(/Frame Time:\s*([0-9.eE+-]+)/) || [])[1]);
  const rows = lines.slice(motionIdx + 3).filter((l) => l.trim().length);
  const channels = 6 + (joints.length - 1) * 3;
  const rowsOK = rows.length === frames && rows.every((r) => r.trim().split(/\s+/).length === channels);
  const maxRot = rows.reduce((m, r) => {
    const vals = r.trim().split(/\s+/).slice(3).map(Number);
    return Math.max(m, ...vals.map((v) => Math.abs(v)));
  }, 0);
  return { joints, frames, frameTime, rows, channels, rowsOK, maxRot, hasHierarchy: lines[0].trim() === 'HIERARCHY' };
}

// ---------- procClipToBVHFrames ----------
const sampled = procClipToBVHFrames(clip, map, rig.joints);
check('sample: returns {frames,dt} object', Array.isArray(sampled.frames) && typeof sampled.dt === 'number',
  `${sampled.frames.length} frames, dt=${sampled.dt}`);
check('sample: 24 frames', sampled.frames.length === 24);
check('sample: dt = duration/frames', Math.abs(sampled.dt - 2 / 24) < 1e-9, `dt=${sampled.dt}`);
throwsClear('sample: null clip throws clear error', () => procClipToBVHFrames(null, map, rig.joints), /thiếu tracks/);
throwsClear('sample: clip without tracks throws clear error', () => procClipToBVHFrames({}, map, rig.joints), /thiếu tracks/);
throwsClear('sample: empty joints throws clear error', () => procClipToBVHFrames(clip, map, []), /ít nhất 1 khớp/);
const noDur = procClipToBVHFrames({ ...clip, duration: undefined }, map, rig.joints);
check('sample: missing duration defaults to 24fps, no NaN', noDur.dt === 1 / 24 && Number.isFinite(noDur.frames[0].time), `dt=${noDur.dt}`);

// ---------- buildBVH: input shapes + options ----------
const viaObject = buildBVH(rig.joints, sampled); // old caller shape — used to throw "frames is not iterable"
const pObj = parseBVH(viaObject.text);
check('buildBVH: accepts {frames,dt} object form (old crash shape)', pObj.hasHierarchy && pObj.frames === 24 && pObj.rowsOK,
  `${pObj.frames} frames, ${pObj.joints.length} joints`);
const viaArray = buildBVH(rig.joints, sampled.frames, { dt: sampled.dt });
const pArr = parseBVH(viaArray.text);
check('buildBVH: accepts frame array + {dt}', pArr.frames === 24 && pArr.rowsOK && viaArray.joints === 64,
  `joints=${viaArray.joints}, channels=${viaArray.channels}`);
check('buildBVH: array and object forms give identical text', viaObject.text === viaArray.text);
const viaFrameTime = buildBVH(rig.joints, sampled.frames, { frameTime: 0.05 });
check('buildBVH: honors opts.frameTime (app.js pattern)', Math.abs(parseBVH(viaFrameTime.text).frameTime - 0.05) < 1e-9,
  `Frame Time=${parseBVH(viaFrameTime.text).frameTime}`);
const viaFps = buildBVH(rig.joints, sampled.frames, { fps: 30 });
check('buildBVH: honors opts.fps', Math.abs(parseBVH(viaFps.text).frameTime - 1 / 30) < 1e-6,
  `Frame Time=${parseBVH(viaFps.text).frameTime}`);
// Tên khớp có khoảng trắng (preset Unity: 'Left Upper Arm') phải in ra dạng
// 1 token ('Left_Upper_Arm') để parser BVH chuẩn đọc đúng tên.
const spacedJoints = [
  { name: 'Hips', parent: null, position: [0, 1, 0] },
  { name: 'Left Upper Arm', parent: 'Hips', position: [0.2, 1.4, 0] },
  { name: 'Left Hand', parent: 'Left Upper Arm', position: [0.4, 1.4, 0] },
];
const spacedBVH = buildBVH(spacedJoints, sampled.frames, { dt: sampled.dt });
const spacedNames = spacedBVH.text.split('\n').filter((l) => /^\s*(ROOT|JOINT)\s+/.test(l))
  .map((l) => l.trim().replace(/^(ROOT|JOINT)\s+/, ''));
check('buildBVH: spaced joint names print as single tokens',
  spacedNames.includes('Left_Upper_Arm') && spacedNames.includes('Left_Hand') && spacedNames.every((n) => !/\s/.test(n)),
  spacedNames.join(', '));
check('buildBVH: spaced-name output still parses', parseBVH(spacedBVH.text).rowsOK);
throwsClear('buildBVH: empty frames array throws clear error', () => buildBVH(rig.joints, []), /frames rỗng/);
throwsClear('buildBVH: null frames throws clear error', () => buildBVH(rig.joints, null), /frames rỗng/);
throwsClear('buildBVH: frames object without .frames throws clear error', () => buildBVH(rig.joints, { dt: 0.04 }), /frames rỗng/);
throwsClear('buildBVH: empty joints throws clear error', () => buildBVH([], sampled.frames), /ít nhất 1 khớp/);

// ---------- buildBVH: hostile joint lists must terminate ----------
const cyclic = [
  { name: 'Hips', parent: null, position: [0, 1, 0] },
  { name: 'Spine', parent: 'Spine', position: [0, 1.2, 0] }, // self-parent (old Unity rename)
  { name: 'Chest', parent: 'Spine', position: [0, 1.4, 0] },
  { name: 'Chest', parent: 'Chest', position: [0, 1.5, 0] }, // duplicate name + self-parent
];
let cyclicOK = false, cyclicParsed = null;
try { const b = buildBVH(cyclic, sampled.frames, { dt: sampled.dt }); cyclicParsed = parseBVH(b.text); cyclicOK = true; } catch (e) { cyclicOK = false; }
check('buildBVH: self-parent/duplicate-name joints terminate (no stack overflow)', cyclicOK,
  cyclicParsed ? `parsed ${cyclicParsed.joints.length} joints, rowsOK=${cyclicParsed.rowsOK}` : 'threw');
const loop2 = [
  { name: 'A', parent: 'B', position: [0, 1, 0] },
  { name: 'B', parent: 'A', position: [0, 1.1, 0] },
];
let loopOK = false, loopDetail = '';
try { buildBVH(loop2, sampled.frames, { dt: sampled.dt }); loopOK = true; loopDetail = 'emitted'; }
catch (e) { loopOK = /no root joint/.test(e.message || ''); loopDetail = `clear error: ${(e.message || '').slice(0, 60)}`; }
check('buildBVH: 2-joint parent cycle terminates (output or clear "no root joint")', loopOK, loopDetail);

// ---------- renameJointsToExport: unique names, no self-parent ----------
for (const presetId of Object.keys(EXPORT_PRESETS)) {
  const renamed = renameJointsToExport(rig.joints, map, presetId);
  const names = renamed.map((j) => j.name);
  const unique = new Set(names).size === names.length;
  const selfParent = renamed.filter((j) => j.parent === j.name);
  const parentsExist = renamed.every((j) => !j.parent || names.includes(j.parent));
  check(`rename: ${presetId} unique names, no self-parent, parents exist`,
    unique && selfParent.length === 0 && parentsExist,
    `${names.length} joints, dupes=${names.length - new Set(names).size}`);
}
const renamedUnity = renameJointsToExport(rig.joints, map, 'unity');
check('rename: unity keeps Spine for spine, Spine02 for spine2 (not a dupe)',
  renamedUnity.find((j) => j.name === 'Spine') && renamedUnity.some((j) => j.name === 'Spine02'),
  renamedUnity.filter((j) => /Spine/.test(j.name)).map((j) => `${j.name}<=${j.parent}`).join(', '));
const renamedUnknown = renameJointsToExport(rig.joints, map, 'no-such-preset');
check('rename: unknown preset keeps original names', renamedUnknown.every((j, i) => j.name === rig.joints[i].name));

// ---------- full basicaccurig handler path (rename + translated role map) ----------
function translateRoleMap(joints, renamed, roleMap) {
  const byOrig = new Map(joints.map((j, i) => [j.name, renamed[i].name]));
  const out = {};
  for (const [role, bone] of Object.entries(roleMap || {})) {
    if (bone && byOrig.has(bone)) out[role] = byOrig.get(bone);
  }
  return out;
}
const renamedMap = translateRoleMap(rig.joints, renamedUnity, map);
const s2 = procClipToBVHFrames(clip, renamedMap, renamedUnity);
const b2 = buildBVH(renamedUnity, s2.frames, { dt: s2.dt });
const p2 = parseBVH(b2.text);
check('bac path: BVH parses (HIERARCHY+MOTION, 24 frames, 64 joints, 195 channels)',
  p2.hasHierarchy && p2.frames === 24 && p2.joints.length === 64 && p2.channels === 195 && p2.rowsOK,
  `frames=${p2.frames} joints=${p2.joints.length} channels=${p2.channels} rowsOK=${p2.rowsOK}`);
check('bac path: translated role map keeps real motion (arm swing non-zero)',
  p2.maxRot > 5, `max |rotation|=${p2.maxRot.toFixed(1)}°`);
const sUntranslated = procClipToBVHFrames(clip, map, renamedUnity); // old handler bug: original names vs renamed joints
const bUntranslated = buildBVH(renamedUnity, sUntranslated.frames, { dt: sUntranslated.dt });
check('bac path: UNtranslated role map would export a frozen clip (all rotations 0)',
  parseBVH(bUntranslated.text).maxRot === 0, 'max |rotation|=0 — proves the map must be translated');

// ---------- full meshy handler path (no rename, original names) ----------
const s3 = procClipToBVHFrames(clip, map, rig.joints);
const b3 = buildBVH(rig.joints, s3.frames, { dt: s3.dt });
const p3 = parseBVH(b3.text);
check('meshy path: BVH parses, 24 frames, real motion',
  p3.hasHierarchy && p3.frames === 24 && p3.rowsOK && p3.maxRot > 5,
  `frames=${p3.frames} maxRot=${p3.maxRot.toFixed(1)}°`);

// ---------- Diagnose: fixed call shape checkGroundAndOrigin(bbox) ----------
const grounded = { min: [-0.3, 0, -0.2], max: [0.3, 1.0, 0.2], size: [0.6, 1.0, 0.4] };
const floating = { min: [-0.3, 0.15, -0.2], max: [0.3, 1.15, 0.2], size: [0.6, 1.0, 0.4] };
const g1 = checkGroundAndOrigin(grounded);
check('diagnose: grounded bbox -> needsFix false', g1.needsFix === false && g1.feetY === 0,
  `feetY=${g1.feetY}, centered=${g1.centered}`);
const g2 = checkGroundAndOrigin(floating);
check('diagnose: floating bbox (feet Y=0.15) -> needsFix true', g2.needsFix === true && g2.feetY === 0.15,
  g2.detail.slice(0, 80));
const g3 = checkGroundAndOrigin(null);
check('diagnose: null bbox does not throw', g3.needsFix === false && g3.detail.length > 0);
const cleanFacts = {
  extraMeshes: 0, flareRatio: 1, groundNeedsFix: false, tris: 50000,
  unweighted: 0, maxDev: 0, mappingCoverage: 1, testRigPoses: 14,
};
check('diagnose: clean facts -> diagnoseCharacter finds nothing', diagnoseCharacter(cleanFacts).length === 0);
const badFacts = { ...cleanFacts, groundNeedsFix: true, tris: 400000, extraMeshes: 2, flareRatio: 2.5 };
const badList = diagnoseCharacter(badFacts);
check('diagnose: bad facts -> diagnoseCharacter finds floating + tearing + stuck',
  badList.length === 3 && badList.some((d) => d.id === 'floating'),
  badList.map((d) => d.id).join(','));
const rig5Facts = { ...cleanFacts, poseStandard: true, asymmetric: false };
check('diagnose: clean facts -> diagnoseRig5 finds nothing', diagnoseRig5(rig5Facts).length === 0);
const rig5Bad = diagnoseRig5({ ...cleanFacts, poseStandard: false, asymmetric: true, groundNeedsFix: true });
check('diagnose: bad facts -> diagnoseRig5 finds collapse + asymmetric + floor',
  rig5Bad.length === 3 && rig5Bad.some((d) => d.id === 'collapse'),
  rig5Bad.map((d) => d.id).join(','));

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (failedNames.length) console.log('FAILED: ' + failedNames.join(', '));
