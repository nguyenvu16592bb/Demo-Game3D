// test-quadruped-rig.js — Profile thú 4 chân (js/quadruped-rig.js) +
// mapping mở rộng (js/mapping.js): thú 4 chân, alias rig người mọi nguồn
// (Mixamo 21/41, Standard 64, ARP, Rigify/Blender, UniRig 34/46 topology),
// quái 2 chân (+ đuôi), quái dạng khác (data-driven, test tổng hợp).
// File thật (read-only): soidown mesh-only + rigged, nv2/nv3, boss1/monster2
// (gốc + rig 46 xương), thandieu-Mixamo.fbx (41 xương), XBot/mixamo-2013.
// Run: node test/test-quadruped-rig.js (viết test/test-quadruped-rig.json).
// Lưu ý: boss1/monster2 là NGƯỜI lùn (user đính chính 2026-11-30) — test
// assert chúng KHÔNG phải thú 4 chân; thú chỉ test bằng soidown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  detectQuadruped, detectTail, measureLegClusters, buildQuadrupedRig,
  quadrupedSkinWeights, quadrupedRoleMap, registerQuadrupedProfile,
  QUADRUPED_JOINTS, zUpToYUp,
} from '../js/quadruped-rig.js';
import {
  ROLES, autoMap, autoMapWithFallbacks, autoMapQuadruped, autoMapByTopology,
  autoMapMonster, autoMapForm, setFormRoleRegistry, getFormRoles,
  QUAD_ROLES, MONSTER_ROLES, FORM_ROLE_TABLES, CREATURE_FORMS,
} from '../js/mapping.js';
import { PROFILES } from '../js/rig.js';
import { ARP_NAME_MAP } from '../js/arp-smart.js';
import { RIGIFY_METARIGS } from '../js/arp-rigify.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HOME;
const NV = path.join(HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-quadruped-rig.json');
let pass = 0, fail = 0, skipped = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = { ok: !!cond, detail: String(detail).slice(0, 400) };
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function skip(name, detail = '') {
  skipped++;
  results[name] = { ok: null, detail: 'SKIPPED: ' + detail };
  console.log(`SKIP  ${name} — ${detail}`);
}

// ---------- load GLB mesh (Y-up world qua nodeWorlds) ----------
function loadMesh(filePath) {
  const g = parseGLB(filePath);
  const worlds = nodeWorlds(g);
  const pts = [];
  for (let ni = 0; ni < g.json.nodes.length; ni++) {
    const n = g.json.nodes[ni];
    if (n.mesh === undefined) continue;
    for (const pr of g.json.meshes[n.mesh].primitives) {
      const pos = readAccessor(g, pr.attributes.POSITION);
      for (let i = 0; i < pos.count; i++) {
        pts.push(applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      }
    }
  }
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const q of pts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], q[k]); mx[k] = Math.max(mx[k], q[k]); }
  return { bbox: { min: mn, max: mx }, positions: pts };
}
// Skin joints + cây xương từ GLB đã rig (Y-up world).
function loadBones(filePath) {
  const g = parseGLB(filePath);
  const worlds = nodeWorlds(g);
  const skin = g.json.skins[0];
  const parent = {};
  g.json.nodes.forEach((n, i) => { for (const c of n.children || []) parent[c] = i; });
  const pos = {};
  for (const ji of skin.joints) pos[g.json.nodes[ji].name] = applyMat(worlds[ji], [0, 0, 0]);
  return skin.joints.map((i) => {
    const n = g.json.nodes[i];
    const pi = parent[i];
    return { name: n.name, parent: (pi !== undefined && skin.joints.includes(pi)) ? g.json.nodes[pi].name : null, position: pos[n.name] };
  });
}
// Tên xương FBX đúng như trình duyệt thấy (FBXLoader three r160).
// Cần three ở ~/workspace/basicrig-human-test/node_modules (bản dùng chung
// cho probe trình duyệt); không có thì SKIP các check FBX (không FAIL).
let FBXLoader = null;
try {
  globalThis.window = globalThis;
  const el = () => ({ getContext: () => null, style: {}, addEventListener() {}, removeEventListener() {}, width: 0, height: 0 });
  globalThis.document = { createElement: el, createElementNS: el };
  globalThis.Image = class { constructor() { this.addEventListener = () => {}; } };
  ({ FBXLoader } = await import(path.join(HOME, 'workspace/basicrig-human-test/node_modules/three/examples/jsm/loaders/FBXLoader.js')));
} catch (e) {
  console.log('SKIP FBXLoader unavailable: ' + e.message);
}
function fbxBoneNames(filePath) {
  if (!FBXLoader) return null;
  const buf = fs.readFileSync(filePath);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), filePath);
  const bones = [];
  obj.traverse((o) => { if (o.isBone) bones.push(o.name); });
  return bones;
}

const SOIDOWN_MESH = path.join(HOME, 'workspace/user/files/tripo_convert_soidown.glb');
const SOIDOWN_RIGGED = path.join(NV, 'soidown_NeckFix_v3_Rigged.glb');
const NV2 = path.join(NV, 'nhanvat2_NeckFix.glb');
const NV2_RIGGED = path.join(NV, 'nhanvat2_Rigged.glb');
const NV2_V3 = path.join(NV, 'nv2_NeckFix_v3_Rigged.glb');
const BOSS1 = path.join(HOME, 'workspace/monster-import-test/boss1_original.glb');
const MONSTER2 = path.join(HOME, 'workspace/monster-import-test/monster2_original.glb');
const BOSS1_RIGGED = path.join(HOME, 'workspace/UniRig/results/boss_monster_run/boss1_2048_rigged.glb');
const MONSTER2_RIGGED = path.join(HOME, 'workspace/UniRig/results/boss_monster_run/monster2_2048_rigged.glb');
const NV2_UNIRIG34 = path.join(HOME, 'workspace/UniRig/results/mixamo_new_run/nhanvat2_1_mixamo_202228_rigged.glb');
const MIXAMO41_FBX = path.join(HOME, 'workspace/3D-Model/models/thandieu/thandieu-Mixamo.fbx');
const MIXAMO65_FBX = path.join(HOME, 'workspace/3D-Model/docs/m2m-v10/mixamo-2013-rigged.fbx');

// ================= A. detectQuadruped =================
const soidown = loadMesh(SOIDOWN_MESH);
const detSoi = detectQuadruped(soidown);
check('detect: soidown là thú 4 chân', detSoi.isQuadruped, JSON.stringify(detSoi));
check('detect: soidown score >= 0.55', detSoi.score >= 0.55, 'score=' + detSoi.score);
check('detect: soidown ratio ~1.23', Math.abs(detSoi.ratio - 1.23) < 0.05, 'ratio=' + detSoi.ratio);
check('detect: soidown 4/4 cụm chân', detSoi.legQuadrants === 4, 'quads=' + detSoi.legQuadrants);
check('detect: soidown đầu ở +z', detSoi.forwardAxis === 'z' && detSoi.headSign === 1, detSoi.forwardAxis + detSoi.headSign);
const detSoiRigged = detectQuadruped(loadMesh(SOIDOWN_RIGGED));
check('detect: soidown đã rig vẫn là thú', detSoiRigged.isQuadruped && Math.abs(detSoiRigged.ratio - 1.23) < 0.05, 'ratio=' + detSoiRigged.ratio);
const detNv2 = detectQuadruped(loadMesh(NV2));
check('detect: nv2 người KHÔNG phải thú', !detNv2.isQuadruped, 'ratio=' + detNv2.ratio + ' score=' + detNv2.score);
const detBoss1 = detectQuadruped(loadMesh(BOSS1));
check('detect: boss1 (người lùn) KHÔNG phải thú', !detBoss1.isQuadruped, 'ratio=' + detBoss1.ratio + ' L/H=' + detBoss1.ratio);
const detMon2 = detectQuadruped(loadMesh(MONSTER2));
check('detect: monster2 (người lùn) KHÔNG phải thú', !detMon2.isQuadruped, 'ratio=' + detMon2.ratio);
check('detect: không bbox -> false, score 0', detectQuadruped(null).isQuadruped === false && detectQuadruped(null).score === 0);
check('zUpToYUp: [1,2,3] -> [1,3,-2]', JSON.stringify(zUpToYUp([1, 2, 3])) === '[1,3,-2]');

// ================= B. detectTail =================
const tailSoi = detectTail(soidown, detSoi);
check('tail: soidown CÓ đuôi đo được', tailSoi.present && tailSoi.tailLen > 0.12, JSON.stringify(tailSoi));
check('tail: nv2 KHÔNG đuôi', !detectTail(loadMesh(NV2), detNv2).present, 'tailLen=' + detectTail(loadMesh(NV2), detNv2).tailLen);
check('tail: boss1 KHÔNG đuôi (cape/giáp không tính)', !detectTail(loadMesh(BOSS1), detBoss1).present, 'tailLen=' + detectTail(loadMesh(BOSS1), detBoss1).tailLen);
check('tail: monster2 KHÔNG đuôi', !detectTail(loadMesh(MONSTER2), detMon2).present, 'tailLen=' + detectTail(loadMesh(MONSTER2), detMon2).tailLen);
check('tail: không positions -> absent + lý do', detectTail({ bbox: soidown.bbox }).present === false);

// ================= C. measureLegClusters =================
const cl = measureLegClusters(soidown, detSoi);
check('legs: đo được 4 cụm chân soidown', !!cl && !!cl.FL && !!cl.FR && !!cl.HL && !!cl.HR, JSON.stringify(cl));
if (cl) {
  check('legs: chân trước z>0, chân sau z<0', cl.FL.z > 0 && cl.FR.z > 0 && cl.HL.z < 0 && cl.HR.z < 0, `FL.z=${cl.FL.z} HL.z=${cl.HL.z}`);
  check('legs: chân trái x>0 (left = up x forward, trước +z)', cl.FL.x > 0 && cl.HL.x > 0 && cl.FR.x < 0 && cl.HR.x < 0, `FL.x=${cl.FL.x} FR.x=${cl.FR.x}`);
  check('legs: x cụm ≈ ±0.11 m', Math.abs(Math.abs(cl.FL.x) - 0.11) < 0.03 && Math.abs(Math.abs(cl.FR.x) - 0.11) < 0.03, `FL.x=${cl.FL.x}`);
}
check('legs: không positions -> null', measureLegClusters({ bbox: soidown.bbox }) === null);

// ================= D. buildQuadrupedRig =================
const rig = buildQuadrupedRig(soidown);
check('build: soidown 26 khớp (có đuôi)', rig.jointCount === 26, 'joints=' + rig.jointCount);
check('build: hasTail true, 0 warning', rig.hasTail === true && rig.warnings.length === 0, JSON.stringify(rig.warnings));
const byName = new Map(rig.joints.map((j) => [j.name, j]));
const spineYs = ['Pelvis', 'Spine01', 'Spine02', 'Chest'].map((n) => byName.get(n).position[1]);
check('build: cột sống NGANG (y chậu/lưng/ngực bằng nhau)', Math.max(...spineYs) - Math.min(...spineYs) < 1e-9, 'ys=' + spineYs.join(','));
const pawYs = ['FrontPaw_L', 'FrontPaw_R', 'HindPaw_L', 'HindPaw_R'].map((n) => byName.get(n).position[1]);
check('build: 4 bàn chân chạm đất (y ≈ 0.024)', pawYs.every((y) => y > 0 && y < 0.05), 'pawYs=' + pawYs.join(','));
check('build: đầu phía trước ngực (z đầu > z ngực)', byName.get('Head').position[2] > byName.get('Chest').position[2], `head.z=${byName.get('Head').position[2]} chest.z=${byName.get('Chest').position[2]}`);
check('build: đầu cao ≈ 0.71 m (đo thật 0.71)', Math.abs(byName.get('Head').position[1] - 0.71) < 0.03, 'head.y=' + byName.get('Head').position[1]);
check('build: chân trước z ≈ +0.21, sau z ≈ -0.21 (cụm đo được)',
  Math.abs(byName.get('FrontPaw_L').position[2] - 0.21) < 0.02 && Math.abs(byName.get('HindPaw_L').position[2] + 0.21) < 0.02,
  `front.z=${byName.get('FrontPaw_L').position[2]} hind.z=${byName.get('HindPaw_L').position[2]}`);
const parentsOk = rig.joints.every((j) => j.parent === null || byName.has(j.parent));
const singleRoot = rig.joints.filter((j) => j.parent === null).length === 1;
const finiteOk = rig.joints.every((j) => j.position.every(Number.isFinite));
check('build: cây cha/con 1 gốc, không NaN', parentsOk && singleRoot && finiteOk);
const rigDims = buildQuadrupedRig({ height: 0.6, length: 1.0, width: 0.3 });
check('build: chỉ kích thước -> 23 khớp (không đuôi, không positions)', rigDims.jointCount === 23 && rigDims.hasTail === false, 'joints=' + rigDims.jointCount);
const rigNoPos = buildQuadrupedRig({ bbox: soidown.bbox });
check('build: bbox không positions -> 23 khớp + cảnh báo đuôi/cụm', rigNoPos.jointCount === 23 && rigNoPos.warnings.length >= 2, rigNoPos.warnings.join(' | '));
const rigScaled = buildQuadrupedRig({ height: 1.2, length: 2.0, width: 0.6 });
check('build: tỉ lệ không đổi khi scale gấp đôi (chân 0.03H)', Math.abs(byName.get('FrontPaw_L').position[1] / 0.813 - rigScaled.joints.find((j) => j.name === 'FrontPaw_L').position[1] / 1.2) < 1e-4);
check('build: thiếu mesh -> throw', (() => { try { buildQuadrupedRig(null); return false; } catch { return true; } })());
check('roleMap: thú -> 21/23 vai trò người (ngón chân null)', (() => {
  const m = quadrupedRoleMap();
  const nonNull = Object.values(m).filter(Boolean).length;
  return nonNull === 21 && m.toeL === null && m.toeR === null && m.handL === 'FrontPaw_L';
})());

// ================= E. skin weights =================
const sw = quadrupedSkinWeights([[0, 0.5, 0.2], [0.11, 0.05, 0.21], [-0.11, 0.05, -0.21], [0, 0.71, 0.38]], rig.joints);
check('skin: 0 đỉnh chưa gán, maxDev ~0', sw.unweighted === 0 && sw.maxDev < 1e-9, `unweighted=${sw.unweighted} maxDev=${sw.maxDev}`);
check('skin: mỗi đỉnh 2 xương, tổng trọng số = 1', sw.weights.every((w) => w.length === 2 && Math.abs(w[0].w + w[1].w - 1) < 1e-9));
check('skin: đỉnh bàn chân trước gán xương chân trước', sw.weights[1][0].bone === rig.joints.findIndex((j) => j.name === 'FrontLower_L') || sw.weights[1][0].bone === rig.joints.findIndex((j) => j.name === 'FrontPaw_L'), 'bone=' + sw.weights[1][0].bone);

// ================= F. registerBodyForm hook =================
check('hook: chưa có registerBodyForm -> registered false', registerQuadrupedProfile().registered === false);
globalThis.registerBodyForm = (p) => { globalThis.__quadHookGot = p.id; };
const regOk = registerQuadrupedProfile();
check('hook: có hook -> đăng ký được profile quadruped', regOk.registered === true && globalThis.__quadHookGot === 'quadruped', JSON.stringify(regOk));
delete globalThis.registerBodyForm;
delete globalThis.__quadHookGot;

// ================= G. mapping người: mọi nguồn rig =================
const std64 = PROFILES.standard64.bones;
check('human: Standard 64 strict 23/23', autoMap(std64).mapped === 23, autoMap(std64).summary);
const arpNames = Object.values(ARP_NAME_MAP);
check('human: ARP strict 23/23', autoMap(arpNames).mapped === 23, autoMap(arpNames).summary);
const rigifyNames = RIGIFY_METARIGS.human.bones.map((b) => b[0]);
check('human: Rigify/Blender strict 23/23', autoMap(rigifyNames).mapped === 23, autoMap(rigifyNames).summary);
const nv2v3 = loadBones(NV2_V3).map((b) => b.name);
check('human: nv2 v3 (Mixamo 21, có Chest) strict 21/23', autoMap(nv2v3).mapped === 21, autoMap(nv2v3).summary);
check('human: nv2 v3 fallbacks 23/23 (2 shared)', (() => {
  const m = autoMapWithFallbacks(nv2v3);
  return m.mapped === 23 && Object.keys(m.shared).length === 2;
})(), JSON.stringify(autoMapWithFallbacks(nv2v3).shared));
const nv2r = loadBones(NV2_RIGGED).map((b) => b.name);
check('human: nhanvat2_Rigged (Mixamo 21, Spine+Spine1) strict 19/23', autoMap(nv2r).mapped === 19, autoMap(nv2r).summary);
check('human: nhanvat2_Rigged fallbacks 23/23', autoMapWithFallbacks(nv2r).mapped === 23, autoMapWithFallbacks(nv2r).summary);
const MIXAMO21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const m21 = autoMap(MIXAMO21);
check('regression: autoMap Mixamo 21 vẫn 19/23 + 2 High (Spine ambiguous, Chest missing)',
  m21.mapped === 19 && m21.warnings.filter((w) => w.level === 'High').length === 2, m21.summary);
// FBX: Mixamo 41 (thandieu) + Mixamo 65 (2013, tên Modelmixamorig)
const m41 = fbxBoneNames(MIXAMO41_FBX);
if (m41) {
  check('human: Mixamo 41 (thandieu FBX) 41 xương', m41.length === 41, 'n=' + m41.length);
  check('human: Mixamo 41 strict 20/23', autoMap(m41).mapped === 20, autoMap(m41).summary);
  check('human: Mixamo 41 fallbacks 23/23 (3 shared)', (() => {
    const m = autoMapWithFallbacks(m41);
    return m.mapped === 23 && Object.keys(m.shared).length === 3;
  })(), JSON.stringify(autoMapWithFallbacks(m41).shared));
} else skip('human: Mixamo 41 FBX', 'FBXLoader không có');
const m65 = fbxBoneNames(MIXAMO65_FBX);
if (m65) {
  check('human: Mixamo 65 (2013 FBX, tên Modelmixamorig) 65 xương', m65.length === 65, 'n=' + m65.length);
  check('human: Mixamo 65 strict 20/23 (Model prefix đã lột)', autoMap(m65).mapped === 20, autoMap(m65).summary);
  check('human: Mixamo 65 fallbacks 23/23', autoMapWithFallbacks(m65).mapped === 23, autoMapWithFallbacks(m65).summary);
} else skip('human: Mixamo 65 FBX', 'FBXLoader không có');

// ================= H. topology: UniRig bone_0..N =================
const bossBones = loadBones(BOSS1_RIGGED);
const topoBoss = autoMapByTopology(bossBones);
check('topology: boss1 UniRig 46 -> 23/23', topoBoss.mapped === 23, topoBoss.summary);
check('topology: boss1 upperChest shared -> chest (bone_3)', topoBoss.shared.upperChest === 'bone_3', JSON.stringify(topoBoss.shared));
check('topology: boss1 vai/khuỷu/chân trái đúng (không hoán đổi)',
  topoBoss.map.shoulderL === 'bone_6' && topoBoss.map.upperArmL === 'bone_7' && topoBoss.map.thighL === 'bone_38' && topoBoss.map.toeL === 'bone_41',
  `shoulderL=${topoBoss.map.shoulderL} thighL=${topoBoss.map.thighL} toeL=${topoBoss.map.toeL}`);
const monBones = loadBones(MONSTER2_RIGGED);
check('topology: monster2 UniRig 46 -> 23/23', autoMapByTopology(monBones).mapped === 23, autoMapByTopology(monBones).summary);
const nv2uni = loadBones(NV2_UNIRIG34);
check('topology: nv2 UniRig 34 -> 23/23', autoMapByTopology(nv2uni).mapped === 23, autoMapByTopology(nv2uni).summary);
const topoNv2 = autoMapByTopology(loadBones(NV2_V3));
check('topology: nv2 Mixamo 21 -> 23/23, trái/phải đúng',
  topoNv2.mapped === 23 && topoNv2.map.upperArmL === 'LeftArm' && topoNv2.map.thighL === 'LeftUpLeg',
  topoNv2.summary + ` upperArmL=${topoNv2.map.upperArmL}`);
check('topology: không bones -> 0/23 + lý do', autoMapByTopology([]).mapped === 0);

// ================= I. quái 2 chân (+ đuôi) =================
const monNameOnly = autoMapMonster(bossBones.map((b) => b.name));
check('monster: tên bone_0..45 map theo tên -> 0/26 (đúng: tên chung)', monNameOnly.mapped === 0, monNameOnly.summary);
const monBoss = autoMapMonster(bossBones.map((b) => b.name), bossBones);
check('monster: boss1 topology -> 23/26 (người 23/23, đuôi 0/3)', monBoss.mapped === 23 && monBoss.humanMapped === 23 && monBoss.tailMapped === 0, monBoss.summary);
const monMon2 = autoMapMonster(monBones.map((b) => b.name), monBones);
check('monster: monster2 topology -> 23/26', monMon2.mapped === 23 && monMon2.tailMapped === 0, monMon2.summary);
check('monster: Standard 64 + Tail01-03 -> 26/26', autoMapMonster([...std64, 'Tail01', 'Tail02', 'Tail03']).mapped === 26, autoMapMonster([...std64, 'Tail01', 'Tail02', 'Tail03']).summary);
check('monster: MONSTER_ROLES = 26 (23 người + 3 đuôi)', MONSTER_ROLES.length === 26);

// ================= J. mapping thú 4 chân =================
const quadGenNames = rig.joints.map((j) => j.name);
check('quad-map: rig thú sinh ra -> 25/25', autoMapQuadruped(quadGenNames).mapped === 25, autoMapQuadruped(quadGenNames).summary);
const soidownNames = loadBones(SOIDOWN_RIGGED).map((b) => b.name);
check('quad-map: rig sói sẵn có (khung người) -> 21/25 (thiếu spine02 + đuôi)',
  autoMapQuadruped(soidownNames).mapped === 21, autoMapQuadruped(soidownNames).summary);
check('quad-map: QUAD_ROLES = 25', QUAD_ROLES.length === 25);
check('quad-map: rig thú dims-only (không đuôi) -> 22/25', autoMapQuadruped(rigDims.joints.map((j) => j.name)).mapped === 22, autoMapQuadruped(rigDims.joints.map((j) => j.name)).summary);

// ================= K. dạng quái khác (data-driven, test tổng hợp) =================
for (const form of CREATURE_FORMS) {
  const roles = FORM_ROLE_TABLES[form.id];
  const firstAliasNames = roles.flatMap((r) => r.aliases.slice(0, 1));
  const r = autoMapForm(form.id, firstAliasNames);
  if (form.realFile) {
    check(`form: ${form.id} (${form.roles} vai trò) map đủ bằng alias đầu`, r.mapped === form.roles, r.summary);
  } else {
    check(`form: ${form.id} (CHƯA file thật) map đủ bằng alias đầu, nguồn local-temp`,
      r.mapped === form.roles && r.source === 'local-temp' && r.verifiedWithRealFile === false, r.summary);
  }
}
const snakeOnHuman = autoMapForm('snake', MIXAMO21);
check('form: rắn map trên tên người chỉ được cổ/đầu (2/13)', snakeOnHuman.mapped === 2, snakeOnHuman.summary);
const centaurSynth = ['Pelvis', 'HorseSpine01', 'HorseSpine02', 'Tail01', 'Tail02', 'Tail03',
  'Shoulder_L', 'FrontUpper_L', 'FrontLower_L', 'FrontPaw_L', 'Shoulder_R', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R',
  'Hip_L', 'HindUpper_L', 'HindLower_L', 'HindPaw_L', 'Hip_R', 'HindUpper_R', 'HindLower_R', 'HindPaw_R',
  'Spine', 'Spine2', 'Chest', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'];
check('form: nhân mã tổng hợp -> 35/36 (thiếu upperChest, đúng)', autoMapForm('centaur', centaurSynth).mapped === 35, autoMapForm('centaur', centaurSynth).summary);
check('form: dạng lạ -> 0 + báo unknown', autoMapForm('dragon', ['Spine']).mapped === 0 && autoMapForm('dragon', ['Spine']).summary.includes('unknown'));
check('form: registry injection ưu tiên hơn bảng tạm', (() => {
  setFormRoleRegistry({ human: [{ id: 'hips', label: 'Hips', aliases: ['Hips'] }] });
  const r = autoMapForm('human', ['Hips']);
  const src = getFormRoles('human').source;
  setFormRoleRegistry(null);
  return r.mapped === 1 && r.total === 1 && src === 'registry' && getFormRoles('human').source === 'local-temp';
})());

// ---------- summary ----------
const summary = { pass, fail, skipped, total: pass + fail, checks: results };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL (${skipped} skipped) ====`);
if (fail) process.exitCode = 1;
