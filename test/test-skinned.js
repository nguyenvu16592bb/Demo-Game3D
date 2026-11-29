// test-skinned.js — Node harness for js/skinned.js (shared rigged-file
// detection + warnings). Pure-module unit tests with synthetic inputs AND
// the REAL nv2 GLBs in ~/workspace/nhanvat23 (READ-ONLY: no file is
// copied into the repo). Also a regression guard: the module must expose
// NO refusal API — rigged files are ACCEPTED in all three tools (user
// decision 2026-11-29), only detected + warned about. The real site
// refuses rigged files in LOD/Texture; the clone deliberately does more.
// Writes test/test-skinned.json. Run: node test/test-skinned.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as skinned from '../js/skinned.js';
import {
  detectSkinnedGLTF, detectRiggedGLTF, detectRiggedModel,
  isSkinnedStats, hasSkinAttributes, retopologyRiggedState,
  LOD_RIGGED_WARNING, TEXTURE_RIGGED_WARNING,
  RETOPOLOGY_RIGGED_WARNING, RETOPOLOGY_READY_STATUS,
} from '../js/skinned.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-skinned.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- minimal GLB reader (same pattern as test/test-nv2.js, inline) ----------
function parseGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not glTF: ' + filePath);
  const length = buf.readUInt32LE(8);
  let off = 12, json = null;
  while (off < length) {
    const chunkLen = buf.readUInt32LE(off);
    const chunkType = buf.toString('ascii', off + 4, off + 8);
    if (chunkType === 'JSON') json = JSON.parse(buf.toString('utf8', off + 8, off + 8 + chunkLen));
    off += 8 + chunkLen;
  }
  return { json };
}

// ================= warning constants (exact wording) =================
console.log('--- warning constants ---');
check('LOD_RIGGED_WARNING: exact clone wording',
  LOD_RIGGED_WARNING === 'Mô hình đã rig (skinned): LOD Generator chỉ xử lý hình học. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.');
check('TEXTURE_RIGGED_WARNING: exact clone wording',
  TEXTURE_RIGGED_WARNING === 'Mô hình đã rig (skinned): Texture Optimizer chỉ xử lý UV và texture. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.');
check('RETOPOLOGY_RIGGED_WARNING: exact real-site wording',
  RETOPOLOGY_RIGGED_WARNING === 'Phát hiện mô hình có bộ xương hoặc hoạt ảnh. Bản Alpha này chỉ xử lý hình học. Trọng số skin, liên kết bộ xương, morph target và khả năng tương thích hoạt ảnh không được giữ lại.');
check('RETOPOLOGY_READY_STATUS: "Ready to optimize."', RETOPOLOGY_READY_STATUS === 'Ready to optimize.');
check('LOD/TEXTURE warnings mention geometry/UV-only + skin NOT kept + static GLB export',
  LOD_RIGGED_WARNING.includes('chỉ xử lý hình học') && LOD_RIGGED_WARNING.includes('KHÔNG được giữ lại') && LOD_RIGGED_WARNING.includes('GLB tĩnh') &&
  TEXTURE_RIGGED_WARNING.includes('chỉ xử lý UV và texture') && TEXTURE_RIGGED_WARNING.includes('KHÔNG được giữ lại') && TEXTURE_RIGGED_WARNING.includes('GLB tĩnh'));
check('all three warnings are distinct strings',
  LOD_RIGGED_WARNING !== TEXTURE_RIGGED_WARNING && LOD_RIGGED_WARNING !== RETOPOLOGY_RIGGED_WARNING && TEXTURE_RIGGED_WARNING !== RETOPOLOGY_RIGGED_WARNING);

// ================= no-refusal regression guard =================
console.log('--- no-refusal regression guard ---');
check('skinned.js exposes NO refusal API (skinnedGate / lodBlockedState / textureBlockedState absent)',
  skinned.skinnedGate === undefined && skinned.lodBlockedState === undefined && skinned.textureBlockedState === undefined);
check('skinned.js exposes NO refusal strings as exports (UNSUPPORTED_TITLE / *_SKINNED_MESSAGE / NO_PREVIEW_TEXT / CHOOSE_ANOTHER_LABEL absent)',
  skinned.UNSUPPORTED_TITLE === undefined && skinned.LOD_SKINNED_MESSAGE === undefined &&
  skinned.TEXTURE_SKINNED_MESSAGE === undefined && skinned.NO_PREVIEW_TEXT === undefined &&
  skinned.CHOOSE_ANOTHER_LABEL === undefined);
check('skinned.js source has no SKINNED_NOT_SUPPORTED code',
  !fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'js', 'skinned.js'), 'utf8').includes('SKINNED_NOT_SUPPORTED'));

// ================= detectSkinnedGLTF =================
console.log('--- detectSkinnedGLTF ---');
check('empty JSON -> not skinned', detectSkinnedGLTF({}).isSkinned === false);
check('no-arg -> not skinned', detectSkinnedGLTF().isSkinned === false);
{
  const s = detectSkinnedGLTF({ skins: [{ joints: [0, 1, 2] }] });
  check('skins array -> skinned, counts right',
    s.isSkinned === true && s.skinCount === 1 && s.jointCount === 3 && s.reasons.length > 0, s.reasons.join(', '));
}
{
  const s = detectSkinnedGLTF({ skins: [{ joints: [0] }, { joints: [1, 2] }] });
  check('two skins -> skinCount 2, jointCount 3', s.skinCount === 2 && s.jointCount === 3);
}
check('node with skin -> skinned, skinnedNodeCount 1',
  detectSkinnedGLTF({ nodes: [{ name: 'arm', skin: 0 }] }).skinnedNodeCount === 1 &&
  detectSkinnedGLTF({ nodes: [{ name: 'arm', skin: 0 }] }).isSkinned === true);
check('node without skin -> not skinned',
  detectSkinnedGLTF({ nodes: [{ name: 'a' }, { name: 'b', mesh: 0 }] }).isSkinned === false);
{
  const s = detectSkinnedGLTF({ meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }] });
  check('prim with JOINTS_0/WEIGHTS_0 -> skinned, prim count 1',
    s.isSkinned === true && s.skinnedPrimitiveCount === 1);
}
check('prim with POSITION only -> not skinned',
  detectSkinnedGLTF({ meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }).isSkinned === false);
check('animations alone do NOT make a file skinned',
  detectSkinnedGLTF({ animations: [{ name: 'walk' }, { name: 'run' }] }).isSkinned === false);
check('materials/textures alone do NOT make a file skinned',
  detectSkinnedGLTF({ materials: [{ name: 'm' }], textures: [{ source: 0 }] }).isSkinned === false);

// ================= isSkinnedStats / hasSkinAttributes =================
console.log('--- isSkinnedStats / hasSkinAttributes ---');
check('isSkinnedStats: skinnedMeshes>0 -> true', isSkinnedStats({ skinnedMeshes: 1, jointCount: 0 }) === true);
check('isSkinnedStats: jointCount>0 -> true', isSkinnedStats({ skinnedMeshes: 0, jointCount: 21 }) === true);
check('isSkinnedStats: 0/0 -> false', isSkinnedStats({ skinnedMeshes: 0, jointCount: 0 }) === false);
check('isSkinnedStats: {} -> false', isSkinnedStats({}) === false);
check('isSkinnedStats: no-arg -> false', isSkinnedStats() === false);
check('hasSkinAttributes: skinIndex+skinWeight -> true',
  hasSkinAttributes({ skinIndex: {}, skinWeight: {} }) === true);
check('hasSkinAttributes: skinIndex alone -> true', hasSkinAttributes({ skinIndex: {} }) === true);
check('hasSkinAttributes: normal/uv only -> false',
  hasSkinAttributes({ normal: {}, uv: {} }) === false);
check('hasSkinAttributes: {} -> false', hasSkinAttributes({}) === false);

// ================= detectRiggedModel / detectRiggedGLTF =================
console.log('--- detectRiggedModel / detectRiggedGLTF ---');
{
  const s = detectRiggedModel({});
  check('detectRiggedModel: {} -> not rigged, warning/status null',
    s.isRigged === false && s.warning === null && s.status === null &&
    s.hasSkin === false && s.hasSkeleton === false && s.hasAnimation === false);
}
{
  const s = detectRiggedModel({ skinCount: 1 });
  check('detectRiggedModel: skinCount 1 -> rigged, hasSkin, exact warning + Ready status',
    s.isRigged === true && s.hasSkin === true && s.warning === RETOPOLOGY_RIGGED_WARNING && s.status === RETOPOLOGY_READY_STATUS);
}
{
  const s = detectRiggedModel({ skinnedMeshCount: 2 });
  check('detectRiggedModel: skinnedMeshCount 2 -> rigged, hasSkin', s.isRigged === true && s.hasSkin === true);
}
{
  const s = detectRiggedModel({ jointCount: 21 });
  check('detectRiggedModel: jointCount 21 -> rigged, hasSkeleton, no hasSkin',
    s.isRigged === true && s.hasSkeleton === true && s.hasSkin === false);
}
{
  const s = detectRiggedModel({ animationCount: 3 });
  check('detectRiggedModel: animationCount 3 -> rigged, hasAnimation only',
    s.isRigged === true && s.hasAnimation === true && s.hasSkin === false && s.hasSkeleton === false);
}
check('detectRiggedGLTF: {} -> not rigged', detectRiggedGLTF({}).isRigged === false);
{
  const g = detectRiggedGLTF({ skins: [{ joints: [0, 1] }], animations: [{ name: 'walk' }] });
  check('detectRiggedGLTF: skins + animations -> rigged, all counts kept',
    g.isRigged === true && g.skinCount === 1 && g.jointCount === 2 && g.animationCount === 1 &&
    g.warning === RETOPOLOGY_RIGGED_WARNING && g.status === RETOPOLOGY_READY_STATUS);
}
{
  const g = detectRiggedGLTF({ animations: [{ name: 'idle' }] });
  check('detectRiggedGLTF: animations only -> rigged via hasAnimation',
    g.isRigged === true && g.hasAnimation === true && g.hasSkin === false);
}
{
  const st = retopologyRiggedState({ skinCount: 1, jointCount: 21 });
  check('retopologyRiggedState: rigged -> Optimize ENABLED + warning + status',
    st.optimizeEnabled === true && st.warning === RETOPOLOGY_RIGGED_WARNING && st.status === RETOPOLOGY_READY_STATUS);
  const st0 = retopologyRiggedState({});
  check('retopologyRiggedState: static -> Optimize ENABLED, no warning/status',
    st0.optimizeEnabled === true && st0.warning === null && st0.status === null);
}

// ================= REAL nv2 files (read-only) =================
console.log('--- real nv2 GLBs (read-only) ---');
const FILES = {
  file1: { path: 'nhanvat2_1.glb', rigged: false },
  file2: { path: 'nhanvat2_Rigged.glb', rigged: true },
  file3: { path: 'nhanvat2_NeckFix.glb', rigged: false },
};
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const { json } = parseGLB(full);
  const skin = detectSkinnedGLTF(json);
  const rig = detectRiggedGLTF(json);
  console.log(`  ${key} ${spec.path}: skins=${skin.skinCount} joints=${skin.jointCount} skinnedNodes=${skin.skinnedNodeCount} skinnedPrims=${skin.skinnedPrimitiveCount} anims=${rig.animationCount}`);
  check(`${key}: isSkinned matches expectation (rigged=${spec.rigged})`, skin.isSkinned === spec.rigged);
  check(`${key}: isRigged matches expectation (rigged=${spec.rigged})`, rig.isRigged === spec.rigged);
  if (spec.rigged) {
    check(`${key}: rigged file has exactly 1 skin / 21 joints`, skin.skinCount === 1 && skin.jointCount === 21);
    check(`${key}: rigged warning is the exact real-site text`, rig.warning === RETOPOLOGY_RIGGED_WARNING);
    check(`${key}: rigged status is "Ready to optimize."`, rig.status === RETOPOLOGY_READY_STATUS);
  } else {
    check(`${key}: static file has no warning/status`, rig.warning === null && rig.status === null);
    check(`${key}: static file has 0 skins / 0 joints`, skin.skinCount === 0 && skin.jointCount === 0);
  }
  results[key] = {
    file: spec.path,
    skin: { isSkinned: skin.isSkinned, skinCount: skin.skinCount, jointCount: skin.jointCount, skinnedNodeCount: skin.skinnedNodeCount, skinnedPrimitiveCount: skin.skinnedPrimitiveCount, reasons: skin.reasons },
    rigged: { isRigged: rig.isRigged, hasSkin: rig.hasSkin, hasSkeleton: rig.hasSkeleton, hasAnimation: rig.hasAnimation, animationCount: rig.animationCount, warning: rig.warning, status: rig.status },
  };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). js/skinned.js is detector + warnings ONLY: it exposes no refusal API (no throw/block for rigged files). Rigged files are ACCEPTED in all three tools with a warning that skin weights + skeleton binding are NOT kept in the exported (static) GLB — a deliberate user-requested feature (2026-11-29) that goes beyond the real 3DLabTools site, which REFUSES rigged files in LOD ("Skinned (rigged) meshes are not supported yet, because simplifying them would break the skeleton binding.") and Texture ("Skinned (rigged) meshes are not supported: re-baking them would break the skeleton binding.") and only accepts them in Retopology (with the warning quoted verbatim).',
  warnings: { LOD_RIGGED_WARNING, TEXTURE_RIGGED_WARNING, RETOPOLOGY_RIGGED_WARNING, RETOPOLOGY_READY_STATUS },
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
