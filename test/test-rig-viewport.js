// test-rig-viewport.js — test the generated-rig viewport overlay data
// (js/rig-overlay.js, pure) + the real nv2 NeckFix file (read-only).
// The overlay draws a generated rig (no THREE bones in the scene) as one dot
// per joint + one segment per parent -> child pair. Run: node test/test-rig-viewport.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRig, PROFILES } from '../js/rig.js';
import { buildRigOverlayData, checkOverlayInBBox, jointRadius, boneRadius, OVERLAY_COLORS } from '../js/rig-overlay.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-rig-viewport.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23/nhanvat2_NeckFix.glb');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- pure overlay data, all 3 profiles ----------
for (const pid of ['basic35', 'standard64', 'advanced133']) {
  const rig = generateRig(pid, 1.0);
  const d = buildRigOverlayData(rig.joints);
  check(`${pid}: joint count`, rig.joints.length === PROFILES[pid].joints, `${rig.joints.length} joints`);
  check(`${pid}: one point per joint`, d.points.length === rig.joints.length, `${d.points.length} points`);
  const withParent = rig.joints.filter((j) => j.parent).length;
  check(`${pid}: one segment per joint with a parent`, d.segments.length === withParent, `${d.segments.length} segments / ${withParent} with parent`);
  check(`${pid}: exactly one root`, d.rootCount === 1, `roots: ${d.rootCount}`);
  check(`${pid}: every non-root joint has exactly one segment`,
    rig.joints.filter((j) => j.parent).every((j) => d.segments.filter((s) => s.child === j.name).length === 1));
  check(`${pid}: segment endpoints are the joint positions`,
    d.segments.every((s) => {
      const c = rig.joints.find((j) => j.name === s.child);
      const p = rig.joints.find((j) => j.name === s.parent);
      return c && p && s.a.every((v, i) => v === p.position[i]) && s.b.every((v, i) => v === c.position[i]);
    }));
  check(`${pid}: all points finite`, d.points.every((p) => p.position.every(Number.isFinite)));
  // Zero-length segments are a property of the height-ratio placement, not
  // of the overlay: Root/Pelvis/Hips share one point (alias), so the
  // Root -> Pelvis segment has length 0 on standard64/advanced133.
  const zeroLen = d.segments.filter((s) => s.length <= 1e-9).map((s) => s.child);
  if (pid === 'basic35') check(`${pid}: no zero-length segment`, zeroLen.length === 0, JSON.stringify(zeroLen));
  else check(`${pid}: only Pelvis is zero-length`, zeroLen.length === 1 && zeroLen[0] === 'Pelvis', JSON.stringify(zeroLen));
  check(`${pid}: every other segment has length`, d.segments.filter((s) => s.length > 1e-9).length === d.segments.length - zeroLen.length);
}

check('joint radius scales with height', jointRadius(2) === 2 * jointRadius(1) && jointRadius(1) === 0.012);
check('bone radius scales with height', boneRadius(2) === 2 * boneRadius(1) && Math.abs(boneRadius(1) - 0.0035) < 1e-9);
check('overlay colors are distinct', OVERLAY_COLORS.joint !== OVERLAY_COLORS.root && OVERLAY_COLORS.joint !== OVERLAY_COLORS.bone && OVERLAY_COLORS.root !== OVERLAY_COLORS.bone);

// ---------- real file: overlay points inside the mesh bbox ----------
// The generated rig is placed in the mesh frame (feet at y ~ 0, height =
// bbox height), so every joint dot must land inside the mesh bbox.
const gltf = parseGLB(NV2);
const worlds = nodeWorlds(gltf);
const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
  const node = gltf.json.nodes[ni];
  if (node.mesh === undefined) continue;
  for (const prim of gltf.json.meshes[node.mesh].primitives) {
    const pos = readAccessor(gltf, prim.attributes.POSITION);
    for (let i = 0; i < pos.count; i++) {
      const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
      for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
    }
  }
}
const height = mx[1] - mn[1];
check('NeckFix feet at y=0 (overlay frame matches mesh)', Math.abs(mn[1]) < 1e-6, `feetMinY=${mn[1].toFixed(4)}`);
const rig64 = generateRig('standard64', height);
const d64 = buildRigOverlayData(rig64.joints);
const inside = checkOverlayInBBox(d64, { min: mn, max: mx }, 0.02);
check('Standard 64 overlay: all 64 joints inside mesh bbox (eps 0.02)', inside.outside.length === 0, `${inside.inside}/${inside.total} inside, outside: ${inside.outside.join(', ')}`);
const inside0 = checkOverlayInBBox(d64, { min: mn, max: mx }, 0);
check('Standard 64 overlay: all 64 joints inside mesh bbox (eps 0)', inside0.outside.length === 0, `outside: ${inside0.outside.join(', ')}`);

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, at: new Date().toISOString() }, null, 2) + '\n');
if (fail) process.exit(1);
