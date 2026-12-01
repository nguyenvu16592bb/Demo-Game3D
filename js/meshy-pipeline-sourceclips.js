// meshy-pipeline-sourceclips.js — Giữ lại clip GỐC của file đã rig khi xuất GLB.
// Pure (không import THREE, không chạm DOM) để test được bằng Node.
//
// LỖI GỐC (task 5): onImportFile chỉ lấy {object, stats} từ loadCharacterFile,
// bỏ qua `animations` — 14 clip gốc của boss1 bị mất ngay lúc nhập, trước
// cả khi tới bước xuất. Export (exportCharacterGLB) chỉ biết mergeClips
// (clip procedural mới tạo) nên file xuất chỉ có 5 clip mới.
// Sửa: giữ clip gốc trong S.sourceClips, lúc xuất map tên xương nguồn ->
// tên xương rig hiện tại theo vai trò (autoMap 2 đầu) rồi ghi kèm vào GLB.
// Giới hạn thật: chỉ map theo TÊN xương — không chuyển đổi tư thế nghỉ.
// Clip nguồn được viết với cùng quaternion tương đối như file gốc; đúng
// khi rig mới cùng quy ước rest pose kiểu Mixamo (trường hợp của boss1 /
// nv2_Rigged sau template meshyrig). Track nào không map được tên xương
// thì bỏ track đó và báo rõ (không giấu, không bịa track).
import { autoMap, normalizeBoneName } from './mapping.js';

// Tách tên track "NodeName.property" (node có thể chứa dấu chấm, vd.
// "Shoulder.L.quaternion" -> node "Shoulder.L"). Property = sau dấu '.' cuối.
export function parseTrackName(name) {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  if (i <= 0) return { node: s, property: '' };
  return { node: s.slice(0, i), property: s.slice(i + 1) };
}

// Map tên xương nguồn -> tên xương rig hiện tại.
// 1) Theo vai trò: autoMap(sourceBones) + autoMap(currentBones), cùng role
//    thì nối tên nguồn -> tên hiện tại.
// 2) Tên trùng khớp tuyệt đối (kể cả xương không có trong 23 vai trò, vd.
//    ngón tay cùng tên) cũng được nối.
// Trả { nameMap, mappedRoles, unmappedSourceRoles, droppedSourceBones }.
export function buildSourceNameMap(sourceBoneNames = [], currentBoneOrder = []) {
  const src = [...new Set((sourceBoneNames || []).filter(Boolean))];
  const cur = [...new Set((currentBoneOrder || []).filter(Boolean))];
  const nameMap = {};
  const srcRoles = autoMap(src);
  const curRoles = autoMap(cur);
  const mappedRoles = [];
  const unmappedSourceRoles = [];
  for (const role of Object.keys(srcRoles.map || {})) {
    const s = srcRoles.map[role];
    const c = curRoles.map[role];
    if (s && c) { nameMap[s] = c; mappedRoles.push(role); }
    else if (s) unmappedSourceRoles.push(role);
  }
  // Tên trùng khớp tuyệt đối (bỏ tiền tố mixamorig: khi so).
  const strip = (n) => String(n).replace(/^mixamorig:/i, '');
  const curByStripped = new Map(cur.map((n) => [strip(n), n]));
  const curByNorm = new Map(cur.map((n) => [normalizeBoneName(n), n]));
  for (const s of src) {
    if (nameMap[s]) continue;
    if (curByStripped.has(strip(s))) nameMap[s] = curByStripped.get(strip(s));
    else if (curByNorm.has(normalizeBoneName(s))) nameMap[s] = curByNorm.get(normalizeBoneName(s));
  }
  const droppedSourceBones = src.filter((s) => !nameMap[s]);
  return { nameMap, mappedRoles, unmappedSourceRoles, droppedSourceBones, srcMapped: srcRoles.mapped, curMapped: curRoles.mapped };
}

// Chuyển 1 clip nguồn (dạng mô tả thuần {name, duration, tracks}) sang tên
// xương hiện tại. tracks: [{node, property, times, values}] (times/values
// giữ nguyên — chỉ đổi tên node). Track nào không map được tên thì bỏ và
// liệt kê vào droppedNodes (trang hiển thị rõ, không giấu).
export function remapClipTracks(clip, nameMap = {}) {
  const tracks = Array.isArray(clip?.tracks) ? clip.tracks : [];
  const kept = [];
  const droppedNodes = new Map();
  for (const tr of tracks) {
    const target = nameMap[tr.node];
    if (!target) {
      droppedNodes.set(tr.node, (droppedNodes.get(tr.node) || 0) + 1);
      continue;
    }
    kept.push({ ...tr, node: target });
  }
  return {
    name: clip?.name || '(unnamed)',
    duration: clip?.duration || 0,
    tracks: kept,
    keptTracks: kept.length,
    droppedTracks: tracks.length - kept.length,
    droppedNodes: [...droppedNodes.entries()].map(([node, count]) => ({ node, count })),
    ok: kept.length > 0,
  };
}

// Chuyển THREE.AnimationClip (duck-type: {name, duration, tracks:[{name,
// times, values}]}) thành mô tả thuần cho remapClipTracks. Không import THREE.
export function animationClipToDescriptors(clip) {
  const tracks = (clip?.tracks || []).map((t) => {
    const { node, property } = parseTrackName(t.name);
    return { node, property, times: Array.from(t.times || []), values: Array.from(t.values || []) };
  });
  return { name: clip?.name || '(unnamed)', duration: clip?.duration || 0, tracks };
}
