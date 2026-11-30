// realMotion-dummy.js — Dummy Character: nhân vật mẫu có sẵn để test
// animation ngay, không cần chuẩn bị model (theo RealMotion Pro:
// "import ready-made dummy characters... Choose your preferred rig:
// AutoRig, Rigify, Mixamo. Use them for quick testing, retargeting,
// or saving into your library. Just import and start animating").
// Pure, no DOM — dummy là procedural (chỉ số đo rig, không có mesh).
// Số khớp lấy thật từ builder có sẵn: ARP = buildArpRig, Rigify =
// generateRigifyRig, Mixamo = spec 21 xương trong arp-remap.js.
import { buildArpRig, autoPlaceMarkers } from './arp-smart.js';
import { generateRigifyRig } from './arp-rigify.js';
import { REMAP_SOURCES, arpTargetJoints } from './arp-remap.js';
import { mapJointsByTopology, retargetClipByChains } from './advanim-retarget2.js';
import { getClip, generateProceduralClip } from './packs.js';
import { rmSourceJoints } from './realmotion-retarget.js';

export const RM_DUMMY_TYPES = [
  { id: 'arp64', label: 'Dummy AutoRig (ARP)', rigType: 'arp', note: 'Rig AutoRig Pro — 64 deform + control, IK/FK đầy đủ.' },
  { id: 'rigify', label: 'Dummy Rigify', rigType: 'rigify', note: 'Rig Rigify Human (metarig → Generate) — control rig IK/FK + widget.' },
  { id: 'mixamo21', label: 'Dummy Mixamo (21)', rigType: 'mixamo21', note: 'Rig Mixamo 21 xương — skeleton Mixamo thật trên nhanvat2_Rigged.glb.' },
];

export function rmDummyCharacters(height = 1) {
  const arp = buildArpRig(autoPlaceMarkers(height), height);
  const rigify = generateRigifyRig('human', height, { fingers: true, face: false });
  const mixamo = REMAP_SOURCES.mixamo21.spec.length;
  const counts = {
    arp64: { deform: arp.deformCount, control: arp.controlCount, total: arp.jointCount },
    rigify: { meta: rigify.metaBones, deform: rigify.deformCount, control: rigify.controlCount, total: rigify.deformCount + rigify.controlCount },
    mixamo21: { total: mixamo },
  };
  return RM_DUMMY_TYPES.map((d) => ({
    ...d, height,
    joints: counts[d.id].total,
    detail: counts[d.id],
    procedural: true,
    note: d.note + ' Dummy procedural — chỉ có rig + số đo, không có mesh; dùng để test animation ngay.',
  }));
}

function dummyTargetJoints(dummyId, height = 1) {
  if (dummyId === 'arp64') return arpTargetJoints(height);
  if (dummyId === 'rigify') return rmSourceJoints('rigify', height);
  if (dummyId === 'mixamo21') return rmSourceJoints('mixamo21', height);
  throw new Error('Unknown dummy: ' + dummyId);
}

// Áp clip lên dummy: retarget clip (nguồn Mixamo) sang rig của dummy.
// Đo thời gian áp + khớp map được + lệch góc tối đa.
export function rmApplyClipToDummy(dummyId, packId, clipId, height = 1) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const def = getClip(packId, clipId);
  if (!def) return { ok: false, reason: `Không có clip ${packId}/${clipId}` };
  const dummy = RM_DUMMY_TYPES.find((d) => d.id === dummyId);
  if (!dummy) return { ok: false, reason: `Không có dummy ${dummyId}` };
  const proc = generateProceduralClip(def);
  const src = rmSourceJoints('mixamo21', height);
  const tgt = dummyTargetJoints(dummyId, height);
  const mapRes = mapJointsByTopology(src, tgt);
  const out = retargetClipByChains(proc, src, tgt, mapRes);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, dummyId, dummyLabel: dummy.label,
    clipId, clipName: def.name, duration: proc.duration, frames: proc.frames,
    mapped: mapRes.mapped, targetCount: tgt.length,
    coverage: Math.round(mapRes.coverage * 1000) / 10,
    mappedRoles: out.mappedRoles, unmappedRoles: out.unmappedRoles,
    maxAngleErrorDeg: out.maxAngleErrorDeg,
    applyMs: Math.round((t1 - t0) * 100) / 100,
    clip: out.clip,
    note: `Dummy ${dummy.label}: áp clip "${def.name}" ngay không cần model — retarget Mixamo → ${dummy.label} trong ${Math.round((t1 - t0) * 100) / 100} ms, lệch góc tối đa ${out.maxAngleErrorDeg}°.`,
  };
}
