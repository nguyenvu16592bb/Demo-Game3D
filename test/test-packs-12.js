// test-packs-12.js — three clone-original 12-clip packs (2026-11-29).
// 1) Structure: 5 packs / 81 clips; each new pack exactly 12 clips;
//    unique clip ids; durations > 0; animations field matches; every kind
//    exists in KIND_TRACKS; no two kinds share an identical track list.
// 2) Procedural generation for all 36 new clips: seam error 0,
//    frames >= 2, procedural flag set, all values finite.
// 3) Retarget smoke: generate Standard 64 + autoMap on the REAL
//    nhanvat2_NeckFix.glb (read-only, ~/workspace/nhanvat23 — no copy into
//    the repo), then generateRetarget for all 3 new packs and Apply.
// Run: node test/test-packs-12.js — writes test/test-packs-12.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, TOTAL_CLIPS, KIND_TRACKS, getPack, generateProceduralClip, clipSeamError, packJointsLabel } from '../js/packs.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { generateRetarget, applySelected } from '../js/retarget.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test', 'test-packs-12.json');
const NEW_PACK_IDS = ['basic-states-12', 'combat-12', 'wuxia-12'];
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) structure ----------
check('packs: 5 packs', PACKS.length === 5);
check('packs: TOTAL_CLIPS 81 (5+40+12+12+12)', TOTAL_CLIPS === 81);
const allClips = PACKS.flatMap((p) => p.clips);
check('packs: 81 clip records', allClips.length === 81);
const ids = allClips.map((c) => c.id);
check('packs: all 81 clip ids unique', new Set(ids).size === ids.length);
check('packs: every clip duration > 0', allClips.every((c) => typeof c.duration === 'number' && c.duration > 0));
check('packs: animations field matches clips.length for every pack',
  PACKS.every((p) => p.animations === p.clips.length),
  PACKS.map((p) => `${p.id}:${p.animations}/${p.clips.length}`).join(' '));
check('packs: every clip kind exists in KIND_TRACKS',
  allClips.every((c) => Object.prototype.hasOwnProperty.call(KIND_TRACKS, c.kind)),
  `kinds used: ${[...new Set(allClips.map((c) => c.kind))].length}`);
const kindSerials = Object.entries(KIND_TRACKS).map(([k, v]) => [k, JSON.stringify(v)]);
check('packs: no two kinds share an identical track list',
  new Set(kindSerials.map(([, s]) => s)).size === kindSerials.length,
  `${kindSerials.length} kinds`);
check('packs: every non-ease track uses integer cycles (natural seamless loop)',
  Object.entries(KIND_TRACKS).every(([, tracks]) => tracks.every((t) => t.ease || Number.isInteger(t.cycles))));

const newClips = [];
for (const pid of NEW_PACK_IDS) {
  const pack = getPack(pid);
  check(`pack ${pid}: exists with 12 clips`, !!pack && pack.clips.length === 12, pack ? `${pack.clips.length} clips` : 'missing');
  if (!pack) continue;
  check(`pack ${pid}: name is English (raw name from packs.json, like the old packs)`, /^[A-Za-z0-9 ]+$/.test(pack.name), pack.name);
  check(`pack ${pid}: sourceSkeletonJoints is 0 (no source FBX — not fabricated)`, pack.sourceSkeletonJoints === 0);
  check(`pack ${pid}: sourceSkeleton says Procedural / no source skeleton`, /Procedural/i.test(pack.sourceSkeleton) && /no source/i.test(pack.sourceSkeleton), pack.sourceSkeleton);
  newClips.push(...pack.clips);
}
check('new packs: 36 clips total', newClips.length === 36);

// ---------- 2) procedural generation for all 36 new clips ----------
let worstSeam = 0, minFrames = Infinity, badValues = [];
const perClip = {};
for (const c of newClips) {
  const pc = generateProceduralClip(c);
  const seam = clipSeamError(pc);
  worstSeam = Math.max(worstSeam, seam);
  minFrames = Math.min(minFrames, pc.frames);
  const finite = pc.tracks.every((t) => t.values.every((v) => Number.isFinite(v)) && t.times.length === t.values.length);
  if (!finite) badValues.push(c.id);
  perClip[c.id] = { kind: c.kind, duration: c.duration, frames: pc.frames, tracks: pc.tracks.length, seam, procedural: pc.procedural };
  check(`proc ${c.id}: seam 0, frames >= 2, procedural, finite values`,
    seam === 0 && pc.frames >= 2 && pc.procedural === true && finite,
    `kind=${c.kind} frames=${pc.frames} tracks=${pc.tracks.length} seam=${seam}`);
}
console.log(`  procedural summary: 36 clips, worst seam ${worstSeam}, min frames ${minFrames}, non-finite: ${badValues.length}`);

// ---------- 3) retarget smoke on the real NeckFix file (read-only) ----------
function meshPositions(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  let minY = Infinity, maxY = -Infinity;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
        positions.push(p);
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
  }
  return { positions, height: maxY - minY };
}
const neckFixPath = path.resolve(process.env.HOME, 'workspace/nhanvat23/nhanvat2_NeckFix.glb');
check('smoke: nhanvat2_NeckFix.glb exists (read-only)', fs.existsSync(neckFixPath));
const { positions, height } = meshPositions(neckFixPath);
const neck = checkNeckHeadGeometry(positions, height);
check('smoke: NeckFix neck geometry usable (real file)', neck.usable === true, `neck max ${neck.neck.max} verts, height ${height.toFixed(3)}m`);
const rig = generateRig('standard64', height);
check('smoke: generated Standard 64 = 64 joints', rig.jointCount === 64);
const mapping = autoMap(rig.joints.map((j) => j.name));
check('smoke: mapping 23/23', mapping.mapped === 23, mapping.summary);
console.log(`  mapping: ${mapping.summary}, coverage ${mapping.coverage}`);

const smoke = {};
for (const pid of NEW_PACK_IDS) {
  const pack = getPack(pid);
  const results = generateRetarget(pack.clips, {
    coverage: mapping.coverage, rigUsable: true, mapping,
    testRigScore: null, rigAccepted: false,
  });
  const byStatus = {};
  for (const r of results) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  const applied = applySelected(results, { confirmedReview: true });
  smoke[pid] = { byStatus, applied: applied.applied.length, blocked: applied.blocked.length };
  console.log(`  retarget ${pid}: ${JSON.stringify(byStatus)} · applied ${applied.applied.length}/12 (confirmed review)`);
  check(`smoke ${pid}: 0 FAIL / 0 BLOCKED (all 12 retarget)`,
    (byStatus.FAIL || 0) === 0 && (byStatus.BLOCKED || 0) === 0, JSON.stringify(byStatus));
  check(`smoke ${pid}: all 12 apply with confirmed review`,
    applied.applied.length === 12 && applied.blocked.length === 0,
    `applied ${applied.applied.length}, blocked ${applied.blocked.length}`);
}
check('smoke basic-states-12: basic_attack is REVIEW (kind attack rule)',
  generateRetarget([getPack('basic-states-12').clips.find((c) => c.id === 'basic_attack')], {
    coverage: mapping.coverage, rigUsable: true, mapping, testRigScore: null, rigAccepted: false,
  })[0].status === 'REVIEW');

check('packJointsLabel: sourced pack shows its real joint count',
  packJointsLabel(getPack('attack-melee')) === '161 joints', packJointsLabel(getPack('attack-melee')));
check('packJointsLabel: new procedural packs show "procedural", never "0 joints"',
  ['basic-states-12', 'combat-12', 'wuxia-12'].every((id) => packJointsLabel(getPack(id)) === 'procedural'),
  ['basic-states-12', 'combat-12', 'wuxia-12'].map((id) => packJointsLabel(getPack(id))).join(', '));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Three clone-original 12-clip packs (basic-states-12, combat-12, wuxia-12). All clips PROCEDURAL (sine-based, generated locally) — no source FBX; sourceSkeletonJoints is 0 for these packs. Retarget smoke ran generate + retarget on the real nhanvat2_NeckFix.glb (read-only): Standard 64 rig, mapping 23/23.',
  packs: PACKS.map((p) => ({ id: p.id, name: p.name, category: p.category, clips: p.clips.length, sourceSkeletonJoints: p.sourceSkeletonJoints })),
  totalClips: TOTAL_CLIPS,
  kinds: Object.keys(KIND_TRACKS).length,
  procedural: { clips: 36, worstSeam, minFrames, nonFinite: badValues, perClip },
  retargetSmoke: { file: 'nhanvat2_NeckFix.glb', height: +height.toFixed(4), neckUsable: neck.usable, rigJoints: rig.jointCount, mapping: mapping.summary, coverage: mapping.coverage, packs: smoke },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
