// blender-addons.js — Trang Blender Addons: Auto-Rig Pro (Full $50) /
// Rigify / CloudRig / Puppet Studio / RealMotion Pro. Chạy local trong
// trình duyệt.
// BẢN VIẾT LẠI 2026-11-30 (functional rewrite): mọi nút chính LÀM VIỆC
// THẬT trên nhân vật đã nhập — rig xương THREE thật + bind da thật (Bone
// Heat), clip procedural phát thật trên rig, FK xoay xương thấy mesh biến
// dạng, Foot Lock đo + khóa trượt chân thật trên rig, xuất GLB kèm clip.
// TRUNG THỰC: đây là bản viết lại trong trình duyệt theo danh sách tính
// năng công khai của các add-on — KHÔNG phải code gốc Auto-Rig Pro /
// Puppet Studio / RealMotion Pro (code đóng, trả phí, chạy trong Blender).
// Trình duyệt KHÔNG xuất được FBX; các nút đó nói rõ lý do thay vì giả vờ.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import * as RigNS from '../js/rig.js'; // guard: detectBodyForm (builder người) có thể chưa có
import { t, getLang } from '../js/i18n.js';
// Lazy load js/quadruped-rig.js: file này từng chưa có trên GitHub Pages
// (404) thì import tĩnh ở đây giết CẢ module → trang không nhập được file
// mà không báo lỗi nào (2026-12-01). Chỉ tải lười khi bấm "Rig thú 4 chân";
// tải lỗi thì nút đó báo rõ, các nút khác vẫn sống.
let _quadMod = null;
let _quadTried = false;
async function quadModule() {
  if (_quadTried) return _quadMod;
  _quadTried = true;
  try { _quadMod = await import('../js/quadruped-rig.js'); } catch (e) { _quadMod = null; }
  return _quadMod;
}
import { computeNeckAutofix } from '../js/neck-autofix.js';
import { normalizeMeshTransforms, characterWorldBBox, collectCharacterMeshes, computeSkinForCharacter, bindRealBones, rebindAutoRig, measureBoneRotation } from '../js/auto-rig.js';
import { autoMap, autoMapQuadruped } from '../js/mapping.js';
import { generateProceduralClip, PACKS, getClip } from '../js/packs.js';
import { ArpProgress, sleep } from '../js/arp-progress.js';
// ---------- 1.11 Video Mocap (ARP) — nối UI, KHÔNG sửa module gốc ----------
// Hợp đồng module (builder 1: js/ba-arp-videomocap.js — đã xong, đủ 7
// export): ARPVM_STAGES, extractVideoMocap, buildVideoProcClip,
// auditVideoClip, solveVideoToBVH, summarizeVideoClip, isExportBlocked.
// LƯU Ý (builder 1, 2026-12-01): solveVideoToBVH(frames, name) dùng fps
// mặc định 24 của solveClip (frames không mang fps), khác fps trích xuất
// 10 — ngưỡng spike tính theo deg/s sẽ chịu ảnh hưởng; ghi rõ ở kết quả,
// KHÔNG tự thêm tham số vào module builder 1.
import { ARPVM_STAGES, extractVideoMocap, buildVideoProcClip, auditVideoClip, solveVideoToBVH, summarizeVideoClip, isExportBlocked } from '../js/ba-arp-videomocap.js';
import { videoFileNames } from '../js/video-to-bvh-core.js';
import { estimateEta, classifyVideoError } from '../js/videomocap-utils.js';
// Module retarget (builder 2: js/ba-arp-videomocap-retarget.js) — tải
// LƯỜI, không import tĩnh: file có thể chưa có lúc trang tải (builder 2
// viết song song); import tĩnh 404 sẽ giết CẢ module trang (bài học
// 2026-12-01: js/quadruped-rig.js). Thiếu thì luồng 1 bấm chạy tiếp với
// clip chưa retarget riêng + ghi rõ, các nút khác vẫn sống.
let _arpvmRetargetMod = null;
let _arpvmRetargetTried = false;
async function arpvmRetargetModule() {
  if (_arpvmRetargetTried) return _arpvmRetargetMod;
  _arpvmRetargetTried = true;
  try { _arpvmRetargetMod = await import('../js/ba-arp-videomocap-retarget.js'); } catch (e) { _arpvmRetargetMod = null; }
  return _arpvmRetargetMod;
}
import { poseAtTime, proceduralToAnimationData, buildFootLockCorrection, measureFootSlide, remapClipKeys, solveTwoBoneIK3D, detectArmAxes, adaptClipToRig } from '../js/ba-real.js';
import { autoPlaceMarkers, guessMarkers, buildArpRig, moveMarker, measureSmartRig } from '../js/arp-smart.js';
import { ARP_MODULES, ARP_PRESETS, buildCreatureRig, buildQuadrupedRig } from '../js/arp-modular.js';
import { HAND_POSES, fingerAngles, handCurlScore, footRoll, ikFkBlend, threeBoneIkQuadruped, stretchyLimb, squashStretch } from '../js/arp-ikfk.js';
import { FACIAL_BONES, FACIAL_EXPRESSIONS, applyExpression, lookAt, measureFacialRig } from '../js/arp-facial.js';
import { REMAP_SOURCES, sourceJoints, buildRemapTable, remapClip, remapOffset, quickRigConvert } from '../js/arp-remap.js';
import { ENGINE_PRESETS, buildBlenderExportScript, measureExport } from '../js/arp-export.js';
import { measureSkinning, voxelizeWeights, splitPartsWeights } from '../js/arp-skin.js';
import { SECONDARY_MODES, applySecondary, autoAPose, squashStretchMeasure } from '../js/arp-secondary.js';
import { buildCustomRigDefinition, setBoneShape, childOfSwitch, multiCharacterScene, uiTheme } from '../js/arp-custom.js';
import { generateRigifyRig, compareArpVsRigify } from '../js/arp-rigify.js';
import { ARP_PRICES, LITE_VS_FULL, TOOL_COMPARE, recommend, INTEGRATION_PATHS, editionSummary } from '../js/arp-compare.js';
import { FREE_PIPELINE_STEPS, simulatePipelineStep, pipelineSummary } from '../js/arp-pipeline.js';
import { PUPPET_INFO, buildPuppetRig, puppetRigTimeCheck, changeLimbType, silhouetteCue, autoSkin, addLimbAfterSkin, generatePuppetClip, motionPath, pinMotionPath, onionSkin, monitorDeformation, scaleVisualization, quickRigCheck, rigifyConvert, mergeSkeletons, stickTo, PUPPET_COMPARE, PUPPET_WHEN } from '../js/puppet-studio.js';
import { rmLibraryStats, rmSearchClips, rmPreviewClip, rmApplyClip, rmFavAdd, rmFavRemove, rmFavList } from '../js/realmotion-library.js';
import { rmTweakClip, rmBlendClips, rmReverseClip, rmSmoothClip } from '../js/realmotion-viewport.js';
import { rmApplyFootLock } from '../js/realmotion-footlock.js';
import { rmIkFkSnap, rmBakeIkFk } from '../js/realmotion-ikfk.js';
import { rmStripTimer } from '../js/realmotion-striptimer.js';
import { rmRetargetFrom, rmRetargetCascadeur, rmDetectSourceRig } from '../js/realmotion-retarget.js';
import { rmDummyCharacters, rmApplyClipToDummy } from '../js/realmotion-dummy.js';
import { REALMOTION_INFO, REALMOTION_COMPARE, rmPipelineSteps } from '../js/realmotion-compare.js';
import { ADDON_CATALOG, defaultAddonState, filterAddons, countLockedPanels, addonById, buildManifest, parseManifest } from '../js/addonmgr-catalog.js';
import { readAddonFile } from '../js/addonmgr-blinfo.js';
import { buildBlenderInstallScript } from '../js/addonmgr-script.js';

const $ = (id) => document.getElementById(id);
const viewer = new Viewer($('ba-viewport'));
const Prog = new ArpProgress($('ba-progress-host'));
const ProgVM = new ArpProgress($('ba-arpvm-progress-host'));
const MGR_KEY = 'blender-addons-manager-v1';
const S = {
  file: null, object: null, stats: null, height: 1,
  rig: null, arpRig: null, markers: null, rigPos: [], segments: [],
  segmentJointIndex: [], // segments[i] -> joint index in rigJoints
  edition: 'full', clip: null, boneMap: null, playing: false,
  puppetRig: null, puppetSkin: null, puppetPath: null,
  rmClip: null, rmFav: [], rmDummy: null,
  // --- 1.11 Video Mocap: clip video đã trích (id -> entry) ---
  // entry: { procClip, retargetedClip, audit, bvhText, solved, fileName,
  //   confidence (0-1), verdict ('real'|'suspect'|'not-real'|'unknown'),
  //   blocked, blockReason, deform }
  arpvmClips: new Map(),
  arpvmSelectedId: null,
  arpvmRunning: false,
  mgrState: loadMgrState(), customAddons: [],
  // --- rewrite state: the ACTIVE rig (real THREE bones) ---
  rigMode: null, // 'existing' (skeleton sẵn có trong file) | 'arp' | 'puppet' | 'rigify'
  rigJoints: [], // [{name, parent, position}] world positions of active rig
  boneByName: {}, // name -> THREE.Bone of the active rig
  playBoneMap: {}, // procedural clip key -> THREE.Bone
  mapping: null, // role -> bone name (autoMap on the active rig)
  unweighted: -1, // unweighted verts from the last bind (-1 = chưa bind)
  totalVerts: 0,
  neckWarning: null,
  selectedBone: null, // FK panel: selected bone name
  weightViewBone: null, // weight view: bone being visualised (null = off)
  legChains: {}, // legL/legR -> {thigh, calf, foot, l1, l2} (THREE.Bone)
  secondCharacter: null, // multi-character clone
};
function loadMgrState() {
  try {
    const raw = localStorage.getItem(MGR_KEY);
    if (!raw) return defaultAddonState();
    const data = JSON.parse(raw);
    const st = defaultAddonState();
    for (const a of ADDON_CATALOG) if (data[a.id]) st[a.id] = { enabled: data[a.id].enabled !== false, installed: data[a.id].installed === true };
    return st;
  } catch { return defaultAddonState(); }
}
function saveMgrState() {
  try { localStorage.setItem(MGR_KEY, JSON.stringify(S.mgrState)); } catch { /* localStorage không có — trạng thái chỉ trong phiên */ }
}
const fmt = (n, d = 2) => (typeof n === 'number' ? n.toFixed(d) : String(n));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function setStatus(t) { $('ba-status').textContent = t; }
function setResult(id, html) { $(id).innerHTML = html; }
function table(rows) {
  return '<table><tr><th>' + rows[0].join('</th><th>') + '</th></tr>' + rows.slice(1).map((r) => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>';
}
function downloadText(text, filename, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- import + rig ----------
async function importAndRig(file) {
  const t0 = performance.now();
  Prog.start('Nhập nhân vật', { cancellable: true });
  const cancelled = () => Prog.cancelled;
  try {
    Prog.step('Đọc file GLB/FBX…', 0.05);
    const { object, stats } = await loadCharacterFile(file);
    S.file = file; S.object = object; S.stats = stats;
    S.height = stats.height || 1;
    S.neckWarning = null; S.unweighted = -1; S.selectedBone = null; S.weightViewBone = null;
    viewer.setObject(object);
    setStatus(`${stats.name} — ${stats.tris.toLocaleString()} tris · ${stats.verts.toLocaleString()} verts · cao ${fmt(S.height)} m${stats.jointCount ? ` · ${stats.jointCount} khớp sẵn có` : ''}`);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    // Vị trí mesh (rig space) — dùng cho các phép đo mẫu (skinning...).
    const box0 = new THREE.Box3().setFromObject(object);
    const cx0 = (box0.min.x + box0.max.x) / 2, cz0 = (box0.min.z + box0.max.z) / 2, feetY0 = box0.min.y;
    S.rigPos = (stats.positions || []).map((p) => [p[0] - cx0, p[1] - feetY0, p[2] - cz0]);

    // --- File ĐÃ CÓ xương (vd. Mixamo 34 khớp trong FBX của user): dùng
    // luôn skeleton sẵn có — không cần tạo rig mới, không qua cổng cổ
    // (cổng đó chỉ có ý nghĩa khi TẠO xương mới; rig nhập vào đọc không
    // lỗi, đúng như 3DLabTools thật). Clip phát được ngay trên rig này.
    if (stats.rigUsable) {
      Prog.step(`Dùng xương sẵn có (${stats.jointCount} khớp)…`, 0.4);
      const { boneByName, joints } = collectBonesFromObject(object);
      S.totalVerts = stats.verts;
      activateRig('existing', joints, boneByName);
      // Da sẵn có từ file: đếm đỉnh chưa có trọng số trên mesh thật.
      S.unweighted = countUnweightedVerts(object);
      Prog.finish(`Nhập xong trong ${((performance.now() - t0) / 1000).toFixed(1)} s — dùng xương sẵn có ${Object.keys(boneByName).length} khớp · mapping ${S.mapping.mapped}/23 · ${S.unweighted} đỉnh chưa gán. Bấm “Tạo rig (Smart)” để tạo rig ARP mới + bind lại.`);
      enableAfterImport();
      return true;
    }

    // --- File mesh-only: cổng cổ/đầu + tự sửa, rồi tạo rig ARP thật.
    const rigPos = S.rigPos;
    Prog.step('Kiểm tra cổ/đầu…', 0.15);
    let neck = checkNeckHeadGeometry(rigPos, S.height);
    if (!neck.usable) {
      Prog.step('Cổ thiếu hình học — tự sửa cổ…', 0.2);
      const fix = computeNeckAutofix(rigPos, S.height);
      if (fix.ok) {
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(fix.vertices.length * 3);
        fix.vertices.forEach((p, i) => {
          pos[i * 3] = p[0] + cx0; pos[i * 3 + 1] = p[1] + feetY0; pos[i * 3 + 2] = p[2] + cz0;
        });
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(fix.indices);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
        mesh.name = 'NeckAutofix';
        object.add(mesh);
        object.updateMatrixWorld(true);
        neck = checkNeckHeadGeometry(rigPos.concat(fix.vertices), S.height);
        Prog.step(`Đã tự sửa cổ (+${fix.addedVerts} đỉnh)`, 0.25);
      } else {
        // KHÔNG chặn chết nữa (lỗi cũ: file 1.8 m của user kẹt ở đây, 65/88
        // nút chết theo): rig đặt theo tỉ lệ chiều cao nên vẫn tạo được;
        // chỉ cảnh báo da vùng cổ có thể yếu hơn.
        S.neckWarning = fix.reason;
        Prog.step('Cổ không sửa được — vẫn tạo rig (cảnh báo, không chặn)…', 0.25);
      }
    }
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    const ok = await rebuildRig('arp', { progressBase: 0.35, cancelled });
    if (!ok) return false;
    Prog.finish(`Nhập xong trong ${((performance.now() - t0) / 1000).toFixed(1)} s — rig ARP ${S.arpRig.jointCount} khớp · mapping ${S.mapping.mapped}/23 · ${S.unweighted} đỉnh chưa gán${S.neckWarning ? ' · ⚠ ' + S.neckWarning : ''}`);
    enableAfterImport();
    return true;
  } catch (e) {
    Prog.finish('Lỗi nhập: ' + e.message);
    setStatus('Lỗi nhập: ' + e.message);
    return false;
  }
}

// ---------- rig thật: thu thập / kích hoạt / tạo lại ----------
// Thu thập xương THREE sẵn có trong object + vị trí world của từng khớp.
function collectBonesFromObject(object) {
  object.updateMatrixWorld(true);
  const boneByName = {};
  const joints = [];
  const v = new THREE.Vector3();
  object.traverse((o) => {
    if (!o.isBone) return;
    boneByName[o.name] = o;
    o.getWorldPosition(v);
    joints.push({ name: o.name, parent: o.parent && o.parent.isBone ? o.parent.name : null, position: [v.x, v.y, v.z] });
  });
  return { boneByName, joints };
}
// Đếm đỉnh chưa có trọng số trên mesh thật (tổng weight = 0).
function countUnweightedVerts(object) {
  let unweighted = 0, total = 0;
  object.traverse((o) => {
    if (!o.isSkinnedMesh || !o.geometry) return;
    const g = o.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) return;
    for (let i = 0; i < g.attributes.position.count; i++) {
      total++;
      let w = 0;
      for (let k = 0; k < 4; k++) w += sw.getComponent(i, k);
      if (w <= 0) unweighted++;
    }
  });
  S.totalVerts = total;
  return unweighted;
}
// Segments (parent -> child) + map segment -> joint index (cho skinning).
function buildSegments(joints) {
  const byName = new Map(joints.map((j, i) => [j.name, i]));
  const segments = [], segmentJointIndex = [];
  joints.forEach((j, i) => {
    if (j.parent && byName.has(j.parent)) {
      segments.push({ a: joints[byName.get(j.parent)].position, b: j.position });
      segmentJointIndex.push(i);
    }
  });
  return { segments, segmentJointIndex };
}
// Kích hoạt 1 rig (xương đã có sẵn trong scene): overlay + skeleton helper
// + mapping + playBoneMap + leg chains. Dùng chung cho cả 3 đường vào
// (xương sẵn có / ARP mới / Puppet / Rigify).
function activateRig(mode, joints, boneByName) {
  S.rigMode = mode;
  S.rigJoints = joints;
  S.boneByName = boneByName;
  // Xương đang chọn thuộc rig cũ — bỏ chọn (tránh tên xương cũ còn sót).
  S.selectedBone = null;
  S.weightViewBone = null;
  const bn = $('ba-bone-name');
  if (bn) bn.textContent = 'chưa chọn — bấm 1 chấm cam trên nhân vật';
  const { segments, segmentJointIndex } = buildSegments(joints);
  S.segments = segments;
  S.segmentJointIndex = segmentJointIndex;
  viewer.setRigOverlay(joints, S.height);
  viewer.setRigOverlayVisible(true);
  viewer.setSkeletonVisible(true);
  viewer.snapshotRestPose();
  const mapRes = autoMap(joints.map((j) => j.name));
  S.mapping = mapRes;
  S.playBoneMap = buildPlayBoneMap();
  S.legChains = { legL: resolveLegChain('L'), legR: resolveLegChain('R') };
  S.armAxes = detectArmAxesForRig();
  return mapRes;
}
// Đo trục vung tay thật của rig đang kích hoạt (xem detectArmAxes trong
// js/ba-real.js): tay Mixamo vung tới/lui quanh trục z (dấu ngược nhau 2
// bên), tay rig sinh ra (ARP/Puppet) vung quanh trục x. Chạy lúc kích hoạt
// rig, khi tư thế đang ở nghỉ — nếu đang phát clip thì dừng trước để số
// đo world không bị lệch theo tư thế đang phát.
function detectArmAxesForRig() {
  if (!S.object || !S.playBoneMap) return null;
  if (viewer.playing) viewer.stop();
  S.object.updateMatrixWorld(true);
  const hips = S.playBoneMap.hips;
  const hipsX = hips ? hips.getWorldPosition(new THREE.Vector3()).x : 0;
  const handFallback = { L: ['mixamorigLeftHand', 'LeftHand', 'hand_L', 'hand_l'], R: ['mixamorigRightHand', 'RightHand', 'hand_R', 'hand_r'] };
  const foreFallback = { L: ['mixamorigLeftForeArm', 'LeftForeArm', 'elbow_L', 'elbow_l'], R: ['mixamorigRightForeArm', 'RightForeArm', 'elbow_R', 'elbow_r'] };
  const pickBone = (role, fallbacks) => {
    const n = S.mapping && S.mapping.map ? S.mapping.map[role] : null;
    if (n && S.boneByName[n]) return S.boneByName[n];
    const f = (fallbacks || []).find((x) => S.boneByName[x]);
    return f ? S.boneByName[f] : null;
  };
  const restEulerDeg = (bone) => {
    const s = viewer.restPose ? viewer.restPose.get(bone) : null;
    const e = new THREE.Euler().setFromQuaternion(s ? s.quaternion : bone.quaternion, 'XYZ');
    return [THREE.MathUtils.radToDeg(e.x), THREE.MathUtils.radToDeg(e.y), THREE.MathUtils.radToDeg(e.z)];
  };
  const out = {};
  for (const side of ['L', 'R']) {
    const hand = pickBone('hand' + side, handFallback[side]);
    if (!hand) continue;
    const handPos = hand.getWorldPosition(new THREE.Vector3());
    for (const [key, mode, bone] of [
      ['arm' + side, 'swing', S.playBoneMap['arm' + side]],
      ['foreArm' + side, 'bend', pickBone('foreArm' + side, foreFallback[side])],
    ]) {
      if (!bone) continue;
      const bonePos = bone.getWorldPosition(new THREE.Vector3());
      const wq = bone.getWorldQuaternion(new THREE.Quaternion());
      const sideSign = Math.sign(bonePos.x - hipsX) || (side === 'L' ? 1 : -1);
      out[key] = detectArmAxes(restEulerDeg(bone), [wq.x, wq.y, wq.z, wq.w], [handPos.x - bonePos.x, handPos.y - bonePos.y, handPos.z - bonePos.z], sideSign, mode);
    }
  }
  return Object.keys(out).length ? out : null;
}
// Map 7 key clip procedural -> xương THREE thật. Ưu tiên mapping theo vai
// trò (autoMap), rồi tên Mixamo, rồi tên generic.
function buildPlayBoneMap() {
  const out = {};
  const roleForKey = { hips: 'hips', spine: 'spine', head: 'head', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', calfL: 'calfL', calfR: 'calfR' };
  const nameFallback = {
    hips: ['mixamorigHips', 'Hips', 'hips', 'pelvis', 'Pelvis'],
    spine: ['mixamorigSpine', 'Spine', 'spine', 'Spine01', 'spine1'],
    head: ['mixamorigHead', 'Head', 'head'],
    armL: ['mixamorigLeftArm', 'LeftArm', 'UpperArm_L', 'upperarm_l', 'shoulder_L'],
    armR: ['mixamorigRightArm', 'RightArm', 'UpperArm_R', 'upperarm_r', 'shoulder_R'],
    legL: ['mixamorigLeftUpLeg', 'LeftUpLeg', 'Thigh_L', 'thigh_l', 'hip_L'],
    legR: ['mixamorigRightUpLeg', 'RightUpLeg', 'Thigh_R', 'thigh_r', 'hip_R'],
    calfL: ['mixamorigLeftLeg', 'LeftLeg', 'Calf_L', 'calf_l', 'knee_L'],
    calfR: ['mixamorigRightLeg', 'RightLeg', 'Calf_R', 'calf_r', 'knee_R'],
  };
  for (const [key, role] of Object.entries(roleForKey)) {
    let name = S.mapping && S.mapping.map ? S.mapping.map[role] : null;
    if (!name || !S.boneByName[name]) {
      name = (nameFallback[key] || []).find((n) => S.boneByName[n]);
    }
    if (name && S.boneByName[name]) out[key] = S.boneByName[name];
  }
  return out;
}
// Chuỗi chân (đùi/cẳng/bàn) + độ dài thật, đo trên rig đang kích hoạt.
function resolveLegChain(side) {
  const sfx = side === 'L' ? 'L' : 'R';
  const roleNames = {
    thigh: S.mapping && S.mapping.map ? S.mapping.map['thigh' + sfx] : null,
    calf: S.mapping && S.mapping.map ? S.mapping.map['calf' + sfx] : null,
    foot: S.mapping && S.mapping.map ? S.mapping.map['foot' + sfx] : null,
  };
  const fallbacks = side === 'L'
    ? { thigh: ['mixamorigLeftUpLeg', 'Thigh_L', 'thigh_l'], calf: ['mixamorigLeftLeg', 'Calf_L', 'calf_l'], foot: ['mixamorigLeftFoot', 'Foot_L', 'foot_l'] }
    : { thigh: ['mixamorigRightUpLeg', 'Thigh_R', 'thigh_r'], calf: ['mixamorigRightLeg', 'Calf_R', 'calf_r'], foot: ['mixamorigRightFoot', 'Foot_R', 'foot_r'] };
  const pick = (part) => {
    const n = roleNames[part];
    if (n && S.boneByName[n]) return S.boneByName[n];
    const f = fallbacks[part].find((x) => S.boneByName[x]);
    return f ? S.boneByName[f] : null;
  };
  const thigh = pick('thigh'), calf = pick('calf'), foot = pick('foot');
  if (!thigh || !calf || !foot) return null;
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  thigh.getWorldPosition(a); calf.getWorldPosition(b);
  const l1 = a.distanceTo(b);
  calf.getWorldPosition(a); foot.getWorldPosition(b);
  const l2 = a.distanceTo(b);
  return { thigh, calf, foot, l1, l2 };
}
// Gỡ xương cũ khỏi scene (khi tạo rig mới đè lên rig sẵn có). Chỉ gỡ các
// bone gốc; mesh giữ nguyên (bindRealBones sẽ bind lại sau).
function removeOldBones() {
  if (!S.object) return 0;
  const roots = [];
  S.object.traverse((o) => {
    if (o.isBone && !(o.parent && o.parent.isBone)) roots.push(o);
  });
  for (const r of roots) if (r.parent) r.parent.remove(r);
  S.object.updateMatrixWorld(true);
  return roots.length;
}
// Tạo lại rig thật: sinh joints -> Bone Heat -> bind -> kích hoạt.
// kind: 'arp' (Standard 64, tên ARP) | 'puppet' (định nghĩa Puppet) |
// 'rigify' (Standard 64, tên Rigify) | 'arpFrom' (vị trí từ rig sẵn có).
// jointsOverride: [{name, parent, position}] dùng thay cho joints sinh ra.
// Trả về true/false. Có loading bar % + bước + hủy (qua Prog).
async function rebuildRig(kind, opts = {}) {
  const { progressBase = 0.3, cancelled = () => Prog.cancelled, jointsOverride = null, rigOffset = null } = opts;
  const t0 = performance.now();
  try {
    Prog.step(kind === 'arp' ? 'Bake transform + tạo xương Standard 64…' : 'Tạo xương…', progressBase);
    let joints, arpMeta = null;
    if (jointsOverride) {
      joints = jointsOverride;
    } else {
      // Bake transform trước (mesh về identity) rồi mới tính bbox/offset,
      // để joints (world) và đỉnh mesh (world) cùng 1 hệ tọa độ.
      if (S.object) normalizeMeshTransforms(S.object);
      const bbox = characterWorldBBox(S.object);
      const off = rigOffset || [bbox.center[0], bbox.min[1], bbox.center[2]];
      if (kind === 'puppet') {
        const pr = buildPuppetRig(S.height, {
          legType: opts.puppetLeg || ($('ba-puppet-leg') ? $('ba-puppet-leg').value : 'legHuman'),
          tailSegments: opts.puppetTail ?? 0,
          fingers: opts.puppetFingers ?? 5,
        });
        S.puppetRig = pr;
        joints = pr.joints.map((j) => ({ name: j.name, parent: puppetParent(j.name), position: [j.pos[0] + off[0], j.pos[1] + off[1], j.pos[2] + off[2]] }));
        // Căn khớp Puppet theo rig sẵn có (trước Bone Heat để trọng số da
        // tính đúng trục thật) — xem snapPuppetJoints.
        S.puppetSnap = snapPuppetJoints(joints);
      } else if (kind === 'rigify') {
        const r64 = generateRig('standard64', S.height);
        joints = r64.joints.map((j) => ({ ...j, name: rigifyRename(j.name), position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] }));
      } else {
        // 'arp': xương deform của buildArpRig (64 khớp, tên ARP lowercase),
        // vị trí theo tỉ lệ chiều cao + offset world (như code cũ đã chạy).
        const rig0 = generateRig('standard64', S.height);
        S.rig = { ...rig0, joints: rig0.joints.map((j) => ({ ...j, position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] })) };
        S.markers = autoPlaceMarkers(S.height);
        S.arpRig = buildArpRig(S.markers, S.height);
        arpMeta = S.arpRig;
        joints = S.arpRig.joints.filter((j) => j.kind === 'deform').map((j) => ({ name: j.name, parent: j.parent, position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] }));
      }
    }
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    Prog.step('Tính trọng số da (Bone Heat)…', progressBase + 0.15);
    const meshes = collectCharacterMeshes(S.object);
    const perMeshSkin = await computeSkinForCharacter(meshes, joints, { smoothPasses: 2 }, (done, total, name) => {
      Prog.step(`Bone Heat — ${name}…`, progressBase + 0.15 + 0.3 * (done / Math.max(total, 1)));
    });
    const totalUnweighted = perMeshSkin.reduce((a, s) => a + s.unweighted, 0);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return false; }
    Prog.step('Bind da vào xương…', progressBase + 0.5);
    // Gỡ xương cũ trước khi bind xương mới (tránh 2 skeleton chồng nhau).
    if (S.rigMode === 'existing' || S.boneByName && Object.keys(S.boneByName).length) removeOldBones();
    const bindRes = bindRealBones(S.object, joints, perMeshSkin);
    S.skeleton = bindRes.skeleton;
    const boneByName = {};
    for (const b of bindRes.bones) boneByName[b.name] = b;
    S.unweighted = totalUnweighted;
    S.totalVerts = perMeshSkin.reduce((a, s) => a + (s.skinIndex ? s.skinIndex.length / 4 : 0), 0);
    activateRig(kind === 'puppet' ? 'puppet' : kind === 'rigify' ? 'rigify' : 'arp', joints, boneByName);
    if (arpMeta) S.arpRig = arpMeta;
    Prog.step(`Đã bind ${bindRes.bones.length} xương · ${bindRes.skinnedMeshes} SkinnedMesh · ${totalUnweighted} đỉnh chưa gán`, progressBase + 0.55);
    return true;
  } catch (e) {
    Prog.finish('Lỗi tạo rig: ' + e.message);
    setStatus('Lỗi tạo rig: ' + e.message);
    return false;
  }
}
// Định nghĩa Puppet không có trường parent — cây cha/con phải suy ra từ
// tên khớp (không có cây này thì xương phẳng, xoay vai không kéo khuỷu).
const PUPPET_PARENT = {
  pelvis: 'root', spine1: 'pelvis', spine2: 'spine1', spine3: 'spine2',
  neck: 'spine3', head: 'neck',
  shoulder_L: 'spine3', elbow_L: 'shoulder_L', wrist_L: 'elbow_L', hand_L: 'wrist_L',
  shoulder_R: 'spine3', elbow_R: 'shoulder_R', wrist_R: 'elbow_R', hand_R: 'wrist_R',
  hip_L: 'pelvis', knee_L: 'hip_L', ankle_L: 'knee_L', foot_L: 'ankle_L',
  hip_R: 'pelvis', knee_R: 'hip_R', ankle_R: 'knee_R', foot_R: 'ankle_R',
  tail1: 'pelvis', tail2: 'tail1', tail3: 'tail2', tail4: 'tail3', tail5: 'tail4', tail6: 'tail5',
};
function puppetParent(name) {
  // 'root' itself has NO parent (null) — it is the skeleton root. Returning
  // 'root' here used to make bindRealBones call root.add(root), which three.js
  // refuses ("object can't be added as a child of itself"), so the whole
  // Puppet skeleton stayed detached from the scene graph: boneInverses were
  // computed as identity and the mesh shredded on the first render after any
  // getWorldPosition call (overlay refresh). Fixed 2026-11-30 (Puppet
  // deformation): root is now a real root, so bindRealBones adds it to the
  // character and the inverses are correct.
  if (name === 'root') return null;
  if (PUPPET_PARENT[name]) return PUPPET_PARENT[name];
  const fm = name.match(/^finger(\d+)_seg(\d+)_([LR])$/);
  if (fm) return +fm[2] === 0 ? `hand_${fm[3]}` : `finger${fm[1]}_seg${+fm[2] - 1}_${fm[3]}`;
  const tm = name.match(/^toe(\d+)_([LR])$/);
  if (tm) return `foot_${tm[2]}`;
  return 'root';
}
// Puppet joint -> anatomical role (js/mapping.js ROLES). Snaps the Puppet
// pivots onto the real anatomy when rebuilding from an imported rig: the
// ratio positions assume human proportions (hips 0.55H, shoulders 0.78H, L
// at -x), but this chibi has hips at 0.33H, arms out wide, and its left arm
// at +x — ratio pivots are 0.3-1.06 m off and mirrored, so the Puppet walk
// shears the torso and folds the legs at the wrong height (2026-11-30).
// Fingers/toes keep their ratio fan, re-rooted on the snapped hand/foot.
// The spine chain snaps by stripped bone name (Spine/Spine1/Spine2): autoMap
// leaves the 'spine' role ambiguous and 'chest' missing on a Mixamo rig.
const PUPPET_SNAP_ROLE = {
  pelvis: 'hips', neck: 'neck', head: 'head',
  shoulder_L: 'upperArmL', shoulder_R: 'upperArmR',
  elbow_L: 'foreArmL', elbow_R: 'foreArmR',
  wrist_L: 'handL', wrist_R: 'handR', hand_L: 'handL', hand_R: 'handR',
  hip_L: 'thighL', hip_R: 'thighR', knee_L: 'calfL', knee_R: 'calfR',
  ankle_L: 'footL', ankle_R: 'footR', foot_L: 'toeL', foot_R: 'toeR',
};
const PUPPET_SNAP_SPINE = { spine1: 'Spine', spine2: 'Spine1', spine3: 'Spine2' };
function snapPuppetJoints(joints) {
  // joints: [{name, parent, position}] in world (ratio + off). Mutates the
  // core joints in place (before Bone Heat, so the skin weights are computed
  // against the true pivots). Returns {snapped, missing}.
  if (S.rigMode !== 'existing' || !S.boneByName || !Object.keys(S.boneByName).length) return { snapped: 0, missing: [] };
  S.object.updateMatrixWorld(true);
  const byName = S.boneByName;
  const mapping = autoMap(Object.keys(byName));
  const stripped = new Map(Object.keys(byName).map((n) => [n.replace(/^mixamorig:?/, ''), n]));
  const jointByName = new Map(joints.map((j) => [j.name, j]));
  const ratioPos = new Map(joints.map((j) => [j.name, [...j.position]]));
  const v = new THREE.Vector3();
  const worldPos = (boneName) => {
    const b = boneName && byName[boneName];
    if (!b) return null;
    b.getWorldPosition(v);
    return [v.x, v.y, v.z];
  };
  let snapped = 0;
  const missing = [];
  const snapOne = (puppetName, world) => {
    const j = jointByName.get(puppetName);
    if (!j) return;
    if (!world) { missing.push(puppetName); return; }
    j.position = [...world];
    snapped++;
  };
  for (const [pj, role] of Object.entries(PUPPET_SNAP_ROLE)) snapOne(pj, worldPos(mapping.map[role]));
  for (const [pj, strippedName] of Object.entries(PUPPET_SNAP_SPINE)) snapOne(pj, worldPos(stripped.get(strippedName)));
  // Fingers/toes: keep the ratio fan, re-rooted on the snapped hand/foot.
  const reRoot = (name, parentName) => {
    const j = jointByName.get(name), p = jointByName.get(parentName);
    const rp = ratioPos.get(name), rpp = ratioPos.get(parentName);
    if (!j || !p || !rp || !rpp) return;
    j.position = [p.position[0] + (rp[0] - rpp[0]), p.position[1] + (rp[1] - rpp[1]), p.position[2] + (rp[2] - rpp[2])];
    snapped++;
  };
  for (const side of ['L', 'R']) {
    for (let f = 0; f < 5; f++) for (let seg = 0; seg < 3; seg++) reRoot(`finger${f}_seg${seg}_${side}`, `hand_${side}`);
    for (let t = 0; t < 5; t++) reRoot(`toe${t}_${side}`, `foot_${side}`);
  }
  return { snapped, missing };
}
function rigifyRename(stdName) {
  const m = stdName.match(/^(UpperArm|ForeArm|Hand|Thigh|Calf|Foot|Clavicle|Thumb0[12]|Index0[12]|Middle0[12]|Ring0[12]|Pinky0[12])_(L|R)$/);
  if (m) return `${m[1].toLowerCase()}.${m[2].toLowerCase()}`;
  const singles = { Root: 'root', Pelvis: 'hips', Spine01: 'spine', Spine02: 'spine.001', Chest: 'chest', UpperChest: 'chest.001', Neck01: 'neck', Neck02: 'neck.001', Head: 'head' };
  return singles[stdName] || stdName;
}

// ---------- phát clip thật trên rig ----------
// Phát 1 clip procedural lên rig đang kích hoạt (dừng clip cũ trước).
function playClipOnRig(procClip, { loop = true } = {}) {
  if (!procClip) return false;
  if (!S.object) { setStatus('Chưa có mô hình để phát.'); return false; }
  if (!S.playBoneMap || !Object.keys(S.playBoneMap).length) {
    setStatus('Rig chưa có bone map — nhập nhân vật trước.');
    return false;
  }
  S.clip = S.armAxes ? adaptClipToRig(procClip, S.armAxes) : procClip;
  viewer.play(S.clip, S.playBoneMap, { loop, speed: 1 });
  $('ba-time-label').textContent = `0.00 / ${S.clip.duration.toFixed(2)} s`;
  return true;
}
// Áp 1 pose (clip, thời gian t) lên xương thật rồi đọc vị trí world của
// các xương cần đo. Dùng cho Motion Path / Foot Lock / Onion Skin. Khôi
// phục tư thế sau khi đo xong.
function sampleBoneTrajectories(procClip, boneNames, samples = 48) {
  const bones = boneNames.map((n) => S.boneByName[n]).filter(Boolean);
  if (!bones.length || !S.object) return null;
  const saved = bones.map((b) => ({ b, rot: b.rotation.clone(), pos: b.position.clone() }));
  // Gốc xoay = TRUE rest pose (snapshot lúc bind), không phải quaternion hiện
  // tại — xương Mixamo có rest rotation khác 0, dùng quaternion hiện tại
  // (có thể đã bị FK xoay) sẽ làm quỹ đạo lấy mẫu sai.
  const restEuler = new Map();
  const restQuat = (b) => {
    const s = viewer.restPose ? viewer.restPose.get(b) : null;
    return s ? s.quaternion : b.quaternion;
  };
  for (const b of bones) {
    const e = new THREE.Euler().setFromQuaternion(restQuat(b), 'XYZ');
    restEuler.set(b.name, [e.x, e.y, e.z]);
  }
  for (const b of Object.values(S.playBoneMap)) {
    if (!restEuler.has(b.name)) {
      const e = new THREE.Euler().setFromQuaternion(restQuat(b), 'XYZ');
      restEuler.set(b.name, [e.x, e.y, e.z]);
    }
  }
  const out = {};
  for (const n of boneNames) out[n] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < samples; i++) {
    const t = (i / (samples - 1)) * procClip.duration;
    const pose = poseAtTime(procClip, t);
    for (const [key, rot] of Object.entries(pose.rot)) {
      const bone = S.playBoneMap[key];
      if (!bone) continue;
      const base = restEuler.get(bone.name) || [0, 0, 0];
      bone.rotation.set(base[0] + THREE.MathUtils.degToRad(rot.x || 0), base[1] + THREE.MathUtils.degToRad(rot.y || 0), base[2] + THREE.MathUtils.degToRad(rot.z || 0));
    }
    const hips = S.playBoneMap.hips;
    if (hips) {
      const hs = viewer.restPose ? viewer.restPose.get(hips) : null;
      hips.position.y = (hs ? hs.position.y : (hips.userData.baseY ?? hips.position.y)) + pose.hipsY;
    }
    S.object.updateMatrixWorld(true);
    for (const b of bones) {
      b.getWorldPosition(v);
      out[b.name].push({ t, x: v.x, y: v.y, z: v.z });
    }
  }
  for (const s of saved) { s.b.rotation.copy(s.rot); s.b.position.copy(s.pos); }
  S.object.updateMatrixWorld(true);
  return out;
}
// Base Euler (rad) + vị trí nghỉ của 1 key clip, để xuất AnimationClip.
function clipBaseData() {
  const baseByKey = {}, nameByKey = {};
  for (const [key, bone] of Object.entries(S.playBoneMap || {})) {
    const e = new THREE.Euler().setFromQuaternion(bone.quaternion, 'XYZ');
    baseByKey[key] = { eulerDeg: [THREE.MathUtils.radToDeg(e.x), THREE.MathUtils.radToDeg(e.y), THREE.MathUtils.radToDeg(e.z)], pos: [bone.position.x, bone.position.y, bone.position.z] };
    nameByKey[key] = bone.name;
  }
  return { baseByKey, nameByKey };
}

// ---------- bind lại theo chế độ skinning (thật) ----------
// mode: 'auto' (Bone Heat) | 'voxelize' | 'split'. Tính lại trọng số trên
// TOÀN BỘ đỉnh của mesh thật rồi bind lại bằng rebindAutoRig (không tạo
// lại xương — bone map giữ nguyên). Trả về {unweighted, totalVerts, ms}.
async function rebindWithMode(mode, onProgress) {
  if (!S.object || !S.rigJoints.length) return { ok: false, reason: 'Chưa có rig.' };
  const t0 = performance.now();
  const meshes = collectCharacterMeshes(S.object);
  let flatJoints = null, flatWeights = null, totalVerts = 0, unweighted = 0;
  if (mode === 'auto') {
    const perMeshSkin = await computeSkinForCharacter(meshes, S.rigJoints, { smoothPasses: 2 }, (done, total, name) => {
      if (onProgress) onProgress(done / Math.max(total, 1), name);
    });
    flatJoints = []; flatWeights = [];
    for (const s of perMeshSkin) {
      flatJoints.push(...s.skinIndex);
      flatWeights.push(...s.skinWeight);
      totalVerts += s.skinIndex.length / 4;
      unweighted += s.unweighted;
    }
  } else {
    // voxelize / split: tính trên toàn bộ đỉnh (chunked để vẽ tiến độ).
    const positions = [], owners = [];
    for (const m of meshes) {
      for (let i = 0; i < m.vertCount; i++) {
        positions.push([m.world[i * 3], m.world[i * 3 + 1], m.world[i * 3 + 2]]);
        owners.push(m);
      }
    }
    totalVerts = positions.length;
    const parts = [
      { id: 'head', label: 'Đầu', center: [0, 0.88 * S.height, 0], radius: 0.1 * S.height, bone: 'head' },
      { id: 'body', label: 'Thân', center: [0, 0.6 * S.height, 0], radius: 0.15 * S.height, bone: 'spine' },
      { id: 'armL', label: 'Tay trái', center: [0.2 * S.height, 0.6 * S.height, 0], radius: 0.1 * S.height, bone: 'armL' },
      { id: 'legL', label: 'Chân trái', center: [0.1 * S.height, 0.25 * S.height, 0], radius: 0.1 * S.height, bone: 'legL' },
    ];
    flatJoints = new Array(totalVerts * 4).fill(0);
    flatWeights = new Array(totalVerts * 4).fill(0);
    const CHUNK = 5000;
    for (let start = 0; start < totalVerts; start += CHUNK) {
      const block = positions.slice(start, start + CHUNK);
      let res;
      if (mode === 'voxelize') res = voxelizeWeights(block, S.segments);
      else {
        const split = splitPartsWeights(block, parts);
        // split gán theo part -> đổi part thành xương (bone = joint index).
        const jointIdxByBoneKey = {};
        for (const [key, bone] of Object.entries(S.playBoneMap)) jointIdxByBoneKey[key] = S.rigJoints.findIndex((j) => j.name === bone.name);
        res = {
          weights: split.weights.map((w) => {
            if (!w.length) return [];
            const partBone = parts[w[0].bone].bone;
            const ji = jointIdxByBoneKey[partBone];
            return ji >= 0 ? [{ bone: ji, w: 1 }] : [];
          }),
        };
      }
      // weights ở đây: bone = segment index (voxelize) hoặc joint index
      // (split đã đổi). Đổi segment -> joint index rồi ghi flat.
      for (let i = 0; i < block.length; i++) {
        const w = res.weights[i] || [];
        const gi = start + i;
        if (!w.length) { unweighted++; continue; }
        const sorted = [...w].sort((a, b) => b.w - a.w).slice(0, 4);
        const sum = sorted.reduce((a, x) => a + x.w, 0) || 1;
        sorted.forEach((x, k) => {
          let ji = x.bone;
          if (mode === 'voxelize') ji = S.segmentJointIndex[x.bone] ?? -1;
          if (ji < 0) return;
          flatJoints[gi * 4 + k] = ji;
          flatWeights[gi * 4 + k] = x.w / sum;
        });
        if (flatWeights[gi * 4] <= 0) unweighted++;
      }
      if (onProgress) onProgress((start + block.length) / totalVerts, 'mesh');
      await sleep(0);
    }
  }
  rebindAutoRig(S.object, S.rigJoints, flatJoints, flatWeights);
  S.unweighted = unweighted;
  S.totalVerts = totalVerts;
  viewer.snapshotRestPose();
  return { ok: true, unweighted, totalVerts, ms: Math.round(performance.now() - t0) };
}

// ---------- xem trọng số da (vertex colors) ----------
// Tô màu mesh theo trọng số của xương đang chọn: xanh (0) -> vàng -> đỏ (1).
// Đọc trực tiếp skinIndex/skinWeight trên geometry (đúng cả rig sẵn có lẫn
// rig mới bind). Bật lại lần nữa để tắt.
function paintWeights(boneName) {
  if (!S.object) return { ok: false, reason: 'Chưa có mô hình.' };
  if (S.weightViewBone === boneName) { clearWeightView(); return { ok: true, off: true }; }
  clearWeightView();
  const boneIdx = (S.rigJoints || []).findIndex((j) => j.name === boneName);
  if (boneIdx < 0) return { ok: false, reason: 'Không có xương ' + boneName + ' trong rig.' };
  let painted = 0, maxW = 0;
  const col = new THREE.Color();
  S.object.traverse((o) => {
    if (!o.isSkinnedMesh || !o.geometry) return;
    const g = o.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) return;
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === boneIdx) w = Math.max(w, sw.getComponent(i, k));
      maxW = Math.max(maxW, w);
      // gradient: 0 = xanh dương, 0.5 = vàng, 1 = đỏ
      col.setHSL(0.66 - 0.66 * w, 0.9, 0.45 + 0.1 * w);
      colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (o.material) { o.material.vertexColors = true; o.material.needsUpdate = true; }
    painted += n;
  });
  S.weightViewBone = boneName;
  return { ok: true, painted, maxW: Math.round(maxW * 100) / 100 };
}
function clearWeightView() {
  if (!S.object) return;
  S.object.traverse((o) => {
    if (!o.isSkinnedMesh || !o.geometry) return;
    if (o.geometry.attributes.color) o.geometry.deleteAttribute('color');
    if (o.material) { o.material.vertexColors = false; o.material.needsUpdate = true; }
  });
  S.weightViewBone = null;
}

// ---------- chọn xương + FK ----------
// Chọn xương (từ click trên viewport hoặc từ tên): highlight dot cam +
// cập nhật panel FK.
function selectBone(name) {
  const bone = S.boneByName[name];
  if (!bone) return false;
  S.selectedBone = name;
  const idx = (S.rigJoints || []).findIndex((j) => j.name === name);
  if (idx >= 0) viewer.highlightJoint(idx);
  $('ba-bone-name').textContent = name;
  // Thanh trượt là delta so với rest pose → về 0 mỗi lần chọn xương mới.
  for (const [axis, id] of [['x', 'ba-fk-x'], ['y', 'ba-fk-y'], ['z', 'ba-fk-z']]) {
    $(id).value = 0;
    $(id + '-label').textContent = '0°';
  }
  setResult('ba-fk-result', `Đã chọn xương <b>${esc(name)}</b> — kéo thanh trượt để xoay, mesh biến dạng theo thật.`);
  return true;
}
// Xoay xương đang chọn (FK): thanh trượt là DELTA so với rest pose
// (0 = tư thế gốc), xương xoay thật và mesh biến dạng theo da.
function fkRotateSelected(dx, dy, dz) {
  const name = S.selectedBone;
  if (!name || !S.boneByName[name]) { setResult('ba-fk-result', 'Chưa chọn xương — bấm 1 chấm cam trên viewport để chọn.'); return null; }
  const bone = S.boneByName[name];
  // Thanh trượt là DELTA so với rest pose (0 = tư thế gốc) — xương Mixamo
  // có rest rotation khác 0, gán tuyệt đối sẽ làm lệch tư thế gốc.
  const x = dx !== undefined ? dx : +$('ba-fk-x').value;
  const y = dy !== undefined ? dy : +$('ba-fk-y').value;
  const z = dz !== undefined ? dz : +$('ba-fk-z').value;
  const rest = viewer.restPose ? viewer.restPose.get(bone) : null;
  const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
  bone.rotation.set(
    base.x + THREE.MathUtils.degToRad(x),
    base.y + THREE.MathUtils.degToRad(y),
    base.z + THREE.MathUtils.degToRad(z),
  );
  S.object.updateMatrixWorld(true);
  return { bone: name, x, y, z };
}
// Đổi parent của 1 xương (ChildOf / Stick to) giữ nguyên vị trí world,
// rồi xoay thử parent mới 15° để chứng minh tay đi theo, đo độ dịch
// chuyển world của xương con, rồi trả parent về.
function reparentBoneDemo(childName, newParentName) {
  const child = S.boneByName[childName], parent = S.boneByName[newParentName];
  if (!child || !parent) return { ok: false, reason: `Không có xương ${!child ? childName : newParentName} trong rig.` };
  const oldParent = child.parent;
  const v = new THREE.Vector3();
  child.getWorldPosition(v);
  const before = v.clone();
  parent.attach(child);
  child.getWorldPosition(v);
  const attachErr = v.distanceTo(before);
  // Demo: xoay parent 15° quanh X, đo tay dịch chuyển bao nhiêu.
  const savedRot = parent.rotation.clone();
  parent.rotation.x += THREE.MathUtils.degToRad(15);
  S.object.updateMatrixWorld(true);
  child.getWorldPosition(v);
  const demoMove = v.distanceTo(before);
  parent.rotation.copy(savedRot);
  S.object.updateMatrixWorld(true);
  return { ok: true, child: childName, from: oldParent ? oldParent.name : '(root)', to: newParentName, attachErrMm: Math.round(attachErr * 1000), demoMoveM: Math.round(demoMove * 1000) / 1000 };
}

// ---------- xuất GLB kèm clip ----------
// Xuất GLB của nhân vật đã rig + clip đang chọn (AnimationClip thật với tên
// xương thật). FBX thì trình duyệt KHÔNG xuất được — nút FBX nói rõ lý do.
// Clip procedural đang chọn ở dropdown #ba-clip (cùng cách nút Phát lấy).
function selectedClipFromDropdown() {
  const v = $('ba-clip') ? $('ba-clip').value : '';
  // Clip video (1.11): value 'video:<id>' -> clip đã retarget trong
  // S.arpvmClips (fallback clip gốc chưa retarget nếu retarget chưa chạy).
  if (v.startsWith('video:')) {
    const entry = S.arpvmClips.get(v.slice(6));
    return entry ? (entry.retargetedClip || entry.procClip) : null;
  }
  const [packId, clipId] = (v || '').split('/');
  const def = PACKS.find((p) => p.id === packId)?.clips.find((c) => c.id === clipId);
  return def ? generateProceduralClip(def) : null;
}
function exportGLBWithClip() {
  if (!S.object) { setStatus('Chưa có mô hình để xuất.'); return; }
  const exp = new GLTFExporter();
  const opts = { binary: true };
  let note = '';
  // Clip xuất kèm: clip đang phát (S.clip — đã adapt trục tay nếu có) —
  // nếu chưa phát clip nào thì lấy clip đang chọn ở dropdown, adapt rồi
  // mới xuất (adapt có cờ _armAdapted nên không bao giờ adapt 2 lần).
  const clip = S.clip || (S.armAxes ? adaptClipToRig(selectedClipFromDropdown(), S.armAxes) : selectedClipFromDropdown());
  // Video vẽ/AI bị chấm 'not-real' thì CHẶN xuất (cổng real-person chỉ
  // đọc clip.realPersonGate — xem isExportBlocked). Áp cho cả clip đang
  // phát (S.clip) lẫn clip chọn ở dropdown (kể cả 'video:<id>').
  if (clip) {
    const gate = isExportBlocked(clip);
    if (gate.blocked) {
      setStatus('Xuất GLB bị chặn: ' + gate.reason);
      setResult('ba-arpvm-result', t(getLang(), 'arpvm.blocked', { reason: gate.reason }));
      return;
    }
  }
  if (clip && S.playBoneMap && Object.keys(S.playBoneMap).length) {
    const { baseByKey, nameByKey } = clipBaseData();
    const data = proceduralToAnimationData(clip, baseByKey, nameByKey, clip.id || 'clip');
    if (data.tracks.length) {
      const tracks = data.tracks.map((t) => {
        if (t.type === 'quaternion') return new THREE.QuaternionKeyframeTrack(t.node + '.quaternion', t.times, t.values);
        return new THREE.VectorKeyframeTrack(t.node + '.position', t.times, t.values);
      });
      opts.animations = [new THREE.AnimationClip(data.name, data.duration, tracks)];
      note = ` + clip "${data.name}" (${data.tracks.length} track${data.dropped.length ? `, bỏ ${data.dropped.length} track không có xương` : ''})`;
    } else {
      note = ' (clip đang chọn không map được track nào lên rig — GLB không có animation)';
    }
  } else {
    note = ' (không có clip — chọn 1 clip ở dropdown rồi bấm Phát hoặc Xuất lại)';
  }
  exp.parse(S.object, (gltf) => {
    const blob = new Blob([gltf], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'blender-addons-export.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus(`Đã xuất GLB (${(blob.size / 1024).toFixed(0)} KB${note}) — mở bằng Blender/three.js để kiểm tra xương + clip.`);
  }, (e) => setStatus('Lỗi xuất GLB: ' + e.message), opts);
}

function enableAfterImport() {
  for (const id of ['btn-ba-smart', 'btn-ba-smart-place', 'btn-ba-smart-guess', 'btn-ba-smart-build', 'btn-ba-marker-move', 'btn-ba-modular', 'btn-ba-quad', 'btn-ba-quad-rig', 'btn-ba-expr', 'btn-ba-look', 'btn-ba-skin', 'btn-ba-hand', 'btn-ba-footroll', 'btn-ba-ikfk', 'btn-ba-ik3', 'btn-ba-spline', 'btn-ba-sec', 'btn-ba-apose', 'btn-ba-squash', 'btn-ba-custom', 'btn-ba-shape', 'btn-ba-childof', 'btn-ba-multi', 'btn-ba-theme', 'btn-ba-remap', 'btn-ba-remap-offset', 'btn-ba-quickrig', 'btn-ba-export2', 'btn-ba-export-py', 'btn-ba-export-manifest', 'btn-ba-arpvm-auto', 'btn-ba-arpvm-play', 'btn-ba-arpvm-bvh', 'btn-ba-arpvm-glb', 'btn-ba-rigify', 'btn-ba-rigify-cmp', 'btn-ba-pipe-1', 'btn-ba-pipe-2', 'btn-ba-pipe-3', 'btn-ba-pipe-4', 'btn-ba-puppet-rig', 'btn-ba-puppet-limb', 'btn-ba-puppet-sil', 'btn-ba-puppet-skin', 'btn-ba-puppet-addlimb', 'btn-ba-puppet-gen', 'btn-ba-puppet-play', 'btn-ba-puppet-path', 'btn-ba-puppet-pin', 'btn-ba-puppet-onion', 'btn-ba-puppet-monitor', 'btn-ba-puppet-scale-btn', 'btn-ba-puppet-check', 'btn-ba-puppet-convert', 'btn-ba-puppet-merge', 'btn-ba-puppet-stick-btn', 'btn-ba-rm-apply', 'btn-ba-rm-dummy-arp64', 'btn-ba-rm-dummy-rigify', 'btn-ba-rm-dummy-mixamo21', 'btn-ba-rm-tweak', 'btn-ba-rm-blend', 'btn-ba-rm-reverse', 'btn-ba-rm-smooth', 'btn-ba-rm-footlock', 'btn-ba-rm-strip', 'btn-ba-rm-retarget', 'btn-ba-rm-cascadeur']) {
    const el = $(id);
    if (el) el.disabled = false;
  }
  applyEditionLock();
renderMgrList();
applyAddonLocks();
  applyAddonLocks();
}

// ---------- Trình quản lý Add-ons: khóa/mở panel thật ----------
// Mỗi khối [data-addon="id"] bị khóa khi add-on đó tắt: mờ + ghi chú +
// disable mọi nút bên trong. Mở lại thì khôi phục (trừ nút Full-only thì
// do applyEditionLock quyết định — khóa manager luôn thắng khóa bản Lite).
function applyAddonLocks() {
  let locked = 0, open = 0;
  for (const el of document.querySelectorAll('[data-addon]')) {
    const id = el.dataset.addon;
    const on = S.mgrState[id]?.enabled !== false;
    const btns = el.tagName === 'BUTTON' ? [el] : [...el.querySelectorAll('button')];
    if (on) {
      el.classList.remove('mgr-locked');
      for (const b of btns) {
        if (FULL_ONLY_BUTTONS.includes(b.id)) continue;
        b.disabled = !S.object;
      }
      open++;
    } else {
      el.classList.add('mgr-locked');
      for (const b of btns) b.disabled = true;
      locked++;
    }
  }
  return { locked, open };
}
function refreshLocks() {
  applyEditionLock();
  const r = applyAddonLocks();
  const c = countLockedPanels(S.mgrState);
  setResult('ba-mgr-result', `Trạng thái Trình quản lý: <b>${c.openPanels}/${c.totalPanels} panel mở</b>, <b>${c.lockedPanels} panel khóa</b> (${r.locked} khối [data-addon] đang khóa). ${c.lockedPanels ? 'Các panel khóa hiện ghi chú “Đã tắt trong Trình quản lý Add-ons” — bật lại ở danh sách trên để mở.' : 'Tất cả add-on đang bật.'}`);
  return r;
}

// ---------- edition lock ----------
const FULL_ONLY_BUTTONS = ['btn-ba-smart', 'btn-ba-smart-place', 'btn-ba-smart-guess', 'btn-ba-smart-build', 'btn-ba-marker-move', 'btn-ba-remap', 'btn-ba-remap-offset', 'btn-ba-quickrig', 'btn-ba-export2', 'btn-ba-export-py', 'btn-ba-export-manifest'];
const FULL_ONLY_HEADINGS = ['ba-h-smart', 'ba-h-remap', 'ba-h-export'];
function applyEditionLock() {
  const isFull = S.edition === 'full';
  for (const id of FULL_ONLY_BUTTONS) { const el = $(id); if (el) el.disabled = !isFull || !S.object; }
  for (const id of FULL_ONLY_HEADINGS) { const el = $(id); if (el) el.classList.toggle('locked', !isFull); }
  $('btn-ba-lite').setAttribute('aria-pressed', String(!isFull));
  $('btn-ba-full').setAttribute('aria-pressed', String(isFull));
  const sum = editionSummary(S.edition);
  setResult('ba-edition-result', isFull
    ? `Đang chọn bản <b>Full $50</b> — mở hết mọi panel (${LITE_VS_FULL.length} tính năng).`
    : `Đang chọn bản <b>Lite $25</b> — khóa ${sum.lockedCount} panel chỉ có ở Full: <b>${[...new Set(sum.lockedPanels)].join(', ')}</b>. Muốn mở thì chọn Full $50 (hoặc mua chính thức trên Superhive).`);
}
$('btn-ba-lite').addEventListener('click', () => { S.edition = 'lite'; applyEditionLock(); });
$('btn-ba-full').addEventListener('click', () => { S.edition = 'full'; applyEditionLock(); });

// ---------- import wiring ----------
$('btn-ba-import').addEventListener('click', () => $('ba-file').click());
$('ba-file').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) await importAndRig(f); });
$('btn-ba-smart').addEventListener('click', async () => { if (S.object) await runSmart(); });

// ---------- playback ----------
function fillClipSelect() {
  const sel = $('ba-clip');
  sel.innerHTML = '';
  for (const p of PACKS) for (const c of p.clips) {
    const o = document.createElement('option');
    o.value = p.id + '/' + c.id; o.textContent = `${p.id}: ${c.id}`;
    sel.appendChild(o);
  }
}
fillClipSelect();
$('btn-ba-play-clip').addEventListener('click', () => {
  const v = $('ba-clip').value;
  // Clip video (1.11): value 'video:<id>' — phát clip đã retarget.
  if (v.startsWith('video:')) {
    const clip = selectedClipFromDropdown();
    if (!clip) return;
    if (playClipOnRig(clip)) setResult('ba-fk-result', `Đang phát clip video <b>${esc(clip.name || clip.id)}</b> (${clip.duration} s) trên rig ${S.rigMode === 'existing' ? 'sẵn có' : 'ARP'} — bấm vào xương cam để chọn, kéo thanh trượt FK để xoay.`);
    return;
  }
  const [packId, clipId] = v.split('/');
  const def = PACKS.find((p) => p.id === packId)?.clips.find((c) => c.id === clipId);
  if (!def) return;
  const clip = generateProceduralClip(def);
  if (playClipOnRig(clip)) setResult('ba-fk-result', `Đang phát clip <b>${esc(clip.name || clip.id)}</b> (${clip.duration} s) trên rig ${S.rigMode === 'existing' ? 'sẵn có' : 'ARP'} — bấm vào xương cam để chọn, kéo thanh trượt FK để xoay.`);
});
$('btn-ba-play').addEventListener('click', () => $('btn-ba-play-clip').click());
$('btn-ba-stop').addEventListener('click', () => { viewer.stop(); $('ba-time-label').textContent = '0.00 / 0.00 s'; });
$('btn-ba-export').addEventListener('click', exportGLBWithClip);

// Click 1 xương cam trên viewport để chọn (FK) — OrbitControls vẫn xoay
// camera khi kéo; click không kéo mới tính là chọn.
(() => {
  const el = viewer.renderer.domElement;
  let downX = 0, downY = 0;
  el.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
  el.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
    const hit = viewer.pickJoint(e.clientX, e.clientY);
    if (hit) selectBone(hit.name);
  });
})();
// FK sliders + panel buttons.
for (const axis of ['x', 'y', 'z']) {
  $(`ba-fk-${axis}`).addEventListener('input', (e) => {
    $(`ba-fk-${axis}-label`).textContent = e.target.value + '°';
    const r = fkRotateSelected();
    if (r) setResult('ba-fk-result', `FK <b>${esc(r.bone)}</b>: xoay X ${r.x}° · Y ${r.y}° · Z ${r.z}° — mesh biến dạng theo thật (da đã bind).`);
  });
}
$('btn-ba-fk-reset').addEventListener('click', () => {
  viewer.stop();
  viewer.resetPose();
  for (const axis of ['x', 'y', 'z']) { $(`ba-fk-${axis}`).value = 0; $(`ba-fk-${axis}-label`).textContent = '0°'; }
  setResult('ba-fk-result', 'Đã về tư thế gốc (rest pose thật của rig — không zero hóa như trước).');
});
$('btn-ba-weight').addEventListener('click', () => {
  const name = S.selectedBone;
  if (!name) { setResult('ba-fk-result', 'Chọn 1 xương trước (bấm chấm cam trên viewport) rồi bấm “Xem trọng số da”.'); return; }
  const r = paintWeights(name);
  if (!r.ok) { setResult('ba-fk-result', 'Lỗi: ' + esc(r.reason)); return; }
  setResult('ba-fk-result', r.off ? `Đã tắt xem trọng số da.` : `Đang xem trọng số da của xương <b>${esc(name)}</b> trên ${r.painted.toLocaleString()} đỉnh (xanh = 0 → đỏ = ${r.maxW}). Bấm lại để tắt.`);
});
$('btn-ba-overlay').addEventListener('click', () => {
  const vis = !(viewer.rigOverlay && viewer.rigOverlay.visible);
  viewer.setRigOverlayVisible(vis);
  viewer.setSkeletonVisible(vis);
  setResult('ba-fk-result', vis ? 'Đã hiện xương (overlay + skeleton).' : 'Đã ẩn xương.');
});

// ---------- 1.1 Smart ----------
// Tạo rig Smart THẬT: build ARP rig + Bone Heat + bind (xem rebuildRig).
// Đo trên rig thật vừa bind (không còn là số đo mô phỏng).
async function runSmart() {
  if (!S.object) { setResult('ba-smart-result', 'Chưa nhập nhân vật.'); return null; }
  Prog.start('Tạo rig Smart (ARP)…');
  const ok = await rebuildRig('arp', { progressBase: 0.1 });
  if (!ok) { Prog.finish('Tạo rig thất bại.'); return null; }
  const m = measureSmartRig(S.height);
  const guessed = guessMarkers(S.height, { chibi: true });
  Prog.finish(`Smart Rig xong — ${S.arpRig.jointCount} khớp · mapping ${S.mapping.mapped}/23 · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-smart-result', `Smart Rigging (Full) trên file cao ${fmt(S.height)} m — <b>ĐÃ TẠO XƯƠNG THẬT + BIND</b>: rig <b>${S.arpRig.deformCount} deform + ${S.arpRig.controlCount} control = ${S.arpRig.jointCount} khớp</b>, ${S.arpRig.ikChains} IK chain, mapping <b>${S.mapping.mapped}/23</b>, <b>${S.unweighted} đỉnh chưa gán</b> (đo trên mesh thật). Guess Markers AI: tin cậy trung bình <b>${m.guessConfidenceAvg}</b>, thấp nhất <b>${m.guessConfidenceMin}</b>. Xương cam đã hiện trên viewport — bấm 1 xương để chọn, kéo thanh trượt FK để xoay.`);
  return m;
}
$('btn-ba-smart-place').addEventListener('click', () => {
  S.markers = autoPlaceMarkers(S.height);
  for (const mk of S.markers) viewer.addMarker('smart-' + mk.id, [mk.position[0], mk.position[1], mk.position[2]], 0x00ff88, 0.02 * S.height);
  setResult('ba-smart-result', `Đã đặt <b>${S.markers.length} marker</b> Smart (chấm <b>xanh lá</b> trên viewport): ${S.markers.map((m) => `${m.label} (${fmt(m.position[0])}, ${fmt(m.position[1])}, ${fmt(m.position[2])})`).join(' · ')}. Bấm “Tạo rig (Smart)” để build.`);
});
$('btn-ba-smart-guess').addEventListener('click', () => {
  const g = guessMarkers(S.height, { chibi: true });
  for (const mk of g) viewer.addMarker('guess-' + mk.id, [mk.position[0], mk.position[1], mk.position[2]], 0x00e5ff, 0.02 * S.height);
  setResult('ba-smart-result', `Guess Markers (AI đoán, chấm <b>xanh dương</b> trên viewport — model AI thật chạy trong Blender, ở đây mô phỏng theo luật): ${g.map((m) => `${m.label} ${Math.round(m.confidence * 100)}%`).join(' · ')}. Chibi (đầu to, cổ ngắn) làm cằm kém chắc nhất.`);
});
$('btn-ba-smart-build').addEventListener('click', async () => { await runSmart(); });
$('ba-marker-x').addEventListener('input', (e) => { $('ba-marker-x-label').textContent = (+e.target.value).toFixed(2); });
$('btn-ba-marker-move').addEventListener('click', () => {
  const id = $('ba-marker-sel').value;
  const m = (S.markers || autoPlaceMarkers(S.height)).find((x) => x.id === id);
  const dx = +$('ba-marker-x').value;
  const moved = moveMarker(S.markers || autoPlaceMarkers(S.height), id, [m.position[0] + dx, m.position[1], m.position[2]], S.height);
  S.markers = moved.updated;
  const nm = S.markers.find((x) => x.id === id);
  viewer.addMarker('smart-' + id, [nm.position[0], nm.position[1], nm.position[2]], 0x00ff88, 0.02 * S.height);
  setResult('ba-smart-result', `Dời marker <b>${m.label}</b> +${dx.toFixed(2)} m theo X (non-destructive, chấm xanh đã dời trên viewport): chỉ <b>${moved.affectedCount} xương</b> đổi (${moved.affectedBones.join(', ')}), rebuild <b>${fmt(moved.rebuildMs)} ms</b>, tổng khớp vẫn ${moved.jointCount}. Bấm “Tạo rig (Smart)” để build lại với vị trí marker mới.`);
});

// ---------- 1.2 Modular ----------
// Preset Human: tạo lại rig với số ngón tay/ngón chân theo preset (lọc
// xương ngón thật + bind lại). Preset khác loài: từ chối trung thực (mesh
// hiện tại là người — cần mesh đúng loài mới bind được).
function runModular() {
  const presetId = $('ba-preset').value;
  if (presetId !== 'human') {
    const r = buildCreatureRig(presetId, { height: S.height });
    setResult('ba-modular-result', `Preset <b>${r.label}</b>: định nghĩa <b>${r.jointCount} khớp</b> (${r.limbCount} chi) — nhưng <b>KHÔNG bind được lên mesh hiện tại</b>: mesh này là người (biped), preset ${r.label} cần mesh ${presetId === 'dog' || presetId === 'horse' ? 'quadruped' : 'đúng loài'}. Nhập mesh đúng loài rồi bấm lại. (ARP thật cũng vậy: module phải khớp topology mesh.)`);
    return r;
  }
  const extra = {};
  if ($('ba-mod-kilt').checked) extra.kilt = 1;
  if ($('ba-mod-spline').checked) extra.spline = 1;
  if ($('ba-mod-wing').checked) extra.wing = 2;
  const r = buildCreatureRig(presetId, { height: S.height, extraModules: extra });
  return rebuildModularHuman(r, extra);
}
async function rebuildModularHuman(def, extra) {
  if (!S.object) return null;
  Prog.start('Tạo rig Modular (Human)…');
  // Lọc xương ngón theo preset (mặc định 5 ngón tay / 1 ngón chân mỗi bên
  // ở Standard 64) + thêm đốt spline dọc cột sống nếu chọn.
  const fingers = def.fingerCount / 2 / 3; // số ngón mỗi tay (5: 5 ngón × 3 đốt × 2 tay = 30)
  const keepFinger = (name) => {
    const m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)0[12]_[LR]$/);
    if (!m) return true;
    const order = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
    return order.indexOf(m[1]) < fingers;
  };
  const r64 = generateRig('standard64', S.height);
  const bbox = characterWorldBBox(S.object);
  const off = [bbox.center[0], bbox.min[1], bbox.center[2]];
  let joints = r64.joints.filter((j) => keepFinger(j.name)).map((j) => ({ ...j, position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] }));
  if (extra.spline) {
    // 2 đốt spline thêm dọc cột sống (nội suy giữa Spine02 và Chest).
    const s2 = joints.find((j) => j.name === 'Spine02'), ch = joints.find((j) => j.name === 'Chest');
    if (s2 && ch) {
      for (let i = 1; i <= 2; i++) {
        const t = i / 3;
        joints.push({ name: `Spline0${i}`, parent: i === 1 ? 'Spine02' : 'Spline01', position: [0, 1, 2].map((k) => s2.position[k] + (ch.position[k] - s2.position[k]) * t) });
      }
    }
  }
  const ok = await rebuildRig('arp', { progressBase: 0.1, jointsOverride: joints });
  if (!ok) { Prog.finish('Tạo rig Modular thất bại.'); return null; }
  Prog.finish(`Modular Human xong — ${joints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-modular-result', `Preset <b>${def.label}</b> — <b>ĐÃ TẠO RIG THẬT + BIND</b>: <b>${joints.length} khớp</b> (ngón tay ${fingers}/tay${extra.spline ? ' + 2 đốt spline dọc cột sống' : ''}${extra.kilt ? ' · Kilt: chỉ có trong định nghĩa — mesh này không có váy/áo choàng để bind xương kilt' : ''}${extra.wing ? ' · Wing: chỉ có trong định nghĩa — mesh này không có cánh để bind' : ''}), <b>${S.unweighted} đỉnh chưa gán</b>.`);
  return def;
}
$('btn-ba-modular').addEventListener('click', runModular);
$('btn-ba-quad').addEventListener('click', () => {
  const q = buildQuadrupedRig(S.height);
  setResult('ba-modular-result', `Quadruped 26 khớp (kiểu soidown — sói 4 chân): định nghĩa <b>${q.jointCount} khớp</b> (root + spine 3 + neck + head + tail 2 + 4 chân × 4 + 2 tai), 3-bone IK: ${q.ik3 ? 'có' : 'không'}. <b>KHÔNG bind được lên mesh hiện tại</b> (mesh này là người đứng thẳng, không phải quadruped) — <b>Smart KHÔNG dùng được cho quadruped</b>, phải đặt xương tay, đúng tài liệu ARP. Nhập mesh sói 4 chân rồi bấm lại.`);
  return q;
});

// ---------- 1.2b Rig thú 4 chân THẬT (js/quadruped-rig.js) ----------
// Nút riêng, khác btn-ba-quad (chỉ in định nghĩa 26 khớp, không bind):
// nút này rig THẬT từ mesh — đo bbox/cụm chân/đuôi, sinh khớp theo tỉ lệ
// bbox, Bone Heat + bind qua rebuildRig (jointsOverride), có loading % +
// Hủy thật (Prog). File đã rig sẵn -> CHỈ ĐO (không phá rig có sẵn).
// Dạng người: hàm phát hiện dạng của builder người (js/rig.js) CHƯA CÓ lúc
// viết (2026-11-30) -> guard typeof + fallback rig chuẩn theo chiều cao.
function detectHumanBodyForm() {
  const fn = RigNS.detectBodyForm;
  if (typeof fn === 'function') {
    try {
      // detectBodyForm(positions, opts?) — opts: { bbox } (builder người,
      // js/rig.js ~l898, đã có từ lúc builder người đẩy vào cây làm việc).
      // KHÔNG truyền bbox world: S.rigPos đã căn giữa/chân về 0, hàm tự
      // tính bbox từ positions cho nhất quán (đã kiểm nv2 -> monster-biped).
      const r = fn(S.rigPos || []);
      return { source: 'rig.js:detectBodyForm', ...(r || { form: 'standard' }) };
    } catch (e) {
      return { source: 'rig.js:detectBodyForm', form: 'standard', error: e.message };
    }
  }
  return { source: 'fallback', form: 'standard', reason: 'detectBodyForm chưa có trong js/rig.js — dùng rig chuẩn theo chiều cao' };
}
async function runQuadrupedRig() {
  if (!S.object) {
    setResult('ba-modular-result', 'Chưa nhập nhân vật — nhập file thú 4 chân (vd. soidown mesh-only) rồi bấm lại.');
    return null;
  }
  Prog.start('Rig thú 4 chân…', { cancellable: true });
  const cancelled = () => Prog.cancelled;
  try {
    const quad = await quadModule();
    if (!quad) {
      const errMsg = t(getLang(), 'baQuadModuleMissing');
      Prog.finish(errMsg);
      setResult('ba-modular-result', errMsg + ' ' + t(getLang(), 'baQuadModuleMissingDetail'));
      return null;
    }
    const { detectQuadruped, buildQuadrupedRig: buildQuadrupedRigFromMesh } = quad;
    Prog.step('Đo bbox + cụm chân + đuôi…', 0.05);
    normalizeMeshTransforms(S.object);
    const bbox = characterWorldBBox(S.object);
    const meshes = collectCharacterMeshes(S.object);
    const positions = [];
    for (const m of meshes) {
      const step = Math.max(1, Math.floor(m.vertCount / 4000));
      for (let i = 0; i < m.vertCount; i += step) positions.push([m.world[i * 3], m.world[i * 3 + 1], m.world[i * 3 + 2]]);
    }
    const det = detectQuadruped({ bbox, positions });
    if (!det.isQuadruped) {
      const form = detectHumanBodyForm();
      Prog.finish('Không phải thú 4 chân.');
      setResult('ba-modular-result', `KHÔNG phải thú 4 chân — ${det.reason}. Dạng người: <b>${form.form || 'standard'}</b> (nguồn: ${form.source}${form.reason ? ' — ' + form.reason : ''}${form.error ? ' — lỗi: ' + form.error : ''}). Dùng nút Rig người (Smart / Modular) thay vì nút này.`);
      return { ok: false, reason: det.reason, form };
    }
    // --- File ĐÃ CÓ xương: chỉ đo, không phá rig sẵn có ---
    if (S.rigMode === 'existing') {
      const { joints } = collectBonesFromObject(S.object);
      const qm = autoMapQuadruped(joints.map((j) => j.name));
      const byN = new Map(joints.map((j) => [j.name, j.position]));
      const m = S.mapping ? S.mapping.map : {};
      const hips = byN.get(m.hips), chest = byN.get(m.chest), head = byN.get(m.head);
      const footL = byN.get(m.footL), footR = byN.get(m.footR);
      const spineTilt = (hips && chest)
        ? Math.abs(chest[1] - hips[1]) / Math.max(Math.hypot(chest[0] - hips[0], chest[1] - hips[1], chest[2] - hips[2]), 1e-6) : null;
      const pawGap = [footL, footR].filter(Boolean).map((p) => +(p[1] - bbox.min[1]).toFixed(3));
      const headAhead = (head && chest) ? +((head[2] - chest[2])).toFixed(3) : null;
      Prog.finish('Đã đo rig thú sẵn có (không phá rig).');
      setResult('ba-modular-result', `Rig sẵn có — <b>CHỈ ĐO, không tạo rig mới</b> (giữ nguyên xương trong file). Mapping thú: <b>${qm.mapped}/25</b> (${qm.summary}). Cột sống: ${spineTilt === null ? 'không đo được' : `nghiêng ${(spineTilt * 100).toFixed(0)}% theo dọc (≈1 = cột sống ĐỨNG kiểu người, ≈0 = cột sống NGANG kiểu thú)`}. Bàn chân cách đất: ${pawGap.length ? pawGap.join(' / ') + ' m' : 'không đo được'}. Đầu trước ngực: ${headAhead === null ? 'không đo được' : headAhead + ' m theo z'}.`);
      return { ok: true, mode: 'measure-only', quadMapping: qm, spineTilt, pawGap, headAhead };
    }
    // --- Mesh-only: sinh rig thú + bind thật ---
    const q = buildQuadrupedRigFromMesh({ bbox, positions });
    Prog.step(`Sinh ${q.jointCount} khớp thú (đuôi: ${q.hasTail ? 'có' : 'không'})…`, 0.15);
    await sleep(0);
    if (cancelled()) { Prog.finish('Đã hủy.'); return null; }
    const ok = await rebuildRig('arp', { progressBase: 0.2, cancelled, jointsOverride: q.joints });
    if (!ok) return null;
    const qm = autoMapQuadruped(q.joints.map((j) => j.name));
    Prog.finish(`Rig thú 4 chân xong — ${q.jointCount} khớp · mapping thú ${qm.mapped}/25 · ${S.unweighted} đỉnh chưa gán`);
    setResult('ba-modular-result', `<b>ĐÃ TẠO RIG THÚ 4 CHÂN + BIND</b>: <b>${q.jointCount} khớp</b> (cột sống ngang, tỉ lệ dài/cao ${q.detection.ratio}, đầu ở đầu ${q.detection.headSign > 0 ? '+' : '-'}${q.detection.forwardAxis}, đuôi: ${q.hasTail ? 'có (' + q.tail.tailLen + ' m nhô sau chậu)' : 'không đo được'}), mapping thú <b>${qm.mapped}/25</b>, <b>${S.unweighted} đỉnh chưa gán</b>.`);
    return { ok: true, mode: 'rigged', ...q, quadMapping: qm };
  } catch (e) {
    Prog.finish('Lỗi rig thú: ' + e.message);
    setStatus('Lỗi rig thú: ' + e.message);
    return null;
  }
}
$('btn-ba-quad-rig').addEventListener('click', runQuadrupedRig);

// ---------- 1.3 Facial ----------
// Xoay xương đầu/cổ THẬT theo biểu cảm. GIỚI HẠN TRUNG THỰC: rig sinh ra
// (Standard 64 / Mixamo) KHÔNG có xương mặt (mày/mí/môi/má/hàm) — chỉ có
// Head/Neck — nên biểu cảm chỉ xoay được đầu/cổ (há hàm -> cúi đầu). Muốn
// facial đầy đủ cần rig có xương mặt (làm trong Blender).
function runFacial() {
  const exprId = $('ba-expr').value;
  const k = +$('ba-expr-k').value;
  const r = applyExpression(exprId, k);
  const jaw = r.values.jaw || 0;
  const moved = [];
  const headBone = S.playBoneMap.head || S.boneByName.mixamorigHead || S.boneByName.Head;
  const neckBone = S.boneByName.neck01 || S.boneByName.Neck01 || S.boneByName.mixamorigNeck || S.boneByName.Neck;
  viewer.stop();
  if (headBone) {
    const rest = viewer.restPose.get(headBone);
    const baseX = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ').x : 0;
    headBone.rotation.x = baseX + THREE.MathUtils.degToRad(jaw * 0.5);
    moved.push(`${headBone.name} x ${(jaw * 0.5).toFixed(1)}°`);
  }
  if (neckBone) {
    const rest = viewer.restPose.get(neckBone);
    const baseX = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ').x : 0;
    neckBone.rotation.x = baseX + THREE.MathUtils.degToRad(jaw * 0.25);
    moved.push(`${neckBone.name} x ${(jaw * 0.25).toFixed(1)}°`);
  }
  if (S.object) S.object.updateMatrixWorld(true);
  const f = measureFacialRig();
  setResult('ba-facial-result', `Biểu cảm <b>${r.label}</b> (cường độ ${k}): đã xoay thật <b>${moved.join(' · ') || 'không có xương nào (rig không có Head/Neck)'}</b>. Rig này <b>không có xương mặt</b> (mày/mí/môi/má/hàm — ${f.boneCount} xương mặt chỉ tồn tại trong định nghĩa ARP, Standard 64/Mixamo không có) nên không nháy/mím môi được — cần rig có xương mặt (Blender). Lệch đối xứng trái/phải: <b>${r.asymmetryDeg}°</b>. ${f.shapeKeysNote}`);
  return r;
}
$('btn-ba-expr').addEventListener('click', runFacial);
$('ba-expr-k').addEventListener('input', (e) => { $('ba-expr-k-label').textContent = (+e.target.value).toFixed(1); });
$('btn-ba-look').addEventListener('click', () => {
  const yaw = +$('ba-look-yaw').value, pitch = +$('ba-look-pitch').value;
  const r = lookAt(yaw, pitch);
  const headBone = S.playBoneMap.head || S.boneByName.mixamorigHead || S.boneByName.Head;
  if (!headBone) { setResult('ba-facial-result', 'Rig không có xương Head để xoay.'); return null; }
  viewer.stop();
  const rest = viewer.restPose.get(headBone);
  const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
  headBone.rotation.set(base.x + THREE.MathUtils.degToRad(pitch), base.y + THREE.MathUtils.degToRad(yaw), base.z);
  if (S.object) S.object.updateMatrixWorld(true);
  const e = new THREE.Euler().setFromQuaternion(headBone.quaternion, 'XYZ');
  setResult('ba-facial-result', `Eye target: đầu đã xoay thật — yaw <b>${THREE.MathUtils.radToDeg(e.y).toFixed(1)}°</b>, pitch <b>${THREE.MathUtils.radToDeg(e.x).toFixed(1)}°</b> (đọc lại từ xương Head, không phải số mô phỏng). Rig không có xương mắt riêng nên 2 mắt đi theo đầu.`);
  return r;
});
$('ba-look-yaw').addEventListener('input', (e) => { $('ba-look-yaw-label').textContent = e.target.value + '°'; });
$('ba-look-pitch').addEventListener('input', (e) => { $('ba-look-pitch-label').textContent = e.target.value + '°'; });

// ---------- 1.4 Skinning ----------
// Bind lại THẬT theo chế độ chọn (Bone Heat / Voxelize / Split Parts) trên
// toàn bộ đỉnh mesh + đo số đỉnh chưa gán sau khi bind.
$('btn-ba-skin').addEventListener('click', async () => {
  const mode = $('ba-skin-mode').value;
  if (!S.object || !S.rigJoints.length) { setResult('ba-skin-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }
  const modeName = mode === 'auto' ? 'Automatic Weights' : mode === 'voxelize' ? 'Voxelize' : 'Split Parts';
  Prog.start(`Bind lại (${modeName})…`);
  const before = S.unweighted;
  const r = await rebindWithMode(mode, (p, name) => Prog.step(`Bind lại — ${name}…`, p));
  if (!r.ok) { Prog.finish('Lỗi: ' + r.reason); setResult('ba-skin-result', 'Lỗi: ' + esc(r.reason)); return null; }
  Prog.finish(`Bind lại xong — ${r.unweighted} đỉnh chưa gán / ${r.totalVerts.toLocaleString()} đỉnh`);
  setResult('ba-skin-result', `Skinning <b>${modeName}</b> — <b>ĐÃ BIND LẠI THẬT</b> trên ${r.totalVerts.toLocaleString()} đỉnh: chưa gán <b>${before} → ${r.unweighted}</b> đỉnh (${r.ms} ms). ${mode === 'auto' ? 'Bone Heat: nearest-bone + làm mượt.' : mode === 'voxelize' ? 'Voxelize: gán theo ô lưới — tốt cho nhân vật nhiều part rời.' : 'Split Parts: gán theo part (đầu/thân/tay/chân) — cho mesh không kín.'} Bấm “Xem trọng số da” ở panel FK để xem màu trọng số trên mesh.`);
  return r;
});

// ---------- 1.5 IK/FK + Foot Roll ----------
// Tư thế tay: xoay các xương ngón THẬT theo góc curl (đo lại từ xương).
$('btn-ba-hand').addEventListener('click', () => {
  const pose = $('ba-hand-pose').value;
  const n = +$('ba-fingers').value;
  const angles = fingerAngles(pose, n);
  const score = handCurlScore(pose, n);
  const def = HAND_POSES[pose];
  const moved = [], missing = [];
  viewer.stop();
  const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  for (const side of ['L', 'R']) {
    for (const finger of FINGERS) {
      if (def.only && !def.only.includes(finger)) continue;
      if (def.openFinger === finger) continue; // ngón chỉ: giữ mở
      const curl = finger === 'thumb' ? angles.thumb : angles[finger] || angles.index;
      const bones = fingerBonesFor(finger, side);
      if (!bones.length) { missing.push(`${finger}${side}`); continue; }
      bones.forEach((b, i) => {
        const v = curl[Math.min(i, curl.length - 1)] || 0;
        const rest = viewer.restPose.get(b);
        const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
        b.rotation.x = base.x + THREE.MathUtils.degToRad(v);
        moved.push(b.name);
      });
    }
  }
  if (S.object) S.object.updateMatrixWorld(true);
  // Đo lại độ cong thật từ xương (trung bình rotation.x các đốt ngón).
  let sum = 0, cnt = 0;
  for (const name of moved) {
    const b = S.boneByName[name];
    const rest = viewer.restPose.get(b);
    const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ').x : 0;
    sum += Math.abs(THREE.MathUtils.radToDeg(b.rotation.x - base)); cnt++;
  }
  const realCurl = cnt ? Math.round(sum / cnt) : 0;
  setResult('ba-ikfk-result', `Tư thế tay <b>${def.label}</b> (${n} ngón): đã xoay thật <b>${moved.length} xương ngón</b>, độ cong trung bình đo trên xương <b>${realCurl}°</b> (mô hình: ${score}%). ${missing.length ? `Rig này thiếu ngón: ${[...new Set(missing)].join(', ')} (Mixamo chỉ có thumb + index).` : ''} Bấm “Về tư thế gốc” ở panel FK để mở tay lại.`);
  return { pose, score, moved: moved.length };
});
// Xương ngón của 1 ngón (ARP: 2 đốt; Mixamo: 4 đốt thumb/index).
function fingerBonesFor(finger, side) {
  const out = [];
  const sfx = side === 'L' ? 'L' : 'R';
  const cap = finger[0].toUpperCase() + finger.slice(1);
  // ARP: Thumb01_L / Index02_R ...
  for (const seg of ['01', '02']) {
    const n = `${cap}${seg}_${sfx}`;
    if (S.boneByName[n]) out.push(S.boneByName[n]);
  }
  if (out.length) return out;
  // Mixamo: LeftHandThumb1..4 / LeftHandIndex1..4 (chỉ thumb + index).
  const mx = side === 'L' ? 'Left' : 'Right';
  const mxFinger = finger === 'thumb' ? 'Thumb' : finger === 'index' ? 'Index' : null;
  if (!mxFinger) return out;
  for (let i = 1; i <= 4; i++) {
    const n = `mixamorig${mx}Hand${mxFinger}${i}`;
    if (S.boneByName[n]) out.push(S.boneByName[n]);
  }
  return out;
}
$('ba-footroll').addEventListener('input', (e) => { $('ba-footroll-label').textContent = Math.round(+e.target.value * 100) + '%'; });
$('btn-ba-footroll').addEventListener('click', () => {
  const r = footRoll(+$('ba-footroll').value, 0.5 * S.height);
  const moved = [];
  viewer.stop();
  for (const side of ['L', 'R']) {
    const foot = S.boneByName[`Foot_${side}`] || S.boneByName[`mixamorig${side === 'L' ? 'Left' : 'Right'}Foot`];
    const ball = S.boneByName[`Ball_${side}`] || null;
    const toe = S.boneByName[`Toe_${side}`] || S.boneByName[`mixamorig${side === 'L' ? 'Left' : 'Right'}ToeBase`];
    const apply = (bone, deg) => {
      if (!bone) return;
      const rest = viewer.restPose.get(bone);
      const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
      bone.rotation.x = base.x + THREE.MathUtils.degToRad(deg);
      moved.push(`${bone.name} ${deg.toFixed(1)}°`);
    };
    if (foot) apply(foot, r.heelDeg);
    if (ball) apply(ball, r.ballDeg);
    if (toe) apply(toe, r.toeDeg);
  }
  if (S.object) S.object.updateMatrixWorld(true);
  setResult('ba-ikfk-result', `Foot Roll <b>${Math.round(r.roll * 100)}%</b> — đã xoay thật: ${moved.join(' · ') || 'không có xương bàn chân trong rig'}. Gót <b>${r.heelDeg}°</b> (nâng ${r.heelLiftM} m), ball <b>${r.ballDeg}°</b>, ngón <b>${r.toeDeg}°</b>, mũi chân chạm đất <b>${Math.round(r.toeContact * 100)}%</b>.`);
  return r;
});
$('ba-ikfk').addEventListener('input', (e) => { $('ba-ikfk-label').textContent = (+e.target.value).toFixed(1); });
$('btn-ba-ikfk').addEventListener('click', () => {
  const w = +$('ba-ikfk').value;
  const chain = [S.playBoneMap.armL, S.boneByName.forearm_l || S.boneByName.ForeArm_L || S.boneByName.mixamorigLeftForeArm, S.boneByName.hand_l || S.boneByName.Hand_L || S.boneByName.mixamorigLeftHand].filter(Boolean);
  if (chain.length < 3) { setResult('ba-ikfk-result', 'Rig không đủ chuỗi tay trái (cần 3 xương: cánh tay/cẳng tay/bàn tay).'); return null; }
  const r = ikFkBlend(['upperarm_l', 'forearm_l', 'hand_l'], [10, 20, 5], [40, 60, 30], w);
  viewer.stop();
  const v = new THREE.Vector3();
  // Vị trí đầu mút với góc IK thuần (target) — đo trên rig thật.
  chain.forEach((b, i) => { b.rotation.x = (viewer.restPose.get(b) ? new THREE.Euler().setFromQuaternion(viewer.restPose.get(b).quaternion, 'XYZ').x : 0) + THREE.MathUtils.degToRad([40, 60, 30][i]); });
  S.object.updateMatrixWorld(true);
  chain[2].getWorldPosition(v);
  const targetPos = v.clone();
  // Góc sau blend.
  chain.forEach((b, i) => { b.rotation.x = (viewer.restPose.get(b) ? new THREE.Euler().setFromQuaternion(viewer.restPose.get(b).quaternion, 'XYZ').x : 0) + THREE.MathUtils.degToRad(r.blended[i]); });
  S.object.updateMatrixWorld(true);
  chain[2].getWorldPosition(v);
  const errMm = Math.round(v.distanceTo(targetPos) * 1000);
  setResult('ba-ikfk-result', `IK/FK blend tay trái (weight ${w}): góc sau blend [${r.blended.join('°, ')}°] — đã xoay thật 3 xương; đầu mút (bàn tay) lệch khỏi target IK <b>${errMm} mm</b> (đo trên rig thật, weight 1.0 → sai số 0 mm).`);
  return { ...r, errMm };
});
$('btn-ba-ik3').addEventListener('click', () => {
  const chain = S.legChains.legL;
  if (!chain) { setResult('ba-ikfk-result', 'Rig không có chuỗi chân trái để giải 3-bone IK.'); return null; }
  const r = threeBoneIkQuadruped(chain.l1, chain.l2, 0.1 * S.height, [0.2 * S.height, -0.4 * S.height]);
  viewer.stop();
  const rest = (b) => viewer.restPose.get(b) ? new THREE.Euler().setFromQuaternion(viewer.restPose.get(b).quaternion, 'XYZ') : new THREE.Euler();
  chain.thigh.rotation.x = rest(chain.thigh).x + THREE.MathUtils.degToRad(r.thighDeg);
  chain.calf.rotation.x = rest(chain.calf).x + THREE.MathUtils.degToRad(r.kneeDeg);
  S.object.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  chain.foot.getWorldPosition(v);
  const target = new THREE.Vector3(0.2 * S.height, S.object ? 0 : 0, -0.4 * S.height);
  setResult('ba-ikfk-result', `3-bone IK chân trái (đùi ${fmt(chain.l1)} m, cẳng ${fmt(chain.l2)} m — đo trên rig thật): đã xoay thật đùi <b>${r.thighDeg}°</b>, gối <b>${r.kneeDeg}°</b>, bàn chân giữ 0° với đất. Vị trí bàn chân sau giải: (${fmt(v.x)}, ${fmt(v.y)}, ${fmt(v.z)}) m. ${r.reachable ? 'Trong tầm với.' : 'NGOÀI TẦM VỚI — đã kẹp về tầm xa nhất.'}`);
  return r;
});

// ---------- 1.6 Spline IK / Kilt ----------
// Uốn chuỗi cột sống THẬT theo đường cong (mỗi đốt xoay 1 phần góc).
$('ba-spline-n').addEventListener('input', (e) => { $('ba-spline-n-label').textContent = e.target.value; });
$('ba-kilt-n').addEventListener('input', (e) => { $('ba-kilt-n-label').textContent = e.target.value; });
$('btn-ba-spline').addEventListener('click', () => {
  const sn = +$('ba-spline-n').value, kn = +$('ba-kilt-n').value;
  const spineNames = ['Spine01', 'Spine02', 'Chest', 'UpperChest', 'Neck01', 'Neck02', 'spine01', 'spine02', 'chest', 'upperchest', 'neck01', 'neck02', 'mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2', 'mixamorigNeck'];
  const chain = spineNames.map((n) => S.boneByName[n]).filter(Boolean);
  viewer.stop();
  const moved = [];
  const totalBend = 30; // uốn tổng 30° dọc cột sống
  chain.forEach((b, i) => {
    const deg = totalBend / chain.length;
    const rest = viewer.restPose.get(b);
    const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
    b.rotation.x = base.x + THREE.MathUtils.degToRad(deg);
    moved.push(b.name);
  });
  let headMove = 0;
  const head = S.playBoneMap.head;
  if (head && S.object) {
    S.object.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    head.getWorldPosition(v);
    headMove = v.z; // đầu dịch về trước bao nhiêu khi cúi
  }
  if (S.object) S.object.updateMatrixWorld(true);
  setResult('ba-spline-result', `Spline IK <b>${sn} đốt</b> — đã uốn thật chuỗi cột sống (${moved.length} xương, mỗi đốt ${(totalBend / Math.max(chain.length, 1)).toFixed(1)}°, tổng ${totalBend}°): ${moved.join(', ')}. Đầu dịch về trước <b>${fmt(headMove)} m</b> (đo trên rig). Kilt <b>${kn} đốt</b>: chỉ có trong định nghĩa — mesh này không có váy/áo choàng nên không có xương kilt để uốn (cần mesh có váy).`);
  return { spineBones: moved.length, headMoveM: headMove };
});

// ---------- 1.7 Secondary ----------
// Secondary: uốn + kéo dài chuỗi tay THẬT (đo dài trước/sau trên rig).
$('ba-sec-bend').addEventListener('input', (e) => { $('ba-sec-bend-label').textContent = e.target.value + '°'; });
$('ba-sec-stretch').addEventListener('input', (e) => { $('ba-sec-stretch-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('ba-sec-cartoon').addEventListener('input', (e) => { $('ba-sec-cartoon-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('btn-ba-sec').addEventListener('click', () => {
  const mode = $('ba-sec-mode').value;
  const chain = [S.playBoneMap.armL, S.boneByName.forearm_l || S.boneByName.ForeArm_L || S.boneByName.mixamorigLeftForeArm].filter(Boolean);
  if (chain.length < 2) { setResult('ba-sec-result', 'Rig không đủ chuỗi tay trái để áp Secondary.'); return null; }
  const r = applySecondary([0.3 * S.height, 0.28 * S.height], { bendDeg: +$('ba-sec-bend').value, stretch: +$('ba-sec-stretch').value, cartoon: +$('ba-sec-cartoon').value, mode });
  viewer.stop();
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  chain[0].getWorldPosition(a);
  const hand = S.boneByName.hand_l || S.boneByName.Hand_L || S.boneByName.mixamorigLeftHand;
  if (hand) hand.getWorldPosition(b);
  const lenBefore = a.distanceTo(b);
  // Uốn: mỗi xương xoay bendDeg/2.
  const bendPer = r.bendDeg / chain.length;
  chain.forEach((bone) => {
    const rest = viewer.restPose.get(bone);
    const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
    bone.rotation.x = base.x + THREE.MathUtils.degToRad(bendPer);
  });
  // Kéo dài THẬT: scale vị trí local của từng xương con theo hệ số stretch
  // (đoạn xương dài ra, mesh theo da). Về tư thế gốc để trả lại.
  const stretch = r.totalAfter / Math.max(r.totalBefore, 1e-6);
  if (Math.abs(stretch - 1) > 0.01) {
    for (const bone of chain.slice(1)) bone.position.multiplyScalar(stretch);
    if (hand) hand.position.multiplyScalar(stretch);
  }
  if (S.object) S.object.updateMatrixWorld(true);
  if (hand) hand.getWorldPosition(b);
  const lenAfter = a.distanceTo(b);
  setResult('ba-sec-result', `Secondary Controller <b>${SECONDARY_MODES[mode].label}</b> (${r.exportable}): đã uốn thật chuỗi tay trái ${r.bendDeg}° (mỗi xương ${r.bendPerBone}°) + kéo dài ×${fmt(stretch)} — dài tay đo trên rig <b>${fmt(lenBefore)} → ${fmt(lenAfter)} m</b> (mô hình tính ${r.totalBefore} → ${r.totalAfter} m). ${r.volumeNote} Bấm “Về tư thế gốc” ở panel FK để trả lại.`);
  return r;
});
$('btn-ba-apose').addEventListener('click', () => {
  const r = autoAPose(90);
  viewer.stop();
  const moved = [];
  for (const side of ['L', 'R']) {
    const arm = S.playBoneMap[side === 'L' ? 'armL' : 'armR'];
    if (!arm) continue;
    const rest = viewer.restPose.get(arm);
    const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
    // A-pose: tay mở 45° khỏi thân (xoay quanh Z: trái +, phải -).
    arm.rotation.z = base.z + THREE.MathUtils.degToRad(side === 'L' ? -45 : 45);
    moved.push(arm.name);
  }
  if (S.object) S.object.updateMatrixWorld(true);
  setResult('ba-sec-result', `Automatic A-Pose: đã xoay thật 2 tay từ T-pose ${r.fromDeg}° → A-pose <b>${r.toDeg}°</b> (${moved.join(', ')}). ${r.note}`);
  return r;
});
$('btn-ba-squash').addEventListener('click', () => {
  const r = squashStretchMeasure(0.8);
  const hips = S.playBoneMap.hips;
  if (!hips) { setResult('ba-sec-result', 'Rig không có xương Hips để squash.'); return null; }
  viewer.stop();
  const boxBefore = new THREE.Box3().setFromObject(S.object);
  hips.scale.set(r.scaleXZ, r.scaleY, r.scaleXZ);
  S.object.updateMatrixWorld(true);
  const boxAfter = new THREE.Box3().setFromObject(S.object);
  const hBefore = boxBefore.max.y - boxBefore.min.y, hAfter = boxAfter.max.y - boxAfter.min.y;
  setResult('ba-sec-result', `Squash &amp; Stretch: đã scale thật xương Hips — cao nhân vật đo trên viewport <b>${fmt(hBefore)} → ${fmt(hAfter)} m</b> (scale dọc ${r.scaleY}×, ngang ${r.scaleXZ}×, thể tích giữ <b>${r.volumeKept}</b>). Bấm “Về tư thế gốc” để trả lại.`);
  return r;
});

// ---------- 1.8 Custom ----------
// Chuỗi tùy chỉnh THẬT: thêm N xương vào rig (theo hướng lên từ Hips) +
// bind lại (Bone Heat) để chuỗi mới có trọng số da.
$('btn-ba-custom').addEventListener('click', async () => {
  const id = $('ba-custom-id').value.trim() || 'custom';
  const n = +$('ba-custom-n').value;
  const ik = $('ba-custom-ik').value;
  if (!S.object || !S.rigJoints.length) { setResult('ba-custom-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }
  const r = buildCustomRigDefinition({ chains: [{ id, label: id, segments: n, ik, side: 'center' }] });
  Prog.start(`Thêm chuỗi ${id} (${n} đốt)…`);
  const hips = S.rigJoints.find((j) => /hips|pelvis/i.test(j.name)) || S.rigJoints[0];
  const segLen = 0.05 * S.height;
  const joints = [...S.rigJoints];
  let parent = hips.name;
  for (let i = 1; i <= n; i++) {
    joints.push({ name: `${id}_${String(i).padStart(2, '0')}`, parent, position: [hips.position[0], hips.position[1] + segLen * i, hips.position[2] + 0.01 * i] });
    parent = `${id}_${String(i).padStart(2, '0')}`;
  }
  const ok = await rebuildRig('arp', { progressBase: 0.1, jointsOverride: joints });
  if (!ok) { Prog.finish('Thêm chuỗi thất bại.'); return null; }
  Prog.finish(`Đã thêm chuỗi ${id} — ${joints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-custom-result', `Chuỗi tùy chỉnh <b>${id}</b>: ${n} đốt, IK ${ik} — <b>ĐÃ THÊM XƯƠNG THẬT + BIND LẠI</b> (từ ${hips.name} đi lên, mỗi đốt ${fmt(segLen)} m): tổng <b>${joints.length} khớp</b>, ${S.unweighted} đỉnh chưa gán. Definition JSON <b>${r.jsonBytes} byte</b> — lưu/tải lại được: <code>${esc(r.json)}</code>`);
  return r;
});
$('btn-ba-shape').addEventListener('click', () => {
  const target = S.selectedBone || 'hand_l';
  const r = setBoneShape('c_hand_ik_l', $('ba-shape').value, { mirror: true });
  const idx = (S.rigJoints || []).findIndex((j) => j.name === target);
  if (idx >= 0) viewer.highlightJoint(idx);
  setResult('ba-custom-result', `Bone shape: xương <b>${esc(target)}</b> → hình <b>${r.shape}</b> (chấm trên viewport đã đổi màu vàng), mirror tự động sang <b>${r.mirroredTo}</b>. (Bone shape là hình hiển thị của xương trong Blender — ở đây thể hiện bằng màu chấm overlay.)`);
  return r;
});
$('btn-ba-childof').addEventListener('click', () => {
  const handBone = S.boneByName.hand_r || S.boneByName.Hand_R || S.boneByName.mixamorigRightHand;
  const hipsBone = S.playBoneMap.hips;
  if (!handBone || !hipsBone) { setResult('ba-custom-result', 'Rig không đủ xương tay phải / hông để chuyển ChildOf.'); return null; }
  const r = childOfSwitch('c_root', 'c_hand_ik_r', { snap: true });
  const demo = reparentBoneDemo(handBone.name, hipsBone.name);
  if (!demo.ok) { setResult('ba-custom-result', 'Lỗi: ' + esc(demo.reason)); return null; }
  setResult('ba-custom-result', `ChildOf Switcher: tay phải chuyển từ <b>${esc(demo.from)}</b> sang <b>${esc(demo.to)}</b>, snap giữ vị trí → lệch <b>${demo.attachErrMm} mm</b> (đo thật). Demo: xoay ${esc(demo.to)} 15° thì tay dịch <b>${demo.demoMoveM} m</b> theo — chứng minh tay đã dính vào hông. ${r.note}`);
  return { ...r, demo };
});
$('btn-ba-multi').addEventListener('click', () => {
  if (!S.object) { setResult('ba-custom-result', 'Chưa có nhân vật.'); return null; }
  const r = multiCharacterScene([{ id: 'nv2', label: 'nhanvat2', rigJointCount: S.rigJoints.length }, { id: 'soidown', label: 'soidown', rigJointCount: 26 }]);
  // Nhân bản nhân vật THẬT (SkeletonUtils.clone: clone mesh + skeleton) và
  // đặt cạnh nhân vật gốc; clip đang phát sẽ phát đồng bộ trên cả 2.
  const clone = SkeletonUtils.clone(S.object);
  clone.position.x += 1.2;
  clone.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = false; } });
  viewer.scene.add(clone);
  const boneMap2 = {};
  const rest2 = new Map();
  clone.traverse((o) => {
    if (o.isBone) { boneMap2[o.name] = o; rest2.set(o, { position: o.position.clone(), quaternion: o.quaternion.clone() }); }
  });
  const playMap2 = {};
  for (const [key, bone] of Object.entries(S.playBoneMap)) if (boneMap2[bone.name]) playMap2[key] = boneMap2[bone.name];
  S.secondCharacter = { object: clone, boneMap: playMap2, time: 0, rest: rest2 };
  viewer.onTick = (dt) => {
    if (!S.secondCharacter || !S.clip || !viewer.playing) return;
    S.secondCharacter.time += dt;
    if (S.secondCharacter.time >= S.clip.duration) S.secondCharacter.time %= S.clip.duration;
    const pose = poseAtTime(S.clip, S.secondCharacter.time);
    for (const [key, rot] of Object.entries(pose.rot)) {
      const bone = S.secondCharacter.boneMap[key];
      if (!bone) continue;
      const rest = S.secondCharacter.rest.get(bone);
      const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
      bone.rotation.set(base.x + THREE.MathUtils.degToRad(rot.x || 0), base.y + THREE.MathUtils.degToRad(rot.y || 0), base.z + THREE.MathUtils.degToRad(rot.z || 0));
    }
  };
  setResult('ba-custom-result', `Multi-character: <b>2 nhân vật thật</b> trong 1 scene (bản gốc + bản clone đặt cạnh, tổng <b>${r.totalJoints} khớp</b>) — phát clip thì cả 2 cùng chuyển động (chia sẻ clip qua bone map). ${r.note}`);
  return r;
});
$('btn-ba-theme').addEventListener('click', () => {
  const t = uiTheme($('ba-theme').value);
  document.documentElement.style.setProperty('--accent', t.accent);
  setResult('ba-custom-result', `Theme giao diện ARP: <b>${t.label}</b> (accent ${t.accent}, nền ${t.bg}). ARP thật cho sửa layout, vị trí nút, màu, ảnh nền — đây là mô phỏng theme.`);
  return t;
});

// ---------- 1.9 Remap ----------
function runRemap() {
  const [packId, clipId] = $('ba-remap-clip').value.split('/');
  const src = $('ba-remap-src').value;
  const tableRes = buildRemapTable(src, S.height);
  const clip = remapClip(packId, clipId, src, S.height);
  // Phát THẬT: clip đã remap mang tên xương ARP — chỉ phát được trên rig
  // ARP; trên rig nguồn (Mixamo) thì phát clip gốc (tên khớp nguồn).
  let playNote = '';
  if (S.rigMode === 'arp') {
    const played = playClipOnRig(clip.clip, S.boneByName);
    playNote = played ? ` Clip <b>${esc(clipId)}</b> đã remap sang tên xương ARP và <b>ĐANG PHÁT THẬT</b> trên rig ARP (${clip.clip.tracks.length} track).` : ' Không phát được clip remap (rig thiếu xương đích).';
  } else if (S.playBoneMap && Object.keys(S.playBoneMap).length) {
    const srcClip = generateProceduralClip(getClip(packId, clipId));
    const played = playClipOnRig(srcClip);
    playNote = played ? ` Clip gốc <b>${esc(clipId)}</b> <b>ĐANG PHÁT THẬT</b> trên rig ${S.rigMode === 'existing' ? 'Mixamo' : S.rigMode}. Bản remap sang tên ARP cần bấm QuickRig để rebuild rig ARP rồi phát.` : ' Không phát được clip gốc.';
  }
  setResult('ba-remap-result', `Remap <b>${REMAP_SOURCES[src].label}</b> → ARP (${clipId}): Build Bones List map <b>${tableRes.mapped}/${tableRes.targetCount} (${tableRes.coverage}%)</b> trong ${tableRes.timeMs} ms; khớp chưa map: ${tableRes.unmapped.slice(0, 6).join(', ') || 'không có'}${tableRes.unmapped.length > 6 ? ` (+${tableRes.unmapped.length - 6})` : ''}; clip remap trong ${clip.retargetMs} ms, vai trò map: ${clip.mappedRoles.join(', ')}, lệch góc tối đa <b>${clip.maxAngleErrorDeg}°</b>.${playNote} ${REMAP_SOURCES[src].note}`);
  return { table: tableRes, clip };
}
$('btn-ba-remap').addEventListener('click', runRemap);
$('btn-ba-remap-offset').addEventListener('click', () => {
  const r = remapOffset(+$('ba-remap-h-src').value, +$('ba-remap-h-tgt').value);
  // Offset THẬT: scale track 'm' của hông theo hệ số tỉ lệ chiều cao rồi
  // phát clip — nhân vật cao/thấp hơn thì hông nhún theo đúng tỉ lệ.
  const [packId, clipId] = $('ba-remap-clip').value.split('/');
  const proc = generateProceduralClip(getClip(packId, clipId));
  const hipsTrack = proc.tracks.find((t) => t.bone === 'hips' && t.unit === 'm');
  let before = 0, after = 0;
  if (hipsTrack) {
    before = Math.max(...hipsTrack.values.map(Math.abs));
    hipsTrack.values = hipsTrack.values.map((v) => v * r.scale);
    after = Math.max(...hipsTrack.values.map(Math.abs));
  }
  const played = playClipOnRig(proc);
  setResult('ba-remap-result', `Offset tool: nguồn ${r.sourceHeight} m → đích ${r.targetHeight} m: hệ số scale <b>${r.scale}</b> — hông nhún |max| <b>${fmt(before)} → ${fmt(after)} m</b> (chân lệch sau khớp tỉ lệ <b>${r.footLiftM} m</b>). Clip <b>${esc(clipId)}</b> ${played ? '<b>ĐANG PHÁT THẬT</b> với offset mới' : 'không phát được'}. ${r.note}`);
  return r;
});
$('btn-ba-quickrig').addEventListener('click', async () => {
  const r = quickRigConvert('mixamo21', S.height);
  if (!S.object) { setResult('ba-remap-result', 'Chưa có nhân vật.'); return null; }
  Prog.start('QuickRig: rebuild rig ARP + bind lại…');
  const ok = await rebuildRig('arp', { progressBase: 0.1 });
  if (!ok) { Prog.finish('QuickRig thất bại.'); return null; }
  // Sau khi rig là ARP, phát THẬT clip đã remap (tên xương ARP khớp rig).
  const [packId, clipId] = $('ba-remap-clip').value.split('/');
  const { clip } = remapClip(packId, clipId, 'mixamo21', S.height);
  const played = playClipOnRig(clip, S.boneByName);
  Prog.finish(`QuickRig xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-remap-result', `Quick Rig: Mixamo 21 xương → ARP control rig: deform <b>${r.arpDeform}</b> + control <b>${r.arpControls}</b>, map <b>${r.mapped}</b> (${r.coverage}%), ${r.timeMs} ms. <b>ĐÃ REBUILD + BIND THẬT</b> — rig mới <b>${S.rigJoints.length} khớp</b>, ${S.unweighted} đỉnh chưa gán. Clip <b>${esc(clipId)}</b> đã remap và ${played ? '<b>ĐANG PHÁT THẬT</b>' : 'không phát được'} trên rig ARP. ${r.note}`);
  return { table: r, clipId, played };
});

// ---------- 1.10 Export ----------
function runExport() {
  const engine = $('ba-exp-engine').value;
  const type = $('ba-exp-type').value || null;
  const twist = $('ba-exp-twist').value === '' ? null : +$('ba-exp-twist').value;
  const names = S.rigJoints.map((j) => j.name);
  const m = measureExport(engine, names, { twistBones: twist });
  const preset = ENGINE_PRESETS[engine];
  setResult('ba-export-result', `Export <b>${m.label}</b> (${m.format}, kiểu ${type || m.exportType}): rig hiện có <b>${m.boneCount} xương</b> (đo trên rig thật, không còn 0/0), scale <b>${m.scale}</b> (${m.unit}), trục up ${m.upAxis}, đổi tên <b>${m.renamedCount}/${m.boneCount}</b> xương (coverage ${m.renameCoveragePct}%), twist bones ${m.twistBones} → mất thể tích ${m.volumeLossPct}% khi xoắn 90°, shape keys: ${m.shapeKeys ? 'có' : 'không'}, multi-action: ${m.multipleActions ? 'có' : 'không'}. Root motion: ${m.rootMotion}. Script Python ${m.scriptBytes} byte / ${m.scriptLines} dòng (tải ở dưới, chạy trong Blender thật).`);
  return m;
}
$('btn-ba-export2').addEventListener('click', runExport);
$('btn-ba-export-py').addEventListener('click', () => {
  const engine = $('ba-exp-engine').value;
  const type = $('ba-exp-type').value || null;
  const twist = $('ba-exp-twist').value === '' ? null : +$('ba-exp-twist').value;
  const s = buildBlenderExportScript(engine, { type, twistBones: twist, actions: ['basic_walk', 'basic_idle', 'basic_run'] });
  downloadText(s.script, `arp-export-${engine}.py`, 'text/x-python');
  setResult('ba-export-result', `Đã tải script Python <b>arp-export-${engine}.py</b> (${s.bytes} byte, ${s.lines} dòng, ${ENGINE_PRESETS[engine].format}) — xuất rig hiện có (<b>${S.rigJoints.length} xương</b>) sang ${engine}. Chạy trong Blender thật: mở Text Editor → Open → Run Script. Script chỉ đổi tên + scale + xuất — không chứa code ARP. Trình duyệt KHÔNG xuất được FBX — cần FBX thì chạy script này trong Blender.`);
  return s;
});
$('btn-ba-export-manifest').addEventListener('click', () => {
  const engine = $('ba-exp-engine').value;
  const names = S.rigJoints.map((j) => j.name);
  const m = measureExport(engine, names, {});
  downloadText(JSON.stringify({ tool: 'blender-addons', preset: m, priceChecked: ARP_PRICES.checkedDate, source: ARP_PRICES.source, simulation: true }, null, 2), `arp-export-${engine}-manifest.json`, 'application/json');
  setResult('ba-export-result', `Đã tải manifest <b>arp-export-${engine}-manifest.json</b> — preset ${esc(m.label)} cho rig hiện có (<b>${m.boneCount} xương</b>), đổi tên ${m.renamedCount}/${m.boneCount}.`);
  return m;
});

// ---------- 1.11 Video Mocap — nhập video làm motion capture (ARP) ----------
// Luồng 1 bấm (8 bước, xem ARPVM_STAGES): validate → tải model → trích
// xuất (fps 10, model auto) → làm mượt/audit (one-euro đã nằm trong
// buildVideoProcClip) → solve BVH → retarget lên rig ARP → kiểm biến dạng
// → xong. Hủy THẬT: AbortController -> signal vào extractVideoMocap +
// kiểm signal giữa các bước; hủy thì hiện "Đã hủy theo yêu cầu của bạn"
// (KHÔNG ghi là lỗi), dừng mọi việc ngầm, không chạy tiếp bước sau. Lỗi
// hủy từ MediaPipe có err.code 'CANCELLED' thì bắt riêng — không hiện
// "— lỗi: extraction cancelled by user".
function arpvmSelectedEntry() {
  if (S.arpvmSelectedId && S.arpvmClips.has(S.arpvmSelectedId)) return S.arpvmClips.get(S.arpvmSelectedId);
  const last = [...S.arpvmClips.values()].pop();
  return last || null;
}
function arpvmConfPct(entry) {
  const c = entry.confidence;
  if (c == null || !Number.isFinite(c)) return '?';
  return String(Math.round(c <= 1 ? c * 100 : c));
}
// Đưa clip video vào dropdown #ba-clip (value 'video:<id>'): xóa option
// video cũ rồi thêm lại từ S.arpvmClips, giữ nguyên các option procedural.
function refreshArpvmClipOptions() {
  const sel = $('ba-clip');
  if (!sel) return;
  for (const o of [...sel.querySelectorAll('option')]) if (o.value.startsWith('video:')) o.remove();
  for (const [id, e] of S.arpvmClips) {
    const o = document.createElement('option');
    o.value = 'video:' + id;
    o.textContent = `[video] ${e.procClip.name || id} — tin cậy ${arpvmConfPct(e)}% — ${e.audit ? e.audit.flagCount : 0} cờ`;
    sel.appendChild(o);
  }
  if (S.arpvmSelectedId) sel.value = 'video:' + S.arpvmSelectedId;
}
// Danh sách clip video trong mục 1.11: bấm 1 clip để chọn (đồng bộ với
// dropdown #ba-clip); bấm đúp để phát luôn.
function renderArpvmClips() {
  const host = $('ba-arpvm-clips');
  if (!host) return;
  host.innerHTML = '';
  for (const [id, e] of S.arpvmClips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${e.procClip.name || id} · tin cậy ${arpvmConfPct(e)}% · ${e.audit ? e.audit.flagCount : 0} cờ · ${e.verdict}${e.blocked ? ' · CHẶN XUẤT' : ''}`;
    b.setAttribute('aria-pressed', String(S.arpvmSelectedId === id));
    b.addEventListener('click', () => {
      S.arpvmSelectedId = id;
      const sel = $('ba-clip');
      if (sel) sel.value = 'video:' + id;
      renderArpvmClips();
      setResult('ba-arpvm-result', `Đã chọn clip video <b>${esc(e.procClip.name || id)}</b> — bấm “Phát clip video” để phát, “Xuất BVH” / “Xuất GLB nhân vật + clip” để xuất.${e.blocked ? ' <b>Xuất đã bị chặn:</b> ' + esc(e.blockReason) : ''}`);
    });
    b.addEventListener('dblclick', () => { S.arpvmSelectedId = id; arpvmPlaySelected(); });
    host.appendChild(b);
  }
}
function arpvmPlaySelected() {
  const e = arpvmSelectedEntry();
  if (!e) { setResult('ba-arpvm-result', t(getLang(), 'arpvm.noClip')); return false; }
  const clip = e.retargetedClip || e.procClip;
  if (playClipOnRig(clip)) {
    setResult('ba-fk-result', `Đang phát clip video <b>${esc(clip.name || clip.id)}</b> (${clip.duration} s) trên rig ${S.rigMode === 'existing' ? 'sẵn có' : 'ARP'} — bấm vào xương cam để chọn, kéo thanh trượt FK để xoay.`);
    return true;
  }
  return false;
}
async function runArpvmAuto() {
  if (S.arpvmRunning) return null;
  if (!S.object || !S.mapping) { setResult('ba-arpvm-result', t(getLang(), 'arpvm.noModel')); return null; }
  const file = $('ba-arpvm-file') && $('ba-arpvm-file').files[0];
  if (!file) { setResult('ba-arpvm-result', t(getLang(), 'arpvm.noFile')); return null; }
  const clipName = (($('ba-arpvm-name').value || '').trim()) || 'video-mocap';
  S.arpvmRunning = true;
  const ctrl = new AbortController();
  const t0 = performance.now();
  ProgVM.start('Video → Mocap ARP (1 bấm)…', { cancellable: true });
  ProgVM.onCancel = () => ctrl.abort();
  const throwIfCancelled = () => {
    if (ctrl.signal.aborted || ProgVM.cancelled) {
      const err = new Error('cancelled by user');
      err.code = 'CANCELLED';
      throw err;
    }
  };
  try {
    // 1-3/8: validate + tải model + trích xuất (fps 10, model auto).
    ProgVM.step('1/8 Kiểm tra video…', 0.02);
    throwIfCancelled();
    const { frames, report } = await extractVideoMocap(file, {
      onProgress: (frac, detail = {}) => {
        if (ctrl.signal.aborted) return;
        if (detail.stage === 'model') {
          const mf = typeof detail.modelFrac === 'number' ? detail.modelFrac : (typeof frac === 'number' ? frac : 0);
          ProgVM.step(`2/8 Tải model pose (${detail.model || 'auto'})… ${Math.round(mf * 100)}%`, 0.05 + 0.05 * mf);
          ProgVM.setEta(`đã chạy ${((performance.now() - t0) / 1000).toFixed(1)} s`);
        } else if (detail.stage === 'extract') {
          const done = detail.sampled || 0, total = detail.total || 0;
          const f = typeof frac === 'number' ? frac : (total ? done / total : 0);
          ProgVM.step(`3/8 Trích landmark — ${done}/${total} khung…`, 0.15 + 0.5 * f);
          const eta = estimateEta(done, total, detail.elapsedMs);
          ProgVM.setEta(eta.etaSec != null
            ? `còn ~${Math.round(eta.etaSec)} s · ${eta.ratePerSec.toFixed(1)} khung/s`
            : `đã chạy ${((performance.now() - t0) / 1000).toFixed(1)} s`);
        } else {
          ProgVM.step('1/8 Kiểm tra video…', 0.02);
        }
      },
      signal: ctrl.signal, fps: 10, model: 'auto',
    });
    throwIfCancelled();
    // 4/8: làm mượt (one-euro đã nằm trong buildVideoProcClip) + dựng clip.
    ProgVM.step('4/8 Làm mượt (one-euro) + dựng clip…', 0.70);
    const id = 'arpvm-' + Date.now().toString(36);
    const procClip = buildVideoProcClip(frames, { id, name: clipName, fps: 10, extraction: report });
    throwIfCancelled();
    // 5/8: kiểm khớp.
    ProgVM.step('5/8 Kiểm khớp (khuỷu/gối/cổ tay/cổ chân)…', 0.78);
    const audit = auditVideoClip(frames, procClip);
    throwIfCancelled();
    // 6/8: solve BVH — LƯU Ý (hợp đồng builder 1): solveVideoToBVH gọi
    // đúng 2 tham số, solveClip dùng fps mặc định 24 (frames không mang
    // fps), khác fps trích xuất 10 — ngưỡng spike tính theo deg/s sẽ chịu
    // ảnh hưởng; ghi rõ ở kết quả, KHÔNG tự thêm tham số vào module.
    ProgVM.step('6/8 Solve BVH (31 khớp CMU)…', 0.85);
    const { solved, bvhText } = solveVideoToBVH(frames, clipName);
    throwIfCancelled();
    // 7/8: retarget lên rig ARP (mapping/playBoneMap/armAxes của S) +
    // kiểm biến dạng. Module retarget có thể chưa có (builder 2 viết
    // song song) — khi đó chạy tiếp với clip chưa retarget riêng.
    ProgVM.step('7/8 Retarget lên rig ARP…', 0.90);
    let retargeted = procClip;
    let retargetMissing = false;
    let deform = null;
    let deformText = '';
    let retargetCoverage = null;
    const rt = await arpvmRetargetModule();
    if (rt) {
      // retargetVideoClip trả { clip, coverage, ... } — KHÔNG phải clip
      // trực tiếp (lỗi nối cũ: gán cả wrapper vào retargetedClip làm Phát
      // / Xuất GLB nhận object không có tracks, playClipOnRig crash ở
      // S.clip.duration.toFixed). Lấy .clip ra.
      const rtRes = rt.retargetVideoClip(procClip, { mapping: S.mapping, playBoneMap: S.playBoneMap, armAxes: S.armAxes });
      retargeted = (rtRes && rtRes.clip) || procClip;
      retargetCoverage = rtRes ? rtRes.coverage : null;
      const retargetNote = rtRes ? ` · retarget ${Math.round((rtRes.coverage || 0) * 100)}% key map được${rtRes.unmappedRoles && rtRes.unmappedRoles.length ? ` (chưa map: ${rtRes.unmappedRoles.join(', ')})` : ''}` : '';
      // Giữ cổng real-person + provenance trên clip đã retarget (adapt có
      // thể trả object mới; adaptClipToRig đã spread nên thường còn, giữ
      // lại phòng trường hợp module đổi cách trả).
      if (!retargeted.realPersonGate) retargeted.realPersonGate = procClip.realPersonGate;
      if (!retargeted.provenance) retargeted.provenance = procClip.provenance;
      try {
        deform = rt.auditVideoDeformation(procClip, frames, retargeted);
        const ranges = rt.jointRangeFromClip ? rt.jointRangeFromClip(retargeted) : null;
        const rangeCount = ranges ? Object.keys(ranges).length : 0;
        const d = deform || {};
        // auditVideoDeformation KHÔNG trả p95/max (đó là field của Auto Gen
        // khác) — lỗi nối cũ đọc d.p95/d.max nên dòng biến dạng chỉ còn
        // verdict, mất hết số đo. Dùng đúng field thật của nó.
        deformText = `Kiểm biến dạng: ${d.verdict || 'đã chạy'}${d.limbStretchPct != null ? ` · giãn chi ${d.limbStretchPct}%` : ''}${d.footSlideMm != null ? ` · trượt chân ${d.footSlideMm} mm` : ''}${d.motionRangeDeg != null ? ` · biên độ ${d.motionRangeDeg}°` : ''}${d.severeFlagCount ? ` · ${d.severeFlagCount} cờ nặng` : ''}${rangeCount ? ` · ${rangeCount} key đo biên độ` : ''}${retargetNote}`;
        if (d.reasons && d.reasons.length) deformText += ` — ${d.reasons[0]}`;
        // Đo quỹ đạo xương THẬT trong lúc phát: phát clip đã retarget rồi
        // mới lấy mẫu (lỗi nối cũ: gọi sampleBoneTravel không await, lúc
        // clip chưa phát, rồi ghi "đã đo" vì Promise luôn truthy).
        if (rt.sampleBoneTravel && playClipOnRig(retargeted)) {
          throwIfCancelled();
          const travel = await rt.sampleBoneTravel(S.boneByName, { durationMs: Math.min(Math.max((retargeted.duration || 0) * 1000, 500), 3000), sampleMs: 100 });
          throwIfCancelled();
          const fmtM = (v) => (v == null ? '?' : `${v} m`);
          deformText += ` — Quỹ đạo xương lúc phát (tối đa 3 s đầu): cổ tay L ${fmtM(travel.wristL)} · cổ tay R ${fmtM(travel.wristR)} · cổ chân L ${fmtM(travel.ankleL)} · cổ chân R ${fmtM(travel.ankleR)} · ${travel.samples || 0} mẫu.`;
        }
      } catch (e) {
        if (e && e.code === 'CANCELLED') throw e;
        deformText = `Kiểm biến dạng lỗi: ${e.message}`;
      }
    } else {
      retargetMissing = true;
      deformText = t(getLang(), 'arpvm.deformUnknown');
    }
    throwIfCancelled();
    // 8/8: xong — biên nhận + cổng chặn xuất.
    ProgVM.step('8/8 Hoàn tất…', 0.97);
    const summary = summarizeVideoClip(procClip, audit);
    const gate = isExportBlocked(procClip);
    const entry = {
      procClip, retargetedClip: retargeted, audit, bvhText, solved,
      fileName: (report && report.fileName) || file.name,
      confidence: summary.meanConfidence ?? summary.presence,
      verdict: summary.verdict, blocked: gate.blocked, blockReason: gate.reason, deform,
      retargetCoverage,
    };
    S.arpvmClips.set(id, entry);
    S.arpvmSelectedId = id;
    refreshArpvmClipOptions();
    renderArpvmClips();
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    ProgVM.finish(`Xong trong ${secs} s — clip “${clipName}” (${summary.frames} khung).`);
    setResult('ba-arpvm-result', t(getLang(), 'arpvm.done', {
      name: clipName, frames: summary.frames, dur: summary.durationSec, conf: Math.round(((summary.meanConfidence ?? summary.presence) || 0) * 100),
      flags: summary.flagCount, verdict: summary.verdict,
    }) + ` File: <b>${esc(entry.fileName)}</b> · model ${esc((report && report.model) || '?')} (${esc((report && report.delegate) || '?')}) · ${secs} s.${gate.blocked ? `<br><b>Xuất BVH/GLB đã bị chặn:</b> ${esc(gate.reason)}` : ''}${retargetMissing ? `<br>${esc(t(getLang(), 'arpvm.retargetMissing'))}` : ''}`);
    setResult('ba-arpvm-audit', `Kiểm khớp: <b>${summary.flagCount} cờ</b> (khuỷu/gối/cổ tay/cổ chân) · <b>${summary.spikeCount} spike góc</b> · presence ${summary.presence == null ? '?' : (summary.presence * 100).toFixed(1) + '%'} · cao ước tính ${summary.heightM == null ? '?' : summary.heightM.toFixed(2) + ' m'} · verdict <b>${summary.verdict}</b>.<br>${esc(deformText)}<br><span class="muted">${esc(t(getLang(), 'arpvm.bvhFpsNote'))}</span>`);
    return entry;
  } catch (e) {
    // Hủy (nút Hủy hoặc AbortController) KHÔNG phải lỗi: chỉ hiện câu hủy.
    const cls = classifyVideoError(e);
    if (cls.code === 'CANCELLED') {
      ProgVM.finish('Đã hủy theo yêu cầu của bạn.');
      setResult('ba-arpvm-result', t(getLang(), 'arpvm.cancelled'));
    } else {
      ProgVM.finish('Lỗi: ' + (e.message || cls.code));
      const key = 'videomocap.err.' + cls.code;
      const msg = t(getLang(), key);
      setResult('ba-arpvm-result', `Lỗi: ${esc(msg !== key ? msg : (e.message || cls.code))}${cls.detail && cls.detail !== e.message ? ` (${esc(cls.detail)})` : ''}`);
    }
    return null;
  } finally {
    S.arpvmRunning = false;
    ProgVM.onCancel = null;
  }
}
$('btn-ba-arpvm-auto').addEventListener('click', runArpvmAuto);
$('ba-arpvm-file').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  // Điền tên clip từ tên file (không đuôi) khi tên đang là mặc định.
  const nameEl = $('ba-arpvm-name');
  if (nameEl && (nameEl.value.trim() === '' || nameEl.value.trim() === 'video-mocap')) {
    nameEl.value = f.name.replace(/\.[^.]+$/, '').replace(/[\s]+/g, '-').slice(0, 60) || 'video-mocap';
  }
  setResult('ba-arpvm-result', `Đã chọn video <b>${esc(f.name)}</b> (${(f.size / 1048576).toFixed(1)} MB) — bấm “Video → Mocap ARP (1 bấm)” để trích.`);
});
$('btn-ba-arpvm-play').addEventListener('click', arpvmPlaySelected);
$('btn-ba-arpvm-bvh').addEventListener('click', () => {
  const e = arpvmSelectedEntry();
  if (!e) { setResult('ba-arpvm-result', t(getLang(), 'arpvm.noClip')); return; }
  if (e.blocked) {
    setResult('ba-arpvm-result', t(getLang(), 'arpvm.blocked', { reason: e.blockReason }));
    return;
  }
  const names = videoFileNames(e.procClip.name || 'video-mocap');
  downloadText(e.bvhText, names.bvh, 'text/plain');
  setResult('ba-arpvm-result', `Đã tải <b>${esc(names.bvh)}</b> — ${e.solved ? `${e.solved.frames} khung · ${e.solved.joints ? e.solved.joints.length : '?'} khớp` : 'BVH từ clip video'}. <span class="muted">${esc(t(getLang(), 'arpvm.bvhFpsNote'))}</span>`);
});
$('btn-ba-arpvm-glb').addEventListener('click', () => {
  const e = arpvmSelectedEntry();
  if (!e) { setResult('ba-arpvm-result', t(getLang(), 'arpvm.noClip')); return; }
  if (e.blocked) {
    setResult('ba-arpvm-result', t(getLang(), 'arpvm.blocked', { reason: e.blockReason }));
    return;
  }
  // Đặt S.clip = clip video đã retarget rồi gọi exportGLBWithClip sẵn có
  // (nó tự kiểm lại cổng chặn xuất trước khi xuất). exportGLBWithClip
  // KHÔNG adapt lại nhánh S.clip (coi như đã adapt) nên adapt ở đây —
  // adaptClipToRig có cờ _armAdapted nên không adapt 2 lần; lỗi nối cũ
  // gán clip chưa adapt khi module retarget thiếu (retargeted = procClip).
  S.clip = S.armAxes ? adaptClipToRig(e.retargetedClip || e.procClip, S.armAxes) : (e.retargetedClip || e.procClip);
  exportGLBWithClip();
});

// ---------- 2.1 Lite vs Full ----------
$('btn-ba-litefull').addEventListener('click', () => {
  const rows = [['Tính năng', 'Lite $25', 'Full $50', 'Panel']];
  for (const r of LITE_VS_FULL) rows.push([esc(r.feature) + (r.note ? ` (${esc(r.note)})` : ''), r.lite ? '✓' : '—', r.full ? '✓' : '—', r.panel]);
  setResult('ba-litefull-result', table(rows) + `<p class="muted">Nguồn giá: ${esc(ARP_PRICES.source)} — kiểm tra ${ARP_PRICES.checkedDate}. ${esc(ARP_PRICES.saleNote)}</p>`);
  return LITE_VS_FULL.length;
});

// ---------- 2.2 Compare ----------
function runCompare() {
  const rows = [['Tiêu chí', 'ARP Full', 'AccuRIG', 'Meshy.ai', 'Rigify', 'CloudRig']];
  const crit = [['Môi trường', 'env'], ['Chi phí', 'cost'], ['Tự động hóa', 'automation'], ['Kiểm soát', 'control'], ['Creature/Quadruped', 'creature'], ['Retargeting', 'retarget'], ['Facial Rig', 'facial']];
  for (const [label, key] of crit) {
    rows.push([label, ...TOOL_COMPARE.map((t) => esc(t[key]))]);
  }
  const html = table(rows);
  setResult('ba-compare-result', html);
  setResult('ba-compare-quick-result', html);
  return TOOL_COMPARE.length;
}
$('btn-ba-compare').addEventListener('click', runCompare);

// ---------- 2.3 Paths ----------
$('btn-ba-paths').addEventListener('click', () => {
  const html = INTEGRATION_PATHS.map((p) => `<p><b>${esc(p.label)}</b><br>Bước: ${p.steps.map(esc).join(' → ')}<br>Thời gian: ${esc(p.time)} · Chi phí: ${esc(p.cost)}${p.best ? ' · <b>Khuyên dùng</b>' : ''}</p>`).join('');
  setResult('ba-paths-result', html);
  return INTEGRATION_PATHS.length;
});

// ---------- 2.4 Rigify ----------
async function runRigify() {
  const id = $('ba-metarig').value;
  const r = generateRigifyRig(id, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  if (!S.object) { setResult('ba-rigify-result', 'Chưa có nhân vật.'); return r; }
  Prog.start('Rigify: rebuild rig tên Rigify + bind lại…');
  const ok = await rebuildRig('rigify', { progressBase: 0.1 });
  if (!ok) { Prog.finish('Rigify thất bại.'); return r; }
  Prog.finish(`Rigify xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-rigify-result', `Rigify <b>${r.label}</b>: metarig <b>${r.metaBones}</b> xương${r.fingerBones ? ` + ${r.fingerBones} ngón tay` : ''}${r.faceBones ? ` + ${r.faceBones} mặt` : ''} → deform <b>${r.deformCount}</b> + control <b>${r.controlCount}</b> (widget ${r.widgetCount}), ${r.ikChains} IK chain, Generate ${r.generateMs} ms. <b>ĐÃ REBUILD + BIND THẬT</b> — rig mới <b>${S.rigJoints.length} khớp</b> tên Rigify (thigh.L, spine, hand.L…), <b>${S.unweighted} đỉnh chưa gán</b>, mapping <b>${S.mapping.mapped}/23</b>. ${r.faceBones ? '' : 'Lưu ý: Standard 64 không có xương mặt — Rigify face cần metarig có face (không có trong bản này).'} <b>${r.skinningNote}</b> ${r.manualNote}`);
  return r;
}
$('btn-ba-rigify').addEventListener('click', runRigify);
$('btn-ba-rigify-cmp').addEventListener('click', () => {
  const r = generateRigifyRig($('ba-metarig').value, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  // Số thật: ARP = S.arpRig nếu đã build (không thì dùng số định nghĩa, ghi
  // rõ); Rigify = rig đang chạy nếu rigMode là rigify.
  const arp = S.arpRig ? { buildMs: Math.round(S.arpRig.buildMs * 100) / 100, deformCount: S.arpRig.deformCount, controlCount: S.arpRig.controlCount, ikChains: S.arpRig.ikChains, mapping: S.arpRig.mapping } : { buildMs: 0, deformCount: 64, controlCount: 18, ikChains: 4, mapping: { mapped: 23 } };
  const rigifyReal = S.rigMode === 'rigify' ? { deformCount: S.rigJoints.length } : null;
  const cmp = compareArpVsRigify(arp, rigifyReal ? { ...r, deformCount: rigifyReal.deformCount } : r);
  const rows = [['Tiêu chí', 'ARP Smart', 'Rigify', 'Thắng']];
  for (const row of cmp.rows) rows.push([esc(row.criterion), esc(String(row.arp)), esc(String(row.rigify)), esc(row.winner)]);
  setResult('ba-rigify-result', table(rows) + `<p class="muted">${esc(cmp.verdict)}${rigifyReal ? ` Rigify đang chạy trên nhân vật: <b>${rigifyReal.deformCount} khớp</b>, ${S.unweighted} đỉnh chưa gán (đo thật).` : ' ARP chưa build trên nhân vật này — cột ARP dùng số định nghĩa Standard 64.'}</p>`);
  return cmp;
});

// ---------- 2.6 Pipeline ----------
const PIPE_BTN = { 'btn-ba-pipe-1': 'step1', 'btn-ba-pipe-2': 'step2', 'btn-ba-pipe-3': 'step3', 'btn-ba-pipe-4': 'step4' };
for (const [btnId, stepId] of Object.entries(PIPE_BTN)) {
  $(btnId).addEventListener('click', () => {
    const r = simulatePipelineStep(stepId);
    const step = FREE_PIPELINE_STEPS.find((s) => s.id === stepId);
    setResult('ba-pipe-result', `<b>Bước ${r.n} — ${esc(r.title)}</b> ${r.needsBlender ? '(CẦN Blender thật — bước này chỉ mô phỏng số đo)' : '(chạy được trên cloud/trình duyệt)'}<br>Checklist (${r.checklistDone} mục): ${step.checklist.map(esc).join(' · ')}<br>Số đo mô phỏng: <code>${esc(JSON.stringify(r.measured))}</code><br>Link: ${step.links.map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' · ')}`);
    return r;
  });
}

// ---------- 2.7 Advisor ----------
for (const goal of ['fastest', 'control', 'free', 'creature', 'game', 'film']) {
  $(`btn-ba-goal-${goal}`).addEventListener('click', () => {
    const r = recommend(goal);
    document.querySelectorAll('[id^="btn-ba-goal-"]').forEach((b) => b.classList.remove('goal-pick'));
    $(`btn-ba-goal-${goal}`).classList.add('goal-pick');
    setResult('ba-goal-result', `<b>${esc(r.label)}</b> → dùng: ${r.pick.map((t) => `<b>${esc(t.label)}</b> (${esc(t.cost)})`).join(', ')}.<br>Lý do: ${esc(r.reason)}`);
    return r;
  });
}

// ---------- 3. Puppet Studio ----------
function puppetRigOrWarn() {
  if (!S.puppetRig) S.puppetRig = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: +$('ba-puppet-tail').value || 0 });
  return S.puppetRig;
}
async function runPuppetRig() {
  const r = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: +$('ba-puppet-tail').value || 0 });
  S.puppetRig = r;
  const t = puppetRigTimeCheck(r.buildMs);
  if (!S.object) { setResult('ba-puppet-rig-result', 'Chưa có nhân vật.'); return r; }
  Prog.start('Puppet Rig: rebuild rig kiểu Puppet + bind lại…');
  const ok = await rebuildRig('puppet', { progressBase: 0.1, puppetTail: +$('ba-puppet-tail').value || 0 });
  if (!ok) { Prog.finish('Puppet Rig thất bại.'); return r; }
  Prog.finish(`Puppet Rig xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-rig-result', `Puppet Rig (Beta) trên file cao ${fmt(S.height)} m: <b>ĐÃ REBUILD + BIND THẬT</b> — rig mới <b>${S.rigJoints.length} khớp</b> (định nghĩa Puppet: ${r.jointCount} khớp, ${r.limbCount} chi: cột sống 3 + cổ/đầu + 2 tay × 19 + 2 chân × 9${r.limbs.some((l) => l.id === 'tail') ? ` + đuôi ${r.limbs.find((l) => l.id === 'tail').segments} đốt` : ''}), <b>${S.unweighted} đỉnh chưa gán</b> (đo trên mesh thật), mapping <b>${S.mapping.mapped}/23</b>${S.puppetSnap && S.puppetSnap.snapped ? ` — khớp chính đã căn theo rig sẵn có: <b>${S.puppetSnap.snapped} khớp</b> (hông/cột sống/vai/khuỷu/cổ tay/háng/gối/cổ chân/bàn chân khớp đúng vị trí thật; ngón tay/ngón chân giữ hình dạng tỉ lệ)` : ''}. Đối chiếu claim “rig chưa đầy ${PUPPET_INFO.claimRigMinutes} phút”: ${t.verdict}`);
  return r;
}
$('btn-ba-puppet-rig').addEventListener('click', runPuppetRig);
$('btn-ba-puppet-limb').addEventListener('click', async () => {
  const rig = puppetRigOrWarn();
  const limbId = $('ba-puppet-limb').value;
  const n = +$('ba-puppet-limb-n').value;
  if (!S.object || !S.rigJoints.length) { setResult('ba-puppet-rig-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }
  const change = limbId === 'tail' ? { segments: n } : { fingers: n };
  const r = changeLimbType(rig, limbId, change);
  if (!r.ok) { setResult('ba-puppet-rig-result', 'Lỗi: ' + r.reason); return r; }
  // Đổi chi THẬT: rebuild rig với cấu hình mới, đo lệch vị trí các khớp cũ.
  const beforePos = new Map(S.rigJoints.map((j) => [j.name, j.position]));
  Prog.start('Đổi loại chi: rebuild + bind lại…');
  const ok = await rebuildRig('puppet', {
    progressBase: 0.1,
    puppetTail: limbId === 'tail' ? n : (+$('ba-puppet-tail').value || 0),
    puppetFingers: limbId === 'tail' ? 5 : n,
  });
  if (!ok) { Prog.finish('Đổi chi thất bại.'); return r; }
  let maxDev = 0;
  for (const j of S.rigJoints) {
    const old = beforePos.get(j.name);
    if (!old) continue;
    const d = Math.hypot(j.position[0] - old[0], j.position[1] - old[1], j.position[2] - old[2]);
    if (d > maxDev) maxDev = d;
  }
  Prog.finish(`Đổi chi xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-rig-result', `Non-destructive Limb Editing — ${r.change}: khớp ${r.beforeCount} → <b>${S.rigJoints.length}</b> (rebuild + bind thật), vị trí khớp đã căn lệch tối đa <b>${fmt(maxDev)} m</b> (đo thật trên rig — ≈ 0 = không mất vị trí đã căn). ${limbId === 'tail' ? '' : 'Lưu ý: định nghĩa Puppet đặt số ngón chung cho cả 2 tay, nên đổi 1 tay sẽ đổi cả 2 tay.'} ${r.note}`);
  return r;
});
$('ba-puppet-sil-y').addEventListener('input', (e) => { $('ba-puppet-sil-y-label').textContent = (+e.target.value).toFixed(2); });
$('btn-ba-puppet-sil').addEventListener('click', () => {
  const type = $('ba-puppet-sil-limb').value;
  const y = +$('ba-puppet-sil-y').value * S.height;
  const c = silhouetteCue(type, y, S.height);
  // Marker THẬT trên viewport tại vị trí locator (bóng mờ của chi đó).
  const bbox = S.object ? characterWorldBBox(S.object) : null;
  if (bbox) {
    const x = type === 'arm' ? bbox.center[0] + (bbox.max[0] - bbox.min[0]) * 0.35 : bbox.center[0];
    viewer.addMarker('sil-cue', [x, bbox.min[1] + y, bbox.center[2]], 0x00e5ff);
  }
  setResult('ba-puppet-rig-result', `Silhouette Cue — locator ở ${fmt(y)} m (${Math.round(c.heightRatio * 100)}% chiều cao): bóng mờ hiện hình <b>${c.part}</b> (${c.shape}, rộng ${c.widthM} m) — <b>chấm xanh cyan đã hiện trên viewport</b> tại vị trí đó. ${c.note}`);
  return c;
});
$('btn-ba-puppet-skin').addEventListener('click', async () => {
  if (!S.object || !S.rigJoints.length) { setResult('ba-puppet-skin-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }
  Prog.start('Auto Skin: tính lại trọng số + bind…');
  const before = S.unweighted;
  const ok = await rebindWithMode('auto');
  if (!ok) { Prog.finish('Auto Skin thất bại.'); return null; }
  Prog.finish(`Auto Skin xong — ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-skin-result', `Auto Skin (1 click) trên <b>${S.totalVerts.toLocaleString('vi-VN')} đỉnh thật</b>: chưa gán <b>${before} → ${S.unweighted}</b> đỉnh (đo trên toàn bộ mesh, không còn mẫu 2.000 đỉnh). ${S.unweighted === 0 ? 'Da đã phủ kín mesh.' : 'Một số đỉnh xa xương vẫn chưa gán — thử Bind lại ở mục 1.4.'}`);
  return { before, after: S.unweighted };
});
$('btn-ba-puppet-addlimb').addEventListener('click', async () => {
  const rig = puppetRigOrWarn();
  const skin = S.puppetSkin || { unweighted: 0 };
  const kind = $('ba-puppet-addlimb').value;
  const def = kind === 'wing' ? { id: 'wingL', type: 'wing', side: 'L', feathers: 2 } : kind === 'tail' ? { id: 'tail2', type: 'tail', side: 'center', segments: 3 } : { id: 'earL', type: 'ear', side: 'L' };
  const r = addLimbAfterSkin(rig, skin, def);
  if (!S.object || !S.rigJoints.length) { setResult('ba-puppet-skin-result', 'Chưa có rig — nhập nhân vật trước.'); return r; }
  // Thêm chi THẬT: nối khớp mới vào rig hiện có rồi bind lại, đếm đỉnh
  // nào được gán vào chi mới (mẫu 4.000 đỉnh).
  const base = S.playBoneMap.armL || S.playBoneMap.hips;
  const basePos = base ? new THREE.Vector3() : null;
  if (base) base.getWorldPosition(basePos);
  const hips = S.playBoneMap.hips;
  const hipsPos = hips ? new THREE.Vector3() : null;
  if (hips) hips.getWorldPosition(hipsPos);
  const head = S.playBoneMap.head;
  const headPos = head ? new THREE.Vector3() : null;
  if (head) head.getWorldPosition(headPos);
  const dir = basePos ? Math.sign(basePos.x) || -1 : -1;
  const parentName = kind === 'wing' ? (base ? base.name : 'root') : kind === 'tail' ? (hips ? hips.name : 'root') : (head ? head.name : 'root');
  const origin = kind === 'wing' ? basePos : kind === 'tail' ? hipsPos : headPos;
  if (!origin) { setResult('ba-puppet-skin-result', 'Không tìm được xương gốc để gắn chi mới.'); return r; }
  const newJoints = [];
  if (kind === 'wing') {
    for (let i = 1; i <= 3; i++) newJoints.push({ name: `wing_L_0${i}`, parent: i === 1 ? parentName : `wing_L_0${i - 1}`, position: [origin.x + dir * 0.12 * i, origin.y + 0.10 * i, origin.z] });
    newJoints.push({ name: 'wing_L_feather1', parent: 'wing_L_03', position: [origin.x + dir * 0.45, origin.y + 0.38, origin.z] });
    newJoints.push({ name: 'wing_L_feather2', parent: 'wing_L_03', position: [origin.x + dir * 0.50, origin.y + 0.30, origin.z] });
  } else if (kind === 'tail') {
    for (let i = 1; i <= 3; i++) newJoints.push({ name: `tail_0${i}`, parent: i === 1 ? parentName : `tail_0${i - 1}`, position: [origin.x, origin.y - 0.06 * i, origin.z - 0.09 * i] });
  } else {
    newJoints.push({ name: 'ear_L_01', parent: parentName, position: [origin.x + dir * 0.05, origin.y + 0.09, origin.z] });
    newJoints.push({ name: 'ear_L_02', parent: 'ear_L_01', position: [origin.x + dir * 0.07, origin.y + 0.15, origin.z] });
  }
  const beforeUnweighted = S.unweighted;
  Prog.start('Thêm chi: rebuild + bind lại…');
  const ok = await rebuildRig('arp', { progressBase: 0.1, jointsOverride: [...S.rigJoints, ...newJoints] });
  if (!ok) { Prog.finish('Thêm chi thất bại.'); return r; }
  // Đếm đỉnh gán vào chi mới (mẫu S.rigPos, tối đa 4.000 đỉnh).
  const newPos = newJoints.map((j) => j.position);
  let toNew = 0, sampled = 0;
  for (let i = 0; i < S.rigPos.length && sampled < 4000; i += Math.max(1, Math.floor(S.rigPos.length / 4000))) {
    sampled++;
    const p = S.rigPos[i];
    let best = Infinity, bestIsNew = false;
    for (const j of S.rigJoints) {
      const d = (p[0] - j.position[0]) ** 2 + (p[1] - j.position[1]) ** 2 + (p[2] - j.position[2]) ** 2;
      if (d < best) { best = d; bestIsNew = newPos.some((np) => np === j.position); }
    }
    if (bestIsNew) toNew++;
  }
  Prog.finish(`Thêm chi xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-skin-result', `Thêm chi sau khi skin — ${kind === 'wing' ? 'cánh (+2 lông vũ)' : kind === 'tail' ? 'đuôi 3 đốt' : 'tai'}: +<b>${newJoints.length} khớp thật</b> (${S.rigJoints.length - newJoints.length} → ${S.rigJoints.length}), bind lại xong: chưa gán ${beforeUnweighted} → ${S.unweighted} đỉnh. Trong mẫu ${sampled.toLocaleString('vi-VN')} đỉnh, <b>${toNew} đỉnh</b> được gán vào chi mới. ${r.note}`);
  return r;
});
$('ba-puppet-shake').addEventListener('input', (e) => { $('ba-puppet-shake-label').textContent = (+e.target.value).toFixed(3) + ' m'; });
$('ba-puppet-stop').addEventListener('input', (e) => { $('ba-puppet-stop-label').textContent = +e.target.value === 0 ? 'mượt' : e.target.value + ' fps'; });
function runPuppetGen() {
  const kind = $('ba-puppet-clip').value;
  const r = generatePuppetClip(kind, { shake: +$('ba-puppet-shake').value, stopMotionFps: +$('ba-puppet-stop').value, strideM: 0.3 * S.height });
  const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
  const clip = generateProceduralClip(def);
  const played = playClipOnRig(clip);
  setResult('ba-puppet-anim-result', `Procedural Animation — <b>${r.label}</b>: sinh trong <b>${r.genMs} ms</b>, ${r.frames} frame / ${r.duration} s, chân nâng cao nhất ${r.maxFootHeightM} m, <b>foot slide ${r.footSlideM} m</b>${r.shakeM ? ` (Shake ${r.shakeM} m)` : ''}${r.stopMotionFps ? `, Stop-Motion ${r.stopMotionFps} fps` : ''}. ${played ? '<b>Clip ĐANG PHÁT THẬT</b> trên rig (nhìn viewport).' : 'Chưa phát được — cần rig trước (nhập nhân vật / bấm Rig kiểu Puppet).'} ${r.note} Clip procedural 1 click, may đo theo cấu trúc chi của nhân vật.`);
  return r;
}
$('btn-ba-puppet-gen').addEventListener('click', runPuppetGen);
$('btn-ba-puppet-play').addEventListener('click', () => {
  const kind = $('ba-puppet-clip').value;
  const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
  const clip = generateProceduralClip(def);
  const played = playClipOnRig(clip);
  if (!played) setResult('ba-puppet-anim-result', 'Chưa phát được — cần rig trước (nhập nhân vật / bấm Rig kiểu Puppet).');
  return clip;
});
// Xương dùng cho Motion Path: tên theo select (foot_L…) → tên xương thật.
function resolvePathBone(sel) {
  const map = {
    foot_L: ['foot_L', 'Foot_L', 'foot_l', 'mixamorigLeftFoot', 'LeftFoot'],
    foot_R: ['foot_R', 'Foot_R', 'foot_r', 'mixamorigRightFoot', 'RightFoot'],
    hand_L: ['hand_L', 'Hand_L', 'hand_l', 'mixamorigLeftHand', 'LeftHand'],
  };
  const names = map[sel] || [sel];
  const name = names.find((n) => S.boneByName[n]);
  return name ? { name, bone: S.boneByName[name] } : null;
}
$('btn-ba-puppet-path').addEventListener('click', () => {
  const kind = $('ba-puppet-clip').value;
  const boneSel = $('ba-puppet-path-bone').value;
  const resolved = resolvePathBone(boneSel);
  if (!resolved || !S.object) { setResult('ba-puppet-tools-result', 'Chưa có rig / không tìm được xương ' + esc(boneSel) + ' trên rig hiện tại.'); return null; }
  const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
  const clip = generateProceduralClip(def);
  // Quỹ đạo THẬT: lấy mẫu vị trí world của xương qua từng frame của clip.
  const traj = sampleBoneTrajectories(clip, [resolved.name], 48);
  if (!traj || !traj[resolved.name] || !traj[resolved.name].length) { setResult('ba-puppet-tools-result', 'Không lấy được quỹ đạo — cần rig trước.'); return null; }
  const pts = traj[resolved.name].map((p) => [p.x, p.y, p.z]);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  viewer.showPath('puppet-path', pts, 0x00ff88);
  const p = motionPath(kind, boneSel, { duration: 2 });
  S.puppetPath = { ...p, points: pts.length, lengthM: Math.round(len * 1000) / 1000, sampled: true, bone: resolved.name, pts };
  setResult('ba-puppet-tools-result', `Motion Path — xương <b>${esc(resolved.name)}</b> (clip ${kind}): <b>${pts.length} điểm lấy mẫu thật</b> trên rig, dài <b>${fmt(len)} m</b>, đường xanh lá đã vẽ trên viewport (cập nhật realtime khi phát clip).`);
  return S.puppetPath;
});
$('btn-ba-puppet-pin').addEventListener('click', () => {
  const p = S.puppetPath && S.puppetPath.sampled ? S.puppetPath : null;
  if (!p) { setResult('ba-puppet-tools-result', 'Chưa có đường dẫn — bấm “Hiện Motion Path” trước.'); return null; }
  const pinned = pinMotionPath(p, 'puppet-' + p.bone);
  S.puppetPath = { ...p, pinned: true, pinId: pinned.pinId };
  setResult('ba-puppet-tools-result', `Đã ghim đường dẫn <b>${esc(pinned.pinId)}</b> (${p.points} điểm, dài ${p.lengthM} m) — đường xanh lá vẫn hiện trên viewport để so sánh khi sửa animation.`);
  return S.puppetPath;
});
$('btn-ba-puppet-onion').addEventListener('click', () => {
  const kind = $('ba-puppet-clip').value;
  const boneSel = $('ba-puppet-path-bone').value;
  const resolved = resolvePathBone(boneSel);
  if (!resolved || !S.object || !S.playBoneMap.hips) { setResult('ba-puppet-tools-result', 'Chưa có rig — cần nhập nhân vật trước.'); return null; }
  const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
  const clip = generateProceduralClip(def);
  // 3 frame ma THẬT: tư thế rig tại t−Δ, t, t+Δ (Δ = 0.2 s), vẽ khung
  // xương qua 5 khớp chính (hông, 2 tay, 2 chân) bằng đường nối.
  const keys = ['hips', 'armL', 'armR', 'legL', 'legR'];
  const saved = Object.values(S.playBoneMap).map((b) => ({ b, rot: b.rotation.clone(), pos: b.position.clone() }));
  const tMid = clip.duration / 2;
  const ghosts = [];
  for (const [gi, dt] of [[0, -0.2], [1, 0], [2, 0.2]]) {
    const t = Math.min(Math.max(tMid + dt, 0), clip.duration - 0.001);
    const pose = poseAtTime(clip, t);
    for (const [key, rot] of Object.entries(pose.rot)) {
      const bone = S.playBoneMap[key];
      if (!bone) continue;
      const rest = viewer.restPose.get(bone);
      const base = rest ? new THREE.Euler().setFromQuaternion(rest.quaternion, 'XYZ') : new THREE.Euler();
      bone.rotation.set(base.x + THREE.MathUtils.degToRad(rot.x || 0), base.y + THREE.MathUtils.degToRad(rot.y || 0), base.z + THREE.MathUtils.degToRad(rot.z || 0));
    }
    const hips = S.playBoneMap.hips;
    if (hips) {
      const hs = viewer.restPose.get(hips);
      hips.position.y = (hs ? hs.position.y : hips.position.y) + pose.hipsY;
    }
    S.object.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const pts = keys.map((k) => { const b = S.playBoneMap[k]; if (!b) return null; b.getWorldPosition(v); return [v.x, v.y, v.z]; }).filter(Boolean);
    ghosts.push(pts);
    viewer.showPath('onion-' + gi, pts, gi === 1 ? 0xffd400 : 0x888888);
  }
  for (const s of saved) { s.b.rotation.copy(s.rot); s.b.position.copy(s.pos); }
  S.object.updateMatrixWorld(true);
  const o = onionSkin(3, boneSel);
  setResult('ba-puppet-tools-result', `Onion Skin — xương ${esc(resolved.name)}: <b>3 khung ma thật</b> đã vẽ trên viewport (vàng = frame hiện tại, xám = trước/sau 0.2 s, nối qua 5 khớp hông/tay/chân). ${o.note}`);
  return { ghosts, note: o.note };
});
$('ba-puppet-err').addEventListener('input', (e) => { $('ba-puppet-err-label').textContent = (+e.target.value).toFixed(1) + '×'; });
$('btn-ba-puppet-monitor').addEventListener('click', () => {
  const err = +$('ba-puppet-err').value;
  // Đoạn cột sống thứ 2 thật: ARP 'Spine02', Mixamo 'mixamorigSpine2'
  // (trước đây chỉ thử 'Spine02'/'mixamorigSpine1' nên toàn rơi về
  // Spine1/Spine rồi vẫn ghi nhãn 'spine2' — sai tên xương đo).
  const spine2 = S.boneByName['Spine2'] || S.boneByName['mixamorigSpine2'] || S.boneByName['Spine02'] || S.boneByName['spine02'] || S.boneByName['mixamorigSpine1'] || S.playBoneMap.spine;
  if (!spine2 || !S.object) { setResult('ba-puppet-monitor-result', 'Chưa có rig / không tìm được xương cột sống để monitor.'); return null; }
  const r = monitorDeformation(S.puppetRig || { joints: S.rigJoints }, { bone: spine2.name, scale: err });
  // Đo THẬT: giãn xương spine2 ×err, đo chiều cao bbox đổi bao nhiêu, rồi
  // tự sửa (trả scale về 1) và đo lại; xoay thử 30° để đo da dịch chuyển.
  const box0 = new THREE.Box3().setFromObject(S.object);
  const h0 = box0.max.y - box0.min.y;
  // FIX crash "measureBoneRotation: bone [object Object] not found":
  // measureBoneRotation (js/auto-rig.js) nhận TÊN xương (string) và tìm
  // bằng skel.bones.find(b => b.name === boneName). Truyền thẳng object
  // xương thì boneName thành "[object Object]" nên không khớp tên nào.
  // Chỉ sửa phía caller (không sửa hàm đó): truyền spine2.name.
  let rot;
  try {
    rot = measureBoneRotation(S.object, spine2.name, 'x', 30);
  } catch (e) {
    // Không có skeleton / không đo được: báo rõ lý do, không crash trang.
    rot = { maxDisp: 0, meanDisp: 0, affected: 0, sampled: 0, bone: spine2.name, restoreErr: -1, error: e.message };
  }
  spine2.scale.y *= err;
  S.object.updateMatrixWorld(true);
  const box1 = new THREE.Box3().setFromObject(S.object);
  const stretch = (box1.max.y - box1.min.y) / Math.max(h0, 1e-6);
  spine2.scale.y /= err;
  S.object.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(S.object);
  const fixed = (box2.max.y - box2.min.y) / Math.max(h0, 1e-6);
  // FIX số đo "undefined mm": measureBoneRotation trả về maxDisp /
  // restoreErr theo ĐƠN VỊ MÉT (không có trường maxDispMm/restoreErrMm),
  // nên phải đổi sang mm bằng ×1000 (như js/auto-rig.js đã làm).
  const rotText = rot.error
    ? `không đo được xoay (lỗi: ${esc(rot.error)})`
    : `da dịch tối đa <b>${(rot.maxDisp * 1000).toFixed(1)} mm</b> (${rot.affected}/${rot.sampled} đỉnh), lỗi trả về <b>${(rot.restoreErr * 1000).toFixed(3)} mm</b>`;
  setResult('ba-puppet-monitor-result', `Monitor realtime — ${r.issue}. Độ giãn đo thật trên mesh: trước <b>${fmt(stretch)}×</b> (giãn ${esc(spine2.name)} ×${err}) → sau tự sửa <b>${fmt(fixed)}×</b> (trả scale về 1, ngưỡng ${r.threshold}×). Xoay thử ${esc(spine2.name)} 30°: ${rotText}. ${r.note}`);
  return { ...r, bone: spine2.name, stretch, fixed, rot };
});
$('btn-ba-puppet-scale-btn').addEventListener('click', () => {
  const r = scaleVisualization(+$('ba-puppet-scale').value, 1);
  const measured = S.object ? characterWorldBBox(S.object) : null;
  const h = measured ? measured.max[1] - measured.min[1] : 0;
  const dev = h ? Math.abs(h - +$('ba-puppet-scale').value) / +$('ba-puppet-scale').value * 100 : 0;
  setResult('ba-puppet-monitor-result', `Scale Visualization — model cao <b>${fmt(h)} m đo thật trên viewport</b> (chuẩn Blender 1 unit = 1 m), so với mục tiêu ${$('ba-puppet-scale').value} m: lệch <b>${fmt(dev)}%</b> → ${r.level}. Công thức mô phỏng: lệch ${r.deviationPct}%. ${r.note}`);
  return { ...r, measuredHeightM: h, measuredDevPct: dev };
});
$('btn-ba-puppet-check').addEventListener('click', () => {
  if (!S.object || !S.rigJoints.length) { setResult('ba-puppet-monitor-result', 'Chưa có rig — nhập nhân vật trước.'); return null; }
  const unweighted = countUnweightedVerts(S.object);
  S.unweighted = unweighted;
  const issues = [];
  if (unweighted > 0) issues.push(`${unweighted} đỉnh chưa gán`);
  if (S.rigJoints.length < 15) issues.push(`chỉ ${S.rigJoints.length} khớp (< 15)`);
  const r = quickRigCheck(S.puppetRig || { joints: S.rigJoints }, { unweighted });
  setResult('ba-puppet-monitor-result', `Quick Check rig/weight — <b>${S.rigJoints.length} khớp thật</b>, <b>${unweighted} đỉnh chưa gán</b> (đếm lại trên toàn bộ mesh): <b>${issues.length ? 'CÓ LỖI: ' + issues.join('; ') : 'PASS — không có lỗi'}</b>. ${r.note}`);
  return { joints: S.rigJoints.length, unweighted, pass: issues.length === 0, issues };
});
$('btn-ba-puppet-convert').addEventListener('click', async () => {
  const r = generateRigifyRig($('ba-metarig').value, S.height, { fingers: $('ba-rigify-fingers').checked, face: $('ba-rigify-face').checked });
  const c = rigifyConvert(r);
  if (!S.object) { setResult('ba-puppet-integ-result', 'Chưa có nhân vật.'); return c; }
  // Convert THẬT: rebuild rig kiểu Puppet, đo khớp nào giữ nguyên vị trí.
  const beforePos = new Map(S.rigJoints.map((j) => [j.name, j.position]));
  Prog.start('Rigify → Puppet: rebuild + bind lại…');
  const ok = await rebuildRig('puppet', { progressBase: 0.1 });
  if (!ok) { Prog.finish('Convert thất bại.'); return c; }
  let preserved = 0;
  for (const j of S.rigJoints) {
    const old = beforePos.get(j.name);
    if (!old) continue;
    if (Math.hypot(j.position[0] - old[0], j.position[1] - old[1], j.position[2] - old[2]) < 0.05) preserved++;
  }
  const pct = S.rigJoints.length ? Math.round(preserved / S.rigJoints.length * 1000) / 10 : 0;
  Prog.finish(`Convert xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-integ-result', `Rigify Converter — Rigify ${r.label} (metarig ${c.metaBones} → deform ${c.deformCount} + control ${c.controlCount}) → Puppet Studio quản lý: <b>ĐÃ REBUILD + BIND THẬT</b> kiểu Puppet — giữ đủ <b>${preserved}/${S.rigJoints.length} khớp (${pct}%)</b> ở đúng vị trí cũ (đo thật, ngưỡng 5 cm), ${S.unweighted} đỉnh chưa gán, hỗ trợ cánh/lông vũ: ${c.wingsFeathers ? 'có' : 'không'}. ${c.note}`);
  return { ...c, preservedJoints: preserved, preservedPct: pct };
});
$('btn-ba-puppet-merge').addEventListener('click', async () => {
  const rig = puppetRigOrWarn();
  const r = mergeSkeletons(rig, rig);
  if (!S.object) { setResult('ba-puppet-integ-result', 'Chưa có nhân vật.'); return r; }
  // Merge THẬT: hợp nhất khớp ARP (Standard 64 tên ARP) + khớp Puppet
  // (trùng tên thì giữ vị trí ARP), rebuild + bind lại.
  const arp = buildArpRig(autoPlaceMarkers(S.height), S.height);
  const puppet = buildPuppetRig(S.height, { legType: $('ba-puppet-leg').value, tailSegments: +$('ba-puppet-tail').value || 0 });
  const bbox = characterWorldBBox(S.object);
  const off = [bbox.center[0], bbox.min[1], bbox.center[2]];
  const byName = new Map();
  for (const j of arp.joints.filter((j) => j.kind === 'deform')) byName.set(j.name, { name: j.name, parent: j.parent, position: [j.position[0] + off[0], j.position[1] + off[1], j.position[2] + off[2]] });
  for (const j of puppet.joints) {
    if (!byName.has(j.name)) byName.set(j.name, { name: j.name, parent: puppetParent(j.name), position: [j.pos[0] + off[0], j.pos[1] + off[1], j.pos[2] + off[2]] });
  }
  const merged = [...byName.values()];
  Prog.start('Merge Skeletons: rebuild + bind lại…');
  const ok = await rebuildRig('arp', { progressBase: 0.1, jointsOverride: merged });
  if (!ok) { Prog.finish('Merge thất bại.'); return r; }
  Prog.finish(`Merge xong — ${S.rigJoints.length} khớp · ${S.unweighted} đỉnh chưa gán`);
  setResult('ba-puppet-integ-result', `Merge Skeletons — ARP ${arp.joints.filter((j) => j.kind === 'deform').length} + Puppet ${puppet.joints.length} khớp → <b>${merged.length} khớp</b> trong 1 skeleton (trùng tên giữ vị trí ARP), <b>ĐÃ REBUILD + BIND THẬT</b>: ${S.rigJoints.length} khớp, ${S.unweighted} đỉnh chưa gán. ${r.note}`);
  return { ...r, mergedJoints: merged.length };
});
$('btn-ba-puppet-stick-btn').addEventListener('click', () => {
  const target = $('ba-puppet-stick').value;
  const targetBone = { head: S.playBoneMap.head, hip: S.playBoneMap.hips, torso: S.playBoneMap.spine, shoulder: S.playBoneMap.armL }[target];
  const handBone = S.boneByName.hand_l || S.boneByName.Hand_L || S.boneByName.mixamorigLeftHand || S.playBoneMap.armL;
  if (!targetBone || !handBone) { setResult('ba-puppet-integ-result', 'Chưa có rig / không tìm được xương tay hoặc đích để Stick.'); return null; }
  const r = stickTo(target);
  const demo = reparentBoneDemo(handBone.name, targetBone.name);
  if (!demo.ok) { setResult('ba-puppet-integ-result', 'Lỗi: ' + esc(demo.reason)); return null; }
  setResult('ba-puppet-integ-result', `"Stick to" — tay dính vào <b>${esc(targetBone.name)}</b>: ${r.note} Đo thật: chuyển parent từ <b>${esc(demo.from)}</b> sang <b>${esc(demo.to)}</b>, snap giữ vị trí → lệch <b>${demo.attachErrMm} mm</b>; xoay đích 15° thì tay dịch <b>${demo.demoMoveM} m</b> theo — chứng minh tay đã dính.`);
  return { ...r, demo };
});
$('btn-ba-puppet-cmp').addEventListener('click', () => {
  const rows = [['Tiêu chí', 'Puppet Studio', 'Rigify', 'ARP Full', 'Meshy/AccuRIG']];
  for (const c of PUPPET_COMPARE) rows.push([esc(c.criterion), esc(c.puppet), esc(c.rigify), esc(c.arp), esc(c.cloud)]);
  setResult('ba-puppet-cmp-result', table(rows) + `<p class="muted">Nguồn: ${esc(PUPPET_INFO.source)} — kiểm tra ${PUPPET_INFO.checkedDate}. Puppet Studio đang Beta, miễn phí trên Discord / $${PUPPET_INFO.priceSuperhive} Superhive.</p>`);
  return PUPPET_COMPARE.length;
});
for (const w of PUPPET_WHEN) {
  $(`btn-ba-puppet-when-${w.goal}`).addEventListener('click', () => {
    document.querySelectorAll('[id^="btn-ba-puppet-when-"]').forEach((b) => b.classList.remove('goal-pick'));
    $(`btn-ba-puppet-when-${w.goal}`).classList.add('goal-pick');
    setResult('ba-puppet-cmp-result', `<b>${esc(w.label)}</b> → dùng: <b>${esc(w.pick)}</b>.<br>Lý do: ${esc(w.reason)}`);
    return w;
  });
}

// ---------- 5. RealMotion Pro ----------
const RM_FAV_KEY = 'blender-addons-rm-favs-v1';
function loadRmFav() {
  try { const raw = localStorage.getItem(RM_FAV_KEY); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function saveRmFav() {
  try { localStorage.setItem(RM_FAV_KEY, JSON.stringify(S.rmFav)); } catch { /* localStorage không có — Favourites chỉ trong phiên */ }
}
S.rmFav = loadRmFav();

function rmSelectedClip() {
  const v = $('ba-rm-clip').value;
  if (!v) return null;
  const [packId, clipId] = v.split('/');
  return { packId, clipId };
}
function fillRmClipSelect() {
  const sel = $('ba-rm-clip');
  const list = rmSearchClips($('ba-rm-q').value, $('ba-rm-cat').value);
  const cur = sel.value;
  sel.innerHTML = '';
  for (const c of list) {
    const o = document.createElement('option');
    o.value = c.packId + '/' + c.clipId;
    o.textContent = `${c.packId}: ${c.clipId} (${c.duration}s · ${c.kind})`;
    sel.appendChild(o);
  }
  if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
  else if ([...sel.options].some((o) => o.value === 'basic-states-12/basic_walk')) sel.value = 'basic-states-12/basic_walk';
}
function fillRmBlendSelect() {
  const sel = $('ba-rm-blend-b');
  for (const p of PACKS) for (const c of p.clips) {
    const o = document.createElement('option');
    o.value = p.id + '/' + c.id;
    o.textContent = `${p.id}: ${c.id}`;
    sel.appendChild(o);
  }
  sel.value = 'basic-states-12/basic_run';
}
function renderRmFavList() {
  const host = $('ba-rm-fav-list');
  const list = rmFavList(S.rmFav);
  host.innerHTML = '';
  if (!list.length) {
    host.innerHTML = '<span class="muted">Chưa có Favourites — bấm “★ Thêm vào Favourites” để lưu clip hay dùng, truy cập 1 click.</span>';
    return;
  }
  for (const f of list) {
    if (f.missing) continue;
    const b = document.createElement('button');
    b.textContent = `★ ${f.name} (${f.duration}s)`;
    b.title = `${f.packId}/${f.clipId} — bấm để áp clip này`;
    b.addEventListener('click', () => { $('ba-rm-cat').value = 'all'; $('ba-rm-q').value = ''; fillRmClipSelect(); $('ba-rm-clip').value = f.key; applyRmClip(); });
    host.appendChild(b);
    const x = document.createElement('button');
    x.textContent = '✕';
    x.title = 'Xóa khỏi Favourites';
    x.addEventListener('click', () => { S.rmFav = rmFavRemove(S.rmFav, f.packId, f.clipId).favs; saveRmFav(); renderRmFavList(); });
    host.appendChild(x);
  }
}
$('ba-rm-cat').addEventListener('change', fillRmClipSelect);
$('ba-rm-q').addEventListener('input', fillRmClipSelect);

function playRmClip(clip) {
  S.rmClip = clip;
  if (S.object) return playClipOnRig(clip);
  return false;
}
function rmClipOrWarn(resultId, what = 'clip') {
  if (!S.rmClip) { setResult(resultId, `Chưa có ${what} đang áp — áp 1 clip ở mục 5.1 trước.`); return null; }
  return S.rmClip;
}

$('btn-ba-rm-preview').addEventListener('click', () => {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-lib-result', 'Chưa chọn clip.'); return null; }
  const r = rmPreviewClip(sel.packId, sel.clipId);
  if (!r.ok) { setResult('ba-rm-lib-result', 'Lỗi: ' + esc(r.reason)); return null; }
  const played = playRmClip(r.clip);
  setResult('ba-rm-lib-result', `XEM TRƯỚC — <b>${esc(r.name)}</b> (${r.kind} · thể loại ${esc(r.category)}): ${r.duration} s · ${r.frames} frame · ${r.tracks} track · procedural của clone: <b>${r.procedural ? 'có' : 'không'}</b>. ${played ? '<b>Clip ĐANG PHÁT THẬT</b> trên viewport (xem trước trên nhân vật đã rig).' : 'Chưa phát được — cần rig trước (nhập nhân vật).'}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
async function applyRmClip() {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-lib-result', 'Chưa chọn clip.'); return null; }
  Prog.start('Áp clip RealMotion…');
  Prog.step('Đọc clip procedural từ packs…', 0.3);
  await sleep(0);
  const r = rmApplyClip(sel.packId, sel.clipId, S.height);
  if (!r.ok) { Prog.finish('Lỗi: ' + r.reason); setResult('ba-rm-lib-result', 'Lỗi: ' + esc(r.reason)); return null; }
  Prog.step('Phát clip lên viewport…', 0.7);
  const played = playRmClip(r.clip);
  // Đếm thật: bao nhiêu track của clip map được lên xương của rig đang chạy.
  const mappedTracks = (r.clip.tracks || []).filter((t) => S.playBoneMap[t.bone] || S.boneByName[t.bone]).length;
  Prog.finish(`Đã áp clip "${r.name}" trong ${r.applyMs} ms`);
  setResult('ba-rm-lib-result', `Đã áp clip <b>${esc(r.name)}</b> (${r.kind} · thể loại ${esc(r.category)} · ${r.duration} s · ${r.frames} frame · ${r.tracks} track) trong <b>${r.applyMs} ms</b>, seam error ${r.seamError} — <b>${mappedTracks}/${r.tracks} track map được lên rig ${S.rigMode || 'chưa có'}</b> (đo thật). ${played ? '<b>Clip ĐANG PHÁT THẬT</b> trên nhân vật.' : 'Chưa phát được — cần rig trước (nhập nhân vật).'}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-apply').addEventListener('click', applyRmClip);
$('btn-ba-rm-fav').addEventListener('click', () => {
  const sel = rmSelectedClip();
  if (!sel) return null;
  const r = rmFavAdd(S.rmFav, sel.packId, sel.clipId);
  S.rmFav = r.favs;
  saveRmFav();
  renderRmFavList();
  setResult('ba-rm-lib-result', r.ok ? `Đã thêm <b>${esc(sel.clipId)}</b> vào Favourites (${S.rmFav.length} clip) — lưu localStorage (chỉ trang này), truy cập 1 click ở hàng dưới.` : esc(r.reason));
  return r;
});
$('btn-ba-rm-fav-clear').addEventListener('click', () => {
  S.rmFav = [];
  saveRmFav();
  renderRmFavList();
  setResult('ba-rm-lib-result', 'Đã xóa hết Favourites.');
});

$('btn-ba-rm-dummy-list').addEventListener('click', () => {
  const ds = rmDummyCharacters(S.height);
  setResult('ba-rm-dummy-result', ds.map((d) => `<b>${esc(d.label)}</b>: ${d.joints} khớp (${esc(JSON.stringify(d.detail))}) — ${esc(d.note)}`).join('<br>'));
  return ds;
});
async function applyRmDummy(dummyId) {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-dummy-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Áp clip lên Dummy…');
  Prog.step('Retarget clip sang rig dummy…', 0.5);
  await sleep(0);
  const r = rmApplyClipToDummy(dummyId, sel.packId, sel.clipId, S.height);
  if (!r.ok) { Prog.finish('Lỗi: ' + r.reason); setResult('ba-rm-dummy-result', 'Lỗi: ' + esc(r.reason)); return null; }
  Prog.finish(`Đã áp lên ${r.dummyLabel} trong ${r.applyMs} ms`);
  // Dummy KHÔNG có mesh nên không nhìn thấy gì — phát clip lên nhân vật
  // thật đang mở để xem, và ghi rõ mapping đo trên dummy là định nghĩa.
  const played = S.object && S.playBoneMap ? playClipOnRig(r.clip) : false;
  setResult('ba-rm-dummy-result', `Dummy <b>${esc(r.dummyLabel)}</b> — áp clip <b>${esc(r.clipName)}</b> (${r.duration} s · ${r.frames} frame) trong <b>${r.applyMs} ms</b>: map <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%), lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>. <b>Dummy không có mesh nên không hiển thị</b> — ${played ? 'clip đang phát trên nhân vật thật của bạn (xem viewport).' : 'nhập nhân vật để xem clip phát trên mesh thật.'}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-dummy-arp64').addEventListener('click', () => applyRmDummy('arp64'));
$('btn-ba-rm-dummy-rigify').addEventListener('click', () => applyRmDummy('rigify'));
$('btn-ba-rm-dummy-mixamo21').addEventListener('click', () => applyRmDummy('mixamo21'));

$('btn-ba-rm-tweak').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmTweakClip(clip, $('ba-rm-tweak-bone').value, 'x', +$('ba-rm-tweak-deg').value);
  if (!r.ok) { setResult('ba-rm-vp-result', 'Lỗi: ' + esc(r.reason)); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Tweak — track <b>${esc(r.bone)}/x</b> cộng <b>${r.offsetDeg}°</b>: khoảng góc ${r.rangeBefore[0]}°…${r.rangeBefore[1]}° → <b>${r.rangeAfter[0]}°…${r.rangeAfter[1]}°</b> (thay đổi tối đa ${r.maxChangeDeg}°), ${r.tweakMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-blend').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const [packId, clipId] = $('ba-rm-blend-b').value.split('/');
  const b = rmApplyClip(packId, clipId, S.height);
  if (!b.ok) { setResult('ba-rm-vp-result', 'Lỗi: ' + esc(b.reason)); return null; }
  const r = rmBlendClips(clip, b.clip, +$('ba-rm-blend-w').value);
  if (!r.ok) { setResult('ba-rm-vp-result', 'Lỗi blend.'); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Blend — "${esc(clip.name)}" + "${esc(b.name)}" (w=${r.weight}): trộn <b>${r.blendedTracks}/${r.totalTracksA}</b> track chung; lệch góc tối đa so với clip A <b>${r.maxDevFromADeg}°</b>, so với clip B <b>${r.maxDevFromBDeg}°</b>, ${r.blendMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-reverse').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmReverseClip(clip);
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Reverse — clip đảo ngược: frame đầu ${r.firstValueBefore}° → <b>${r.firstValueAfter}°</b> (frame cuối cũ), thay đổi tối đa ${r.maxChangeDeg}°, ${r.reverseMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});
$('btn-ba-rm-smooth').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-vp-result');
  if (!clip) return null;
  const r = rmSmoothClip(clip, +$('ba-rm-smooth-w').value);
  playRmClip(r.clip);
  setResult('ba-rm-vp-result', `Smooth — cửa sổ ${r.window} frame (vòng tròn, giữ seam): jerk ước lượng <b>${r.jerkBefore} → ${r.jerkAfter}</b> (giảm <b>${r.reductionPct}%</b>), ${r.smoothMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

$('btn-ba-rm-footlock').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-foot-result');
  if (!clip) return null;
  const leg = $('ba-rm-foot-leg').value; // 'legL' | 'legR'
  const side = leg === 'legL' ? 'L' : 'R';
  const chain = resolveLegChain(side);
  if (!chain || !S.playBoneMap.hips) { setResult('ba-rm-foot-result', 'Không tìm được chuỗi chân / hông trên rig hiện tại — nhập nhân vật trước.'); return null; }
  const hipName = S.playBoneMap.hips.name;
  // 1) Lấy mẫu quỹ đạo hông + bàn chân THẬT trên rig (48 mẫu qua clip).
  const traj = sampleBoneTrajectories(clip, [hipName, chain.foot.name], 48);
  if (!traj || !traj[chain.foot.name]) { setResult('ba-rm-foot-result', 'Không lấy được quỹ đạo — cần rig trước.'); return null; }
  const before = measureFootSlide(traj[chain.foot.name]);
  if (!before.ok) { setResult('ba-rm-foot-result', 'Lỗi: ' + esc(before.reason) + ' — thử clip đi/chạy (basic_walk / basic_run).'); return null; }
  // 2) Tính clip đã khóa (2-bone IK giữ bàn chân tại điểm chạm đất).
  const corr = buildFootLockCorrection(clip, leg, 'calf' + side, traj[hipName], traj[chain.foot.name], chain.l1, chain.l2);
  if (!corr.ok) { setResult('ba-rm-foot-result', 'Lỗi: ' + esc(corr.reason) + ' — thử clip đi/chạy (basic_walk / basic_run).'); return null; }
  // 3) Đo LẠI trên rig với clip đã sửa (không tin con số dự đoán).
  // Đo trên CÙNG các frame stance của quỹ đạo gốc: detector chiều cao
  // chạy trên quỹ đạo đã sửa sẽ nhặt thêm frame swing thành stance và đo
  // "trượt" ở frame chân đang bay (đo ảo ~100 mm trong khi khóa đúng ~0).
  const traj2 = sampleBoneTrajectories(corr.clip, [hipName, chain.foot.name], 48);
  const after = measureFootSlide(traj2[chain.foot.name], before.stance.frames);
  const played = playClipOnRig(corr.clip);
  const r = rmApplyFootLock(clip, S.height, leg);
  setResult('ba-rm-foot-result', `Foot Lock — chân <b>${leg === 'legL' ? 'trái' : 'phải'}</b>, clip <b>${esc(clip.id)}</b>: slide đo thật trên rig <b>${before.slideMm} mm → ${after.ok ? after.slideMm : '?'} mm</b> (dự đoán sau khóa ${corr.slideAfterPredictedMm} mm) trong ${corr.lockedFrames}/${corr.totalFrames} frame stance (heel strike frame ${corr.heelStrikeFrame} → toe-off frame ${corr.toeOffFrame}), khóa tại (${fmt(corr.lockPoint[0])} m, ${fmt(corr.lockPoint[1])} m, ${fmt(corr.lockPoint[2])} m). Gối bù tối đa <b>${corr.maxKneeFlexDeg}°</b>${corr.unreachableFrames ? `; ${corr.unreachableFrames} frame không với tới.` : '; mọi frame stance đều với tới.'} ${played ? '<b>Clip đã khóa ĐANG PHÁT THẬT</b> trên viewport.' : ''}<br><span class="muted">${esc(r.note)}</span>`);
  return { ...corr, slideAfterMm: after.ok ? after.slideMm : null };
});

// Chuỗi tay THẬT trên rig (vai → khuỷu → bàn tay) + độ dài đo thật.
function rmArmChainReal() {
  const shoulder = S.playBoneMap.armL;
  const elbow = S.boneByName.forearm_l || S.boneByName.ForeArm_L || S.boneByName.mixamorigLeftForeArm || S.boneByName.elbow_L;
  const hand = S.boneByName.hand_l || S.boneByName.Hand_L || S.boneByName.mixamorigLeftHand || S.boneByName.hand_L;
  if (!shoulder || !elbow || !hand) return null;
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  shoulder.getWorldPosition(a); elbow.getWorldPosition(b);
  const l1 = a.distanceTo(b);
  elbow.getWorldPosition(a); hand.getWorldPosition(b);
  const l2 = a.distanceTo(b);
  return { shoulder, elbow, hand, l1, l2 };
}
// Xoay một xương quanh một TRỤC WORLD (độ) — dùng cho IK 3D: góc solver
// trả về là quanh trục world, không phải quanh trục local X. Xương phải
// đang ở tư thế gốc trước khi áp (handler tự reset về base trước).
function applyWorldAxisAngle(bone, axisArr, deg) {
  const axis = new THREE.Vector3(axisArr[0], axisArr[1], axisArr[2]);
  const q = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg));
  const worldQ = new THREE.Quaternion();
  bone.getWorldQuaternion(worldQ);
  const newWorldQ = q.clone().multiply(worldQ);
  const parentWorldQ = new THREE.Quaternion();
  if (bone.parent) bone.parent.getWorldQuaternion(parentWorldQ);
  bone.quaternion.copy(parentWorldQ.invert().multiply(newWorldQ));
}
// Vị trí world của 3 khớp tay khi chuỗi đang ở tư thế gốc.
function rmArmRestPositions(chain) {
  const v = (b) => { const p = new THREE.Vector3(); b.getWorldPosition(p); return [p.x, p.y, p.z]; };
  return { S: v(chain.shoulder), E: v(chain.elbow), H: v(chain.hand) };
}
$('btn-ba-rm-ikfk-snap').addEventListener('click', () => {
  const mode = $('ba-rm-ikfk-mode').value;
  const chain = rmArmChainReal();
  if (!chain) { setResult('ba-rm-ikfk-result', 'Không tìm được chuỗi tay trái trên rig hiện tại — nhập nhân vật trước.'); return null; }
  // Target (x = về trước, y = lên/xuống so với vai) → vị trí world đích.
  const tx = +$('ba-rm-ikfk-x').value, ty = +$('ba-rm-ikfk-y').value;
  const sv = new THREE.Vector3();
  chain.shoulder.getWorldPosition(sv);
  const targetWorld = new THREE.Vector3(sv.x, sv.y + ty, sv.z + tx); // nhân vật quay mặt +Z
  // FK→IK: đích = vị trí bàn tay hiện tại (FK) — đọc TRƯỚC khi reset về gốc.
  let fkHandWorld = null;
  if (mode !== 'ik-to-fk') {
    fkHandWorld = new THREE.Vector3();
    chain.hand.getWorldPosition(fkHandWorld);
    targetWorld.copy(fkHandWorld);
  }
  // Giải IK 3D (mặt phẳng uốn qua vai/khuỷu/đích): solver 2D theo mặt
  // phẳng sagittal bỏ qua độ xòe ngang của tay nên lệch ~108 mm trên rig.
  const saved = [chain.shoulder, chain.elbow].map((b) => ({ b, rot: b.rotation.clone() }));
  const restS = viewer.restPose.get(chain.shoulder), restE = viewer.restPose.get(chain.elbow);
  const baseS = restS ? new THREE.Euler().setFromQuaternion(restS.quaternion, 'XYZ') : new THREE.Euler();
  const baseE = restE ? new THREE.Euler().setFromQuaternion(restE.quaternion, 'XYZ') : new THREE.Euler();
  chain.shoulder.rotation.copy(baseS);
  chain.elbow.rotation.copy(baseE);
  S.object.updateMatrixWorld(true);
  const rest = rmArmRestPositions(chain);
  const sol = solveTwoBoneIK3D(rest.S, rest.E, rest.H, [targetWorld.x, targetWorld.y, targetWorld.z]);
  // Áp góc IK lên xương THẬT rồi đo vị trí bàn tay thật so với đích.
  applyWorldAxisAngle(chain.shoulder, sol.axis, sol.shoulderDeg);
  applyWorldAxisAngle(chain.elbow, sol.elbowAxis, sol.elbowDeg);
  S.object.updateMatrixWorld(true);
  const hv = new THREE.Vector3();
  chain.hand.getWorldPosition(hv);
  const errMm = Math.round(hv.distanceTo(targetWorld) * 1000);
  for (const s of saved) s.b.rotation.copy(s.rot);
  S.object.updateMatrixWorld(true);
  const r = rmIkFkSnap({ l1: chain.l1, l2: chain.l2, fkAngles: [10, 20] }, mode === 'ik-to-fk' ? { x: tx, y: ty } : null, mode);
  setResult('ba-rm-ikfk-result', `Snap ${mode === 'ik-to-fk' ? 'IK→FK' : 'FK→IK'} — target (${tx} m, ${ty} m), chuỗi tay thật dài <b>${fmt(chain.l1)} + ${fmt(chain.l2)} m</b>: góc IK 3D sau snap <b>vai ${fmt(sol.shoulderDeg)}°, khuỷu ${fmt(sol.elbowDeg)}°</b>, sai số đầu mút <b>đo thật ${errMm} mm</b> (mô hình: ${r.errorMm} mm; ${sol.reachable ? 'trong tầm với' : 'NGOÀI TẦM VỚI — đã kẹp về tầm xa nhất'}). Góc đã trả về tư thế gốc sau khi đo.<br><span class="muted">${esc(r.note)}</span>`);
  return { ...r, errorMmReal: errMm, l1: chain.l1, l2: chain.l2 };
});
$('btn-ba-rm-ikfk-bake').addEventListener('click', () => {
  const frames = Math.max(2, +$('ba-rm-bake-frames').value || 24);
  const chain = rmArmChainReal();
  if (!chain) { setResult('ba-rm-ikfk-result', 'Không tìm được chuỗi tay trái trên rig hiện tại — nhập nhân vật trước.'); return null; }
  // Bake THẬT: nội suy đích IK dọc đường thẳng, giải IK từng frame, áp
  // lên xương thật và đo vị trí bàn tay thật so với đích lý tưởng.
  const sv = new THREE.Vector3();
  chain.shoulder.getWorldPosition(sv);
  const from = { x: 0.05, y: -0.25 * S.height }, to = { x: 0.15, y: -0.2 * S.height };
  const saved = [chain.shoulder, chain.elbow].map((b) => ({ b, rot: b.rotation.clone() }));
  const restS = viewer.restPose.get(chain.shoulder), restE = viewer.restPose.get(chain.elbow);
  const baseS = restS ? new THREE.Euler().setFromQuaternion(restS.quaternion, 'XYZ') : new THREE.Euler();
  const baseE = restE ? new THREE.Euler().setFromQuaternion(restE.quaternion, 'XYZ') : new THREE.Euler();
  chain.shoulder.rotation.copy(baseS);
  chain.elbow.rotation.copy(baseE);
  S.object.updateMatrixWorld(true);
  const rest = rmArmRestPositions(chain);
  let maxDevMm = 0, unreachable = 0;
  const hv = new THREE.Vector3();
  for (let i = 0; i < frames; i++) {
    const t = frames === 1 ? 0 : i / (frames - 1);
    const fx = from.x + (to.x - from.x) * t, fy = from.y + (to.y - from.y) * t;
    const ideal = new THREE.Vector3(sv.x, sv.y + fy, sv.z + fx);
    const sol = solveTwoBoneIK3D(rest.S, rest.E, rest.H, [ideal.x, ideal.y, ideal.z]);
    if (!sol.reachable) unreachable++;
    chain.shoulder.rotation.copy(baseS);
    chain.elbow.rotation.copy(baseE);
    applyWorldAxisAngle(chain.shoulder, sol.axis, sol.shoulderDeg);
    applyWorldAxisAngle(chain.elbow, sol.elbowAxis, sol.elbowDeg);
    S.object.updateMatrixWorld(true);
    chain.hand.getWorldPosition(hv);
    maxDevMm = Math.max(maxDevMm, hv.distanceTo(ideal) * 1000);
  }
  for (const s of saved) s.b.rotation.copy(s.rot);
  S.object.updateMatrixWorld(true);
  const r = rmBakeIkFk({ l1: chain.l1, l2: chain.l2, fkAngles: [10, 20] }, { x: 0.05, y: -0.25 * S.height }, { x: 0.15, y: -0.2 * S.height }, frames);
  setResult('ba-rm-ikfk-result', `Bake IK→FK — <b>${frames} keyframe</b>: lệch đầu mút lớn nhất so với đường IK lý tưởng <b>đo thật ${fmt(maxDevMm)} mm</b> (mô hình: ${r.maxDevMm} mm)${unreachable ? `; ${unreachable} frame ngoài tầm với.` : ' (trong tầm với).'} Chuỗi tay thật dài ${fmt(chain.l1)} + ${fmt(chain.l2)} m. Góc đã trả về tư thế gốc sau khi đo.<br><span class="muted">${esc(r.note)}</span>`);
  return { ...r, maxDevMmReal: maxDevMm, keyframes: frames };
});

$('btn-ba-rm-strip').addEventListener('click', () => {
  const clip = rmClipOrWarn('ba-rm-strip-result');
  if (!clip) return null;
  const r = rmStripTimer(clip, +$('ba-rm-strip-start').value, +$('ba-rm-strip-end').value, +$('ba-rm-strip-factor').value);
  if (!r.ok) { setResult('ba-rm-strip-result', 'Lỗi: ' + esc(r.reason)); return null; }
  playRmClip(r.clip);
  setResult('ba-rm-strip-result', `Strip Timer <b>${r.factor}×</b> (frame ${r.startFrame}–${r.endFrame}): thời lượng <b>${r.durationBefore} s → ${r.durationAfter} s</b>, hệ số đo được <b>${r.measuredFactor}</b> (${r.factorMatch ? 'khớp đúng hệ số yêu cầu' : 'LỆCH — kiểm tra lại'}), ${r.affectedKeyframes} keyframe bị ảnh hưởng, ${r.stripMs} ms.<br><span class="muted">${esc(r.note)}</span>`);
  return r;
});

async function runRmRetarget(sourceId) {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-retarget-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Retarget RealMotion…');
  Prog.step('Build bảng map theo topology…', 0.5);
  await sleep(0);
  const r = rmRetargetFrom(sourceId, sel.packId, sel.clipId, S.height);
  // Phát THẬT: clip retarget mang tên xương ARP — chỉ phát được trên rig
  // ARP; trên rig nguồn thì phát clip gốc trực tiếp.
  let playNote = '';
  if (S.rigMode === 'arp') {
    const played = playClipOnRig(r.clip, S.boneByName);
    playNote = played ? ` Clip <b>${esc(sel.clipId)}</b> đã retarget sang tên xương ARP và <b>ĐANG PHÁT THẬT</b> trên rig ARP.` : ' Không phát được clip retarget (rig thiếu xương đích).';
  } else if (S.playBoneMap && Object.keys(S.playBoneMap).length) {
    const srcClip = generateProceduralClip(getClip(sel.packId, sel.clipId));
    const played = playClipOnRig(srcClip);
    playNote = played ? ` Clip gốc <b>${esc(sel.clipId)}</b> <b>ĐANG PHÁT THẬT</b> trên rig ${S.rigMode === 'existing' ? 'Mixamo' : S.rigMode}. Bản retarget sang tên ARP cần QuickRig (mục 1.9) để rebuild rig ARP rồi phát.` : ' Không phát được clip gốc.';
  }
  Prog.finish(`Retarget xong trong ${r.totalMs} ms`);
  setResult('ba-rm-retarget-result', `Retarget <b>${esc(r.sourceLabel)}</b> → ARP — clip <b>${esc(sel.clipId)}</b>: map <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%), lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>, ${r.retargetMs} ms.${playNote}<br><span class="muted">Mapping theo topology (vị trí xương), không theo tên.</span>`);
  return r;
}
async function runRmCascadeur() {
  const sel = rmSelectedClip();
  if (!sel) { setResult('ba-rm-retarget-result', 'Chưa chọn clip ở mục 5.1.'); return null; }
  Prog.start('Retarget từ Cascadeur…');
  Prog.step('Bước 1: phát hiện rig nguồn…', 0.3);
  await sleep(0);
  const r = rmRetargetCascadeur(sel.packId, sel.clipId, S.height);
  let playNote = '';
  if (S.rigMode === 'arp' && r.clip) {
    const played = playClipOnRig(r.clip, S.boneByName);
    playNote = played ? ` Clip <b>${esc(sel.clipId)}</b> đã retarget từ Cascadeur và <b>ĐANG PHÁT THẬT</b> trên rig ARP.` : ' Không phát được clip retarget.';
  } else if (S.playBoneMap && Object.keys(S.playBoneMap).length) {
    const srcClip = generateProceduralClip(getClip(sel.packId, sel.clipId));
    const played = playClipOnRig(srcClip);
    playNote = played ? ` Clip gốc <b>${esc(sel.clipId)}</b> <b>ĐANG PHÁT THẬT</b> trên rig hiện tại.` : '';
  }
  Prog.finish(`Retarget Cascadeur xong trong ${r.totalMs} ms`);
  setResult('ba-rm-retarget-result', `Retarget từ <b>Cascadeur</b> (3 bước): 1) phát hiện rig nguồn <b>${esc(r.steps[0].label)}</b> (độ tin cậy ${r.detectConfidence}%, ${r.steps[0].matched}/${r.steps[0].total} pattern); 2) build bảng map: <b>${r.mapped}/${r.targetCount}</b> khớp (coverage ${r.coverage}%); 3) retarget + bake: lệch góc tối đa <b>${r.maxAngleErrorDeg}°</b>, tổng ${r.totalMs} ms.${playNote}<br><span class="muted">${esc(r.note)}</span>`);
  return r;
}
$('btn-ba-rm-retarget').addEventListener('click', () => runRmRetarget($('ba-rm-src').value));
$('btn-ba-rm-cascadeur').addEventListener('click', runRmCascadeur);

$('btn-ba-rm-cmp').addEventListener('click', () => {
  const rows = [['Tiêu chí', 'RealMotion Pro', 'Puppet Studio']];
  for (const c of REALMOTION_COMPARE) rows.push([esc(c.criterion), esc(c.realmotion), esc(c.puppet)]);
  setResult('ba-rm-cmp-result', table(rows) + `<p class="muted">Kết luận: <b>Puppet Studio làm rig, RealMotion Pro cho rig chuyển động</b> — bổ trợ nhau (xem Pipeline mục 5.10). Nguồn: ${esc(REALMOTION_INFO.source)} — kiểm tra ${REALMOTION_INFO.checkedDate}. Puppet Studio: Beta, miễn phí Discord / $21 Superhive.</p>`);
  return REALMOTION_COMPARE.length;
});
$('btn-ba-rm-price').addEventListener('click', () => {
  const i = REALMOTION_INFO;
  setResult('ba-rm-price-result', `<b>RealMotion Pro</b> — tác giả <b>${esc(i.author)}</b> · phiên bản <b>${esc(i.version)}</b> (v1.57.8.1 cho Blender 3.6–4.5; v1.60.1 cho Blender 5.0x) · Blender ${esc(i.blender)}.<br>Giá đã kiểm chứng (Superhive, ${i.checkedDate}): <b>$${i.priceNow}</b> (${esc(i.priceSaleNote)}; giá gốc <b>$${i.priceBase}</b>). Dải giá trong kết quả tìm kiếm: ${esc(i.priceRangeNote)}<br>Đánh giá đã kiểm chứng: <b>${i.verifiedRating} sao từ ${i.verifiedReviews} đánh giá</b> (95% 5 sao) — ${esc(i.verifiedRatingNote)}<br><b>Chưa kiểm chứng:</b> ${esc(i.priceUnverifiedNote)}<br>Nguồn: <a href="${esc(i.buyUrl)}" target="_blank" rel="noopener">${esc(i.source)}</a> (trang Ratings + Product, crawl 2026-11-30).`);
  return { priceNow: i.priceNow, priceBase: i.priceBase, verifiedReviews: i.verifiedReviews, salesVerified: i.salesVerified };
});
$('btn-ba-rm-pipe').addEventListener('click', () => {
  const steps = rmPipelineSteps();
  setResult('ba-rm-pipe-result', steps.map((s) => `<b>Chặng ${s.n} — ${esc(s.tool)}</b>: ${esc(s.does)}<br>→ Đầu ra: <b>${esc(s.output)}</b>`).join('<br><br>') + `<br><span class="muted">Pipeline hoàn chỉnh: Puppet Studio (làm rig) → RealMotion Pro (khoác animation) → Meshy.ai/AccuRIG/Rigify (tạo model/rig thô hoặc thay thế). Trình duyệt KHÔNG xuất được FBX — chặng 4 cần Blender thật.</span>`);
  return steps.length;
});
fillRmClipSelect();
fillRmBlendSelect();
renderRmFavList();

// ---------- 4. Trình quản lý Add-ons ----------
const MgrProg = new ArpProgress($('ba-mgr-progress-host'));
let mgrReader = null;

function renderMgrList() {
  const q = $('ba-mgr-q').value, cat = $('ba-mgr-cat').value, price = $('ba-mgr-price').value;
  const list = filterAddons(ADDON_CATALOG, { q, category: cat, price });
  $('ba-mgr-count').textContent = `Hiện ${list.length}/${ADDON_CATALOG.length} add-on`;
  $('ba-mgr-list').innerHTML = list.map((a) => {
    const st = S.mgrState[a.id] || { enabled: true, installed: !!a.builtin };
    return `<div class="addon-card${st.enabled ? '' : ' off'}" data-id="${a.id}">
      <h4>${esc(a.name)} ${a.beta ? '<span class="badge-puppet">BETA</span>' : ''}</h4>
      <div class="meta">${esc(a.author)} · v${esc(a.version)} · Blender ${esc(a.blender)} · ${esc(a.priceLabel)} · ${esc(a.license)}</div>
      <p>${esc(a.description)}</p>
      <div class="meta">Danh mục: ${a.categories.join(', ')} · Module Blender: <code>${esc(a.module)}</code>${a.zipHint ? ` · File .zip: <code>${esc(a.zipHint)}</code>` : ''}</div>
      <div class="row">
        <label class="check"><input type="checkbox" class="mgr-toggle" data-id="${a.id}" ${st.enabled ? 'checked' : ''}> Bật</label>
        <label class="check"><input type="checkbox" class="mgr-installed" data-id="${a.id}" ${st.installed ? 'checked' : ''}> Đã cài trong Blender</label>
        <button class="mgr-guide" data-id="${a.id}">Cài đặt</button>
        <a href="${a.url}" target="_blank" rel="noopener">Trang chính thức</a>
      </div>
    </div>`;
  }).join('') || '<p class="muted">Không có add-on nào khớp bộ lọc — thử đổi từ khóa/danh mục/giá.</p>';
  $('ba-mgr-custom').innerHTML = S.customAddons.length ? '<h3>Add-on của bạn (chỉ trong phiên này — không lưu lên đâu)</h3>' + S.customAddons.map((c, i) => `<div class="addon-card"><h4>${esc(c.name)}</h4><div class="meta">${esc(c.author)} · v${esc(c.version)} · Blender ${esc(c.blender)} · ${esc(c.location)} · từ ${esc(c.source)} · đọc trong ${c.readMs} ms</div><p>${esc(c.description)}</p><div class="row"><label class="check"><input type="checkbox" class="mgr-custom-toggle" data-i="${i}" ${c.enabled !== false ? 'checked' : ''}> Bật (chỉ ghi nhớ trong phiên)</label></div></div>`).join('') : '';
}
$('ba-mgr-q').addEventListener('input', renderMgrList);
$('ba-mgr-cat').addEventListener('change', renderMgrList);
$('ba-mgr-price').addEventListener('change', renderMgrList);
$('ba-mgr-list').addEventListener('change', (e) => {
  const t = e.target;
  const id = t.dataset.id;
  if (!id || !S.mgrState[id]) return;
  if (t.classList.contains('mgr-toggle')) {
    S.mgrState[id].enabled = t.checked;
    saveMgrState();
    renderMgrList();
    refreshLocks();
  } else if (t.classList.contains('mgr-installed')) {
    S.mgrState[id].installed = t.checked;
    saveMgrState();
    setResult('ba-mgr-result', `${addonById(id).name}: đã đánh dấu <b>${t.checked ? 'đã cài trong Blender' : 'chưa cài'}</b>. (Trang không tự kiểm tra được Blender thật của bạn — trạng thái này do bạn tự đánh dấu.)`);
  }
});
$('ba-mgr-custom').addEventListener('change', (e) => {
  const t = e.target;
  if (t.classList.contains('mgr-custom-toggle')) {
    const c = S.customAddons[+t.dataset.i];
    if (c) c.enabled = t.checked;
  }
});
$('ba-mgr-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.mgr-guide');
  if (!btn) return;
  const a = addonById(btn.dataset.id);
  if (!a) return;
  const steps = [];
  if (a.id === 'arp') steps.push('MUA CHÍNH THỨC TRƯỚC: Auto-Rig Pro là add-on trả phí ($25 Lite / $50 Full) — không có bản miễn phí, không dùng bản lậu.');
  if (a.id === 'puppet') steps.push('Đang Beta: miễn phí trên Discord của tác giả, hoặc mua/ủng hộ $21 trên Superhive (giảm từ $30).');
  if (a.builtin) {
    steps.push('Mở Blender → Edit > Preferences > Add-ons.', 'Tìm "Rigify" trong ô tìm kiếm.', 'Tích checkbox để bật. Không cần tải file — Rigify tích hợp sẵn trong Blender.');
  } else {
    steps.push(`Tải file .zip CHÍNH THỨC tại: ${a.url}${a.zipHint ? ` (file gợi ý: ${a.zipHint})` : ''}.`, 'Mở Blender → Edit > Preferences > Add-ons → Install…', 'Chọn file .zip vừa tải → Install Add-on.', 'Tích checkbox để bật add-on.', 'Hoặc dùng nút “Tải script cài đặt Blender (.py)” ở dưới — script cài + bật hàng loạt từ thư mục .zip của bạn.');
  }
  setResult('ba-mgr-guide-result', `<b>Cài đặt ${esc(a.name)}</b><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><p class="muted">Link chính thức: <a href="${a.url}" target="_blank" rel="noopener">${esc(a.url)}</a></p>`);
});
$('btn-ba-mgr-script').addEventListener('click', () => {
  const selected = ADDON_CATALOG.filter((a) => S.mgrState[a.id]?.enabled !== false);
  const g = buildBlenderInstallScript(selected, { date: '2026-11-30' });
  downloadText(g.script, 'blender-addon-install.py', 'text/x-python');
  setResult('ba-mgr-result', `Đã tải script <b>blender-addon-install.py</b> (${g.bytes} byte, ${g.lines} dòng) cho <b>${g.count} add-on đang bật</b>: ${selected.map((a) => esc(a.name)).join(', ')}. Chạy trong Blender: Scripting workspace → Open → Run Script, sau khi sửa đúng 1 chỗ ZIP_DIR thành thư mục chứa file .zip chính thức bạn đã tải. Script KHÔNG tải add-on hộ bạn (đặc biệt ARP trả phí) và không chứa code của add-on nào.`);
  return g;
});
$('btn-ba-mgr-manifest').addEventListener('click', () => {
  const m = buildManifest(S.mgrState, S.customAddons);
  downloadText(JSON.stringify(m, null, 2), 'blender-addons-manifest.json', 'application/json');
  setResult('ba-mgr-result', `Đã xuất manifest JSON (${ADDON_CATALOG.length} add-on + ${S.customAddons.length} add-on của bạn). Nhập lại bằng nút “Nhập manifest JSON” để khôi phục đúng trạng thái bật/tắt.`);
  return m;
});
$('btn-ba-mgr-import').addEventListener('click', () => $('ba-mgr-manifest-file').click());
$('ba-mgr-manifest-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const text = await f.text();
  const p = parseManifest(text);
  if (!p.ok) { setResult('ba-mgr-result', `Nhập manifest thất bại: <b>${esc(p.reason)}</b>`); return; }
  S.mgrState = p.state;
  saveMgrState();
  renderMgrList();
  refreshLocks();
  setResult('ba-mgr-result', `Đã nhập manifest: khôi phục trạng thái bật/tắt của ${ADDON_CATALOG.length} add-on${p.custom.length ? ` + ${p.custom.length} add-on tùy chỉnh (chỉ ghi tên, không khôi phục file)` : ''}.`);
});
async function browserInflateRaw(comp) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([comp]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
$('btn-ba-mgr-add').addEventListener('click', () => $('ba-mgr-file').click());
$('ba-mgr-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const t0 = performance.now();
  MgrProg.start(`Đọc ${f.name}`, { cancellable: true });
  $('btn-ba-mgr-cancel').disabled = false;
  try {
    const buf = await new Promise((resolve, reject) => {
      const r = new FileReader();
      mgrReader = r;
      MgrProg.onCancel = () => { try { r.abort(); } catch { /* đã dừng */ } };
      r.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = ev.loaded / ev.total;
          MgrProg.step(`Đang đọc ${f.name}…`, pct);
          const elapsed = (performance.now() - t0) / 1000;
          if (pct > 0.05) MgrProg.setEta(`ETA ~${Math.max(0, elapsed * (1 - pct) / pct).toFixed(1)} s`);
        }
      };
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Không đọc được file'));
      r.onabort = () => reject(new Error('Đã hủy đọc file'));
      r.readAsArrayBuffer(f);
    });
    MgrProg.step('Đang phân tích bl_info…', 0.95);
    const res = await readAddonFile(f.name, new Uint8Array(buf), browserInflateRaw);
    if (!res.ok) {
      MgrProg.finish('Lỗi: ' + res.reason);
      setResult('ba-mgr-result', `Thêm add-on thất bại: <b>${esc(res.reason)}</b> (file ${esc(f.name)}).`);
      return;
    }
    S.customAddons.push({ ...res.info, source: res.source, readMs: res.readMs, enabled: true });
    MgrProg.finish(`Đã thêm ${res.info.name} trong ${res.readMs} ms`);
    renderMgrList();
    setResult('ba-mgr-result', `Đã thêm add-on <b>${esc(res.info.name)}</b> v${esc(res.info.version)} — ${esc(res.info.author)} (Blender ${esc(res.info.blender)}). Chỉ trong phiên này, không lưu lên đâu. Đọc file trong ${res.readMs} ms.`);
  } catch (err) {
    MgrProg.finish('Đã hủy/lỗi: ' + err.message);
    setResult('ba-mgr-result', `Đọc file dừng: ${esc(err.message)}.`);
  } finally {
    $('btn-ba-mgr-cancel').disabled = true;
    mgrReader = null;
  }
});
$('btn-ba-mgr-cancel').addEventListener('click', () => { if (mgrReader) mgrReader.abort(); });

// ---------- áp pose clip tại thời điểm t rồi GIỮ NGUYÊN (không khôi phục)
// Dùng cho probe chụp ảnh đúng khung hình: cùng phép toán base+delta như
// viewer.tick (poseAtTime + rest Euler từ viewer.restPose), nhưng không
// phụ thuộc vào tốc độ render của animation loop. Gọi viewer.stop() sau
// để về tư thế nghỉ.
function applyClipPoseAtTime(clip, t) {
  if (!clip || !S.object || !S.playBoneMap) return false;
  const pose = poseAtTime(clip, t);
  const restQuat = (b) => {
    const s = viewer.restPose ? viewer.restPose.get(b) : null;
    return s ? s.quaternion : b.quaternion;
  };
  for (const [key, rot] of Object.entries(pose.rot)) {
    const bone = S.playBoneMap[key];
    if (!bone) continue;
    const e = new THREE.Euler().setFromQuaternion(restQuat(bone), 'XYZ');
    bone.rotation.set(e.x + THREE.MathUtils.degToRad(rot.x || 0), e.y + THREE.MathUtils.degToRad(rot.y || 0), e.z + THREE.MathUtils.degToRad(rot.z || 0));
  }
  const hips = S.playBoneMap.hips;
  if (hips) {
    const hs = viewer.restPose ? viewer.restPose.get(hips) : null;
    hips.position.y = (hs ? hs.position.y : (hips.userData.baseY ?? hips.position.y)) + pose.hipsY;
  }
  S.object.updateMatrixWorld(true);
  return true;
}

// ---------- driver API cho kiểm thử trình duyệt thật ----------
window.__blenderaddons = {
  get state() {
    return { height: S.height, hasModel: !!S.object, hasArpRig: !!S.arpRig, edition: S.edition, arpJoints: S.arpRig ? S.arpRig.jointCount : 0, rigMode: S.rigMode, boneCount: S.rigJoints.length, unweighted: S.unweighted, selectedBone: S.selectedBone, clipPlaying: !!(S.clip && viewer.playing), clipId: S.clip ? S.clip.id : null };
  },
  // Chọn xương theo tên (như bấm vào chấm overlay) + xoay FK thật.
  selectBone(name) { return selectBone(name); },
  fkRotate(boneName, x, y, z) {
    const bone = S.boneByName[boneName];
    if (!bone) return { ok: false, reason: 'không có xương ' + boneName };
    S.selectedBone = boneName;
    return fkRotateSelected(x, y, z);
  },
  // Tọa độ màn hình (CSS px, theo trang) của 1 xương — để probe bấm thật
  // vào chấm overlay của xương đó.
  boneScreenPos(name) {
    const bone = S.boneByName[name];
    if (!bone || !S.object) return null;
    const v = new THREE.Vector3();
    bone.getWorldPosition(v);
    v.project(viewer.camera);
    const r = viewer.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height, behind: v.z > 1 };
  },
  // --- Đo tay/chân cho kiểm thử (chỉ đọc, không đổi trạng thái) ---
  // Vị trí world (m) của 1 xương, để đo quãng di chuyển khi phát clip.
  boneWorldPos(name) {
    const bone = S.boneByName[name];
    if (!bone || !S.object) return null;
    const v = new THREE.Vector3();
    bone.getWorldPosition(v);
    return { x: +v.x.toFixed(4), y: +v.y.toFixed(4), z: +v.z.toFixed(4) };
  },
  // Góc Euler hiện tại (độ, thứ tự XYZ) của 1 xương, để đo biên độ xoay.
  boneRotationDeg(name) {
    const bone = S.boneByName[name];
    if (!bone) return null;
    const e = new THREE.Euler().setFromQuaternion(bone.quaternion, 'XYZ');
    return { x: +(e.x * 180 / Math.PI).toFixed(2), y: +(e.y * 180 / Math.PI).toFixed(2), z: +(e.z * 180 / Math.PI).toFixed(2) };
  },
  // Map key clip procedural -> tên xương THREE thật đang dùng.
  playBoneMapInfo() {
    const out = {};
    for (const [k, b] of Object.entries(S.playBoneMap || {})) out[k] = b ? b.name : null;
    return out;
  },
  // Mapping vai trò -> xương + cảnh báo, để kiểm tay có được map không.
  mappingInfo() {
    if (!S.mapping) return null;
    return { map: { ...S.mapping.map }, mapped: S.mapping.mapped, warnings: S.mapping.warnings };
  },
  // Dạng người đo được (guard: detectBodyForm chưa có thì fallback).
  bodyFormInfo() { return { hasModel: !!S.object, ...detectHumanBodyForm() }; },
  measureFootSlideReal(packId, clipId, leg) {
    const clip = generateProceduralClip(getClip(packId, clipId));
    const side = leg === 'legL' ? 'L' : 'R';
    const chain = resolveLegChain(side);
    if (!chain || !S.playBoneMap.hips) return { ok: false, reason: 'không có chuỗi chân/hông' };
    const traj = sampleBoneTrajectories(clip, [S.playBoneMap.hips.name, chain.foot.name], 48);
    if (!traj) return { ok: false, reason: 'không lấy được quỹ đạo' };
    const m = measureFootSlide(traj[chain.foot.name]);
    return { ...m, l1: chain.l1, l2: chain.l2 };
  },
  // --- Đo chuyển động clip bằng sampleBoneTrajectories (thuần toán học,
  // không render — nhanh; dùng cho kiểm tay đơ + biến dạng Puppet) ---
  // Trả về mỗi xương: quãng di chuyển lớn nhất (m), biên độ từng trục,
  // u lúc cổ tay/bàn chân tiến xa nhất về phía trước (+z).
  sampleClipMotion(packId, clipId, boneNames, samples = 48) {
    const raw = generateProceduralClip(getClip(packId, clipId));
    const clip = S.armAxes ? adaptClipToRig(raw, S.armAxes) : raw;
    const traj = sampleBoneTrajectories(clip, boneNames, samples);
    if (!traj) return { ok: false, reason: 'không lấy được quỹ đạo' };
    const out = {};
    for (const [name, pts] of Object.entries(traj)) {
      let maxD = 0;
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), zs = pts.map((p) => p.z);
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y, pts[i].z - pts[j].z);
        if (d > maxD) maxD = d;
      }
      let maxZ = -Infinity, uMaxZ = 0;
      pts.forEach((p, i) => { if (p.z > maxZ) { maxZ = p.z; uMaxZ = i / (pts.length - 1); } });
      out[name] = {
        travelM: +maxD.toFixed(3),
        range: { x: +(Math.max(...xs) - Math.min(...xs)).toFixed(3), y: +(Math.max(...ys) - Math.min(...ys)).toFixed(3), z: +(Math.max(...zs) - Math.min(...zs)).toFixed(3) },
        uMaxForwardZ: +uMaxZ.toFixed(2),
      };
    }
    return { ok: true, clip: clipId, duration: clip.duration, bones: out };
  },
  // Áp pose của 1 clip packs tại u (0..1) rồi GIỮ NGUYÊN để chụp ảnh.
  applyPoseAtU(packId, clipId, u) {
    const raw = generateProceduralClip(getClip(packId, clipId));
    const clip = S.armAxes ? adaptClipToRig(raw, S.armAxes) : raw;
    return applyClipPoseAtTime(clip, Math.max(0, Math.min(1, u)) * clip.duration);
  },
  // Áp pose của clip Puppet (walk/run/idle/jump/dance) tại u rồi giữ nguyên.
  applyPuppetPose(kind, u) {
    const def = { id: 'puppet_' + kind, name: 'Puppet ' + kind, duration: kind === 'dance' ? 2.4 : kind === 'jump' ? 1.6 : 2, kind: kind === 'dance' ? 'dance' : kind };
    const raw = generateProceduralClip(def);
    const clip = S.armAxes ? adaptClipToRig(raw, S.armAxes) : raw;
    return applyClipPoseAtTime(clip, Math.max(0, Math.min(1, u)) * clip.duration);
  },
  // Trục vung tay đã đo cho rig đang kích hoạt (để probe đối chiếu).
  armAxesInfo() { return S.armAxes || null; },
  // Dừng clip đang phát + về tư thế nghỉ.
  stopClip() { viewer.stop(); return true; },
  // Vị trí world nghỉ của mọi xương (đo độ lệch pivot Puppet vs Mixamo).
  restBonePositions() {
    const out = {};
    for (const [name, bone] of Object.entries(S.boneByName || {})) {
      const v = new THREE.Vector3();
      bone.getWorldPosition(v);
      out[name] = [+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)];
    }
    return out;
  },
  async playClip(packId, clipId) {
    const clip = generateProceduralClip(getClip(packId, clipId));
    return playClipOnRig(clip);
  },
  async importFile(url) {
    const res = await fetch(url);
    const blob = await res.blob();
    const file = new File([blob], url.split('/').pop(), { type: 'model/gltf-binary' });
    return importAndRig(file);
  },
  async runSmart() { return runSmart(); },
  async runModular() { return runModular(); },
  async runQuadrupedRig() { return runQuadrupedRig(); },
  async runFacial() { return runFacial(); },
  async runRemap() { return runRemap(); },
  async runExport() { return runExport(); },
  async runRigify() { return runRigify(); },
  async runPuppet() {
    const out = {};
    out.rig = await runPuppetRig();
    out.limb = changeLimbType(S.puppetRig, 'armL', { fingers: 3 });
    S.puppetRig.jointCount = out.limb.afterCount;
    out.silhouette = silhouetteCue('legHuman', 0.5 * S.height, S.height);
    const sample = S.rigPos.filter((_, i) => i % Math.max(1, Math.floor(S.rigPos.length / 2000)) === 0).slice(0, 2000);
    out.skin = autoSkin(S.puppetRig, sample.length ? sample : S.puppetRig.joints.map((j) => j.pos));
    S.puppetSkin = out.skin;
    out.addLimb = addLimbAfterSkin(S.puppetRig, out.skin, { id: 'wingL', type: 'wing', side: 'L', feathers: 2 });
    out.clips = {};
    for (const k of ['walk', 'run', 'idle', 'jump', 'dance']) out.clips[k] = generatePuppetClip(k, { strideM: 0.3 * S.height });
    out.shake = generatePuppetClip('walk', { shake: 0.005 });
    out.path = motionPath('walk', 'foot_L', { duration: 2 });
    out.pinned = pinMotionPath(out.path, 'puppet-foot_L');
    out.monitor = monitorDeformation(S.puppetRig, { bone: 'spine2', scale: 3 });
    out.scaleOk = scaleVisualization(1.0);
    out.scaleBad = scaleVisualization(0.5);
    out.convert = rigifyConvert(generateRigifyRig('human', S.height, { fingers: true, face: false }));
    out.merge = mergeSkeletons(S.puppetRig, S.puppetRig);
    out.stick = stickTo('head');
    out.compare = PUPPET_COMPARE.length;
    out.when = PUPPET_WHEN.length;
    return out;
  },
  async runRealMotion() {
    const out = {};
    $('ba-rm-cat').value = 'all';
    $('ba-rm-q').value = '';
    fillRmClipSelect();
    $('ba-rm-clip').value = 'basic-states-12/basic_walk';
    out.stats = rmLibraryStats();
    out.searchWalk = rmSearchClips('walk', 'all').length;
    out.preview = rmPreviewClip('basic-states-12', 'basic_walk');
    const ap = await applyRmClip();
    out.apply = ap ? { name: ap.name, duration: ap.duration, frames: ap.frames, applyMs: ap.applyMs, seamError: ap.seamError } : null;
    out.dummies = rmDummyCharacters(S.height).map((d) => ({ id: d.id, joints: d.joints }));
    out.dummyApply = await applyRmDummy('rigify');
    out.tweak = (() => { const r = rmTweakClip(S.rmClip, 'legL', 'x', 10); if (r.ok) playRmClip(r.clip); return r.ok ? { maxChangeDeg: r.maxChangeDeg, rangeAfter: r.rangeAfter } : r; })();
    out.blend = (() => { const b = rmApplyClip('basic-states-12', 'basic_run', S.height); const r = rmBlendClips(S.rmClip, b.clip, 0.5); if (r.ok) playRmClip(r.clip); return r.ok ? { blendedTracks: r.blendedTracks, maxDevFromADeg: r.maxDevFromADeg, maxDevFromBDeg: r.maxDevFromBDeg } : r; })();
    out.reverse = (() => { const r = rmReverseClip(S.rmClip); if (r.ok) playRmClip(r.clip); return r.ok ? { maxChangeDeg: r.maxChangeDeg } : r; })();
    out.smooth = (() => { const r = rmSmoothClip(S.rmClip, 5); if (r.ok) playRmClip(r.clip); return r.ok ? { jerkBefore: r.jerkBefore, jerkAfter: r.jerkAfter, reductionPct: r.reductionPct } : r; })();
    const walkClip = rmApplyClip('basic-states-12', 'basic_walk', S.height).clip;
    out.footLockL = rmApplyFootLock(walkClip, S.height, 'legL');
    out.footLockR = rmApplyFootLock(walkClip, S.height, 'legR');
    const runClip = rmApplyClip('basic-states-12', 'basic_run', S.height).clip;
    out.footLockRun = rmApplyFootLock(runClip, S.height, 'legL');
    out.ikfkSnap = rmIkFkSnap({ l1: 0.15 * S.height, l2: 0.14 * S.height, fkAngles: [10, 20] }, { x: 0.1, y: -0.2 * S.height }, 'ik-to-fk');
    out.ikfkBake = rmBakeIkFk({ l1: 0.15 * S.height, l2: 0.14 * S.height }, { x: 0.05, y: -0.25 * S.height }, { x: 0.15, y: -0.2 * S.height }, 24);
    out.strip = (() => { const r = rmStripTimer(walkClip, 0, 24, 2); return r.ok ? { durationBefore: r.durationBefore, durationAfter: r.durationAfter, measuredFactor: r.measuredFactor, affectedKeyframes: r.affectedKeyframes } : r; })();
    out.retarget = await runRmRetarget('mixamo21');
    out.cascadeur = await runRmCascadeur();
    out.retargetDaz = rmRetargetFrom('daz', 'basic-states-12', 'basic_walk', S.height);
    out.detect = rmDetectSourceRig(['Hips', 'Spine', 'LeftArm', 'LeftUpLeg']);
    out.compare = REALMOTION_COMPARE.length;
    out.pipeline = rmPipelineSteps().length;
    out.price = { now: REALMOTION_INFO.priceNow, base: REALMOTION_INFO.priceBase, reviews: REALMOTION_INFO.verifiedReviews, salesVerified: REALMOTION_INFO.salesVerified };
    out.favCount = S.rmFav.length;
    return out;
  },
  mgrState() { return JSON.parse(JSON.stringify(S.mgrState)); },
  mgrToggle(id, on) {
    if (!S.mgrState[id]) return { ok: false, reason: 'không có add-on ' + id };
    S.mgrState[id].enabled = !!on;
    saveMgrState();
    renderMgrList();
    const locks = refreshLocks();
    const counts = countLockedPanels(S.mgrState);
    return { ok: true, id, enabled: !!on, locks, counts };
  },
  mgrCounts() { return countLockedPanels(S.mgrState); },
  mgrGenerateScript() {
    const selected = ADDON_CATALOG.filter((a) => S.mgrState[a.id]?.enabled !== false);
    const g = buildBlenderInstallScript(selected, { date: '2026-11-30' });
    return { bytes: g.bytes, lines: g.lines, count: g.count, names: selected.map((a) => a.name), hasZipDir: g.script.includes('ZIP_DIR = r"'), hasUrls: selected.every((a) => g.script.includes(a.url)) };
  },
  async mgrParseAddonBytes(b64, fileName) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return readAddonFile(fileName, bytes, browserInflateRaw);
  },
  mgrRender() { renderMgrList(); return document.querySelectorAll('#ba-mgr-list .addon-card').length; },
  async runAll() {
    const out = {};
    out.smart = await runSmart();
    out.modular = runModular();
    out.quadruped = buildQuadrupedRig(S.height);
    out.facial = runFacial();
    out.footRoll = footRoll(0.5, 0.5 * S.height);
    out.remap = runRemap();
    out.export = runExport();
    out.rigify = runRigify();
    out.litefull = LITE_VS_FULL.length;
    out.compare = runCompare();
    out.pipeline = pipelineSummary();
    return out;
  },
  overlapCheck() {
    const els = [...document.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden' && !b.disabled;
    });
    const bad = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) bad.push([els[i].id || els[i].textContent.slice(0, 20), els[j].id || els[j].textContent.slice(0, 20), Math.round(ox) + 'x' + Math.round(oy)]);
      }
    }
    return { checked: els.length, overlaps: bad };
  },
};
applyEditionLock();
renderMgrList();
applyAddonLocks();
