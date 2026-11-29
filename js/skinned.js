// skinned.js — shared skinned/rigged-model detection + the rigged-file
// warnings shown by the three tools. Pure ES module: no DOM, no THREE,
// no Node APIs — runs under plain Node AND in the browser. Imported by
// the lod / texture / retopology app modules (and the tests), so all
// three tools share ONE definition of "this file has a skin / skeleton /
// animation" instead of three copies that can drift.
//
// USER DECISION 2026-11-29 (final, overrides the earlier "refuse"
// brief): the clone ACCEPTS rigged files in ALL THREE tools and
// processes their geometry / UV / texture, with a clear warning that
// skin weights + skeleton binding are NOT kept in the exported file
// (the export is a static GLB). This is a DELIBERATE, user-requested
// feature that goes BEYOND the real site — do NOT "fix" it back to
// refusal:
// - Real LOD Generator REFUSES rigged files: "Skinned (rigged) meshes
//   are not supported yet, because simplifying them would break the
//   skeleton binding." (observed twice, 06:55 and 07:02, by uploading
//   nhanvat2_Rigged.glb). The clone accepts them instead, with
//   LOD_RIGGED_WARNING below.
// - Real Texture Optimizer REFUSES rigged files: "Skinned (rigged)
//   meshes are not supported: re-baking them would break the skeleton
//   binding." The clone accepts them instead, with
//   TEXTURE_RIGGED_WARNING below.
// - Real Auto Retopology ACCEPTS rigged files with the warning
//   RETOPOLOGY_RIGGED_WARNING (verbatim quote) + status "Ready to
//   optimize." — the clone matches the real site here.
// LOD_RIGGED_WARNING / TEXTURE_RIGGED_WARNING are the CLONE's own
// wording (not site quotes); only RETOPOLOGY_RIGGED_WARNING is a
// verbatim quote of the real site.

// ---------- warnings ----------
// Clone's own wording for LOD / Texture (NOT site quotes — the real
// site refuses rigged files there; see the header note).
export const LOD_RIGGED_WARNING =
  'Mô hình đã rig (skinned): LOD Generator chỉ xử lý hình học. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.';
export const TEXTURE_RIGGED_WARNING =
  'Mô hình đã rig (skinned): Texture Optimizer chỉ xử lý UV và texture. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.';
// Exact strings from the real site (verbatim) — Retopology only.
export const RETOPOLOGY_RIGGED_WARNING =
  'Phát hiện mô hình có bộ xương hoặc hoạt ảnh. Bản Alpha này chỉ xử lý hình học. Trọng số skin, liên kết bộ xương, morph target và khả năng tương thích hoạt ảnh không được giữ lại.';
export const RETOPOLOGY_READY_STATUS = 'Ready to optimize.';

// ---------- detection ----------
// gltfJson: a parsed GLB JSON chunk. A file counts as skinned when the
// JSON has skins, a node references a skin, or a mesh primitive carries
// JOINTS_0 / WEIGHTS_0. Animations alone do NOT make a file skinned
// (they matter for Retopology, see detectRiggedGLTF).
// Returns { isSkinned, skinCount, jointCount, skinnedNodeCount,
//   skinnedPrimitiveCount, reasons }.
export function detectSkinnedGLTF(gltfJson = {}) {
  const skins = gltfJson.skins || [];
  const skinCount = skins.length;
  const jointCount = skins.reduce((a, s) => a + ((s.joints || []).length), 0);
  const skinnedNodeCount = (gltfJson.nodes || []).filter((n) => n.skin !== undefined).length;
  let skinnedPrimitiveCount = 0;
  for (const mesh of gltfJson.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const at = prim.attributes || {};
      if (at.JOINTS_0 !== undefined || at.WEIGHTS_0 !== undefined) skinnedPrimitiveCount++;
    }
  }
  const reasons = [];
  if (skinCount) reasons.push(`${skinCount} skin(s)`);
  if (jointCount) reasons.push(`${jointCount} joint(s)`);
  if (skinnedNodeCount) reasons.push(`${skinnedNodeCount} node(s) with skin`);
  if (skinnedPrimitiveCount) reasons.push(`${skinnedPrimitiveCount} primitive(s) with JOINTS_0/WEIGHTS_0`);
  return {
    isSkinned: skinCount > 0 || skinnedNodeCount > 0 || skinnedPrimitiveCount > 0,
    skinCount, jointCount, skinnedNodeCount, skinnedPrimitiveCount, reasons,
  };
}

// stats: the object returned by js/import.js analyzeCharacter
// ({ skinnedMeshes, jointCount, ... }). True when the loaded scene has
// at least one SkinnedMesh or one bone.
export function isSkinnedStats(stats = {}) {
  return (stats.skinnedMeshes || 0) > 0 || (stats.jointCount || 0) > 0;
}

// attributes: a per-vertex attribute map as used by js/lod.js
// ({ normal, uv, skinIndex, skinWeight, ... }). True when skin data is
// present on the mesh.
export function hasSkinAttributes(attributes = {}) {
  return !!(attributes.skinIndex || attributes.skinWeight);
}

// ---------- Retopology: rigged files are ACCEPTED, with a warning ----------
// info: { skinCount, jointCount, skinnedMeshCount, animationCount }
// (all optional, default 0). A file counts as rigged when it has a skin,
// a skeleton, or an animation — any one of them triggers the real site's
// warning. Returns { isRigged, hasSkin, hasSkeleton, hasAnimation,
// warning, status } — warning/status are null for static files.
export function detectRiggedModel(info = {}) {
  const skinCount = info.skinCount || 0;
  const jointCount = info.jointCount || 0;
  const skinnedMeshCount = info.skinnedMeshCount || 0;
  const animationCount = info.animationCount || 0;
  const hasSkin = skinCount > 0 || skinnedMeshCount > 0;
  const hasSkeleton = jointCount > 0;
  const hasAnimation = animationCount > 0;
  const isRigged = hasSkin || hasSkeleton || hasAnimation;
  return {
    isRigged, hasSkin, hasSkeleton, hasAnimation,
    skinCount, jointCount, skinnedMeshCount, animationCount,
    warning: isRigged ? RETOPOLOGY_RIGGED_WARNING : null,
    status: isRigged ? RETOPOLOGY_READY_STATUS : null,
  };
}

// gltfJson: a parsed GLB JSON chunk. Same shape as detectRiggedModel,
// plus skinCount / jointCount / animationCount.
export function detectRiggedGLTF(gltfJson = {}) {
  const skin = detectSkinnedGLTF(gltfJson);
  const animationCount = (gltfJson.animations || []).length;
  return {
    ...detectRiggedModel({
      skinCount: skin.skinCount,
      jointCount: skin.jointCount,
      skinnedMeshCount: skin.skinnedNodeCount,
      animationCount,
    }),
    skinCount: skin.skinCount,
    jointCount: skin.jointCount,
    animationCount,
    skinnedPrimitiveCount: skin.skinnedPrimitiveCount,
  };
}

// ---------- Retopology import state ----------
// Retopology import state: rigged files are accepted, so the Optimize
// button is ALWAYS enabled; only the warning/status differ.
export function retopologyRiggedState(info = {}) {
  const rig = detectRiggedModel(info);
  return { ...rig, optimizeEnabled: true };
}
