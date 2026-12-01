// test-autogen-rig-gate.js — lỗi 10 (BOSS1-AUTOGEN-RIG-GATE): Auto Gen
// master dừng sai ở bước "Auto Gen sửa rig (nếu < 70)" với "Chưa có rig"
// dù bước 1 vừa báo ✓ 64 xương.
//
// Hai điều kiện "có rig" LỆCH nhau (xem docs/BOSS1-AUTOGEN-RIG-GATE-FIX.md):
//   (1) bước 'rig' (js/auto-rig.js runAutoRigPipeline): tin
//       state.character.skinnedMeshes > 0 && bones.length >= 15.
//       "Tạo bộ xương & Skin" (js/app.js onGenerateRig) ÉP skinnedMeshes
//       = 1 cho cả file mesh-only, nên file chưa rig vẫn bị xếp là "rig
//       import": pipeline giữ "rig import" không tồn tại, XÓA
//       state.generatedRig (rig ảo 64 xương vừa tạo) mà vẫn báo 64 xương
//       (rơi về state.character.bones).
//   (2) bước 'autogen' (js/app.js autoGenRefit): tin rigGateJoints() —
//       generatedRig rồi tới skeleton THẬT trong scene — cả hai trống
//       nên dừng với agsNoRig.
// Sửa: masterApi.runAutoRig đối chiếu tuyên bố với scene thật qua
// correctedSkinnedMeshCount() TRƯỚC khi pipeline đọc, để file mesh-only
// đi nhánh generate + bind rig thật thay vì giữ rig import ảo.
//
// Test này kiểm bằng hàm THẬT trong js/autogen-master.js (không bản sao):
//   - liveRigBoneCount / correctedSkinnedMeshCount trên scene giả;
//   - rigGateJoints: rig 64 xương qua cổng; thật sự không rig bị chặn
//     với đúng message agsNoRig;
//   - createMasterPipeline với fake api mô phỏng đúng 2 nhánh của
//     runAutoRigPipeline (biểu thức `imported` y hệt auto-rig.js:1066):
//     KHÔNG sửa -> pipeline dừng ở 'autogen' với agsNoRig;
//     CÓ sửa -> pipeline đi tiếp qua 'autogen' tới hết.
// Run: node test/test-autogen-rig-gate.js — writes test/test-autogen-rig-gate.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveRigBoneCount, correctedSkinnedMeshCount, rigGateJoints, createMasterPipeline, MASTER_STEPS } from '../js/autogen-master.js';
import { t } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-autogen-rig-gate.json');
let pass = 0, fail = 0;
const failedNames = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failedNames.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

const NO_RIG_MSG = t('vi', 'agsNoRig');
const GEN_NAMES = Array.from({ length: 64 }, (_, i) => `Bone${i}`);

// Scene giả có traverse như THREE Object3D. Rigged: 1 SkinnedMesh có
// skeleton 64 xương; mesh-only: chỉ Mesh thường, không skeleton.
function fakeBone(name, parentName = null) {
  return { name, isBone: true, parent: parentName ? { isBone: true, name: parentName } : null,
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1] } };
}
function fakeScene({ rigged = false, boneCount = 64, skinnedMeshes = 1 } = {}) {
  const children = [];
  if (rigged) {
    const bones = Array.from({ length: boneCount }, (_, i) => fakeBone(`Bone${i}`, i ? `Bone${i - 1}` : null));
    for (let i = 0; i < skinnedMeshes; i++) children.push({ isSkinnedMesh: true, skeleton: { bones } });
  } else {
    children.push({ isMesh: true, isSkinnedMesh: false });
  }
  return { updateMatrixWorld() {}, traverse(fn) { children.forEach(fn); } };
}
const genRig64 = () => ({ label: 'Standard 64', jointCount: 64,
  joints: GEN_NAMES.map((n, i) => ({ name: n, parent: i ? GEN_NAMES[i - 1] : null, position: [0, 1 + i * 0.01, 0] })) });
// Biểu thức `imported` Y HỆT js/auto-rig.js runAutoRigPipeline.
const importedExpr = (character) => (character.skinnedMeshes || 0) > 0 && (character.bones || []).length >= 15;

// ---------- 1) liveRigBoneCount ----------
{
  check('live: scene rigged 64 xương -> 64', liveRigBoneCount(fakeScene({ rigged: true })) === 64);
  check('live: scene rigged 32 xương -> 32', liveRigBoneCount(fakeScene({ rigged: true, boneCount: 32 })) === 32);
  check('live: scene mesh-only -> 0', liveRigBoneCount(fakeScene({ rigged: false })) === 0);
  check('live: characterObj null -> 0', liveRigBoneCount(null) === 0);
  check('live: object không traverse được -> 0', liveRigBoneCount({}) === 0);
  const noBones = fakeScene({ rigged: true, boneCount: 0 });
  check('live: skeleton 0 xương -> 0', liveRigBoneCount(noBones) === 0);
  const nullSkel = { updateMatrixWorld() {}, traverse(fn) { fn({ isSkinnedMesh: true, skeleton: null }); fn({ isSkinnedMesh: true, skeleton: { bones: [fakeBone('A')] } }); } };
  check('live: SkinnedMesh skeleton null thì lấy mesh sau -> 1', liveRigBoneCount(nullSkel) === 1);
}

// ---------- 2) correctedSkinnedMeshCount ----------
{
  // Trạng thái ĐỘC của lỗi 10: file mesh-only vừa bấm "Tạo bộ xương & Skin".
  const poisoned = { character: { name: 'tripo_convert_nhanvat1.glb', bones: GEN_NAMES, jointCount: 64, skinnedMeshes: 1 } };
  check('repair: file mesh-only tuyên bố 1 skinned mesh -> sửa về 0',
    correctedSkinnedMeshCount(poisoned, fakeScene({ rigged: false })) === 0);
  check('repair: sau sửa, biểu thức imported của pipeline thành false',
    importedExpr({ ...poisoned.character, skinnedMeshes: correctedSkinnedMeshCount(poisoned, fakeScene({ rigged: false })) }) === false);
  const riggedState = { character: { name: 'boss1.glb', bones: GEN_NAMES, jointCount: 64, skinnedMeshes: 1 } };
  check('repair: file rig sẵn (scene có skeleton) giữ nguyên 1',
    correctedSkinnedMeshCount(riggedState, fakeScene({ rigged: true })) === 1);
  check('repair: file rig sẵn vẫn là imported=true',
    importedExpr(riggedState.character) === true);
  const clean = { character: { name: 'mesh.glb', bones: [], jointCount: 0, skinnedMeshes: 0 } };
  check('repair: mesh-only chưa bấm gì (0) giữ nguyên 0',
    correctedSkinnedMeshCount(clean, fakeScene({ rigged: false })) === 0);
  check('repair: không kiểm chứng được (characterObj null) giữ nguyên tuyên bố',
    correctedSkinnedMeshCount(poisoned, null) === 1);
  const two = { character: { name: 'x.glb', bones: GEN_NAMES, jointCount: 64, skinnedMeshes: 2 } };
  check('repair: tuyên bố 2 + scene rig sẵn -> giữ nguyên 2',
    correctedSkinnedMeshCount(two, fakeScene({ rigged: true })) === 2);
}

// ---------- 3) rigGateJoints — cổng "có rig" của bước sửa rig ----------
{
  const joints = rigGateJoints(genRig64(), fakeScene({ rigged: false }));
  check('gate: rig đã tạo (64 xương, Test Rig < 70) qua cổng, đủ 64 khớp',
    Array.isArray(joints) && joints.length === 64, `got ${joints && joints.length}`);
  check('gate: khớp giữ đúng tên + vị trí', joints && joints[0].name === 'Bone0' && joints[0].position[1] === 1);
  const liveJoints = rigGateJoints(null, fakeScene({ rigged: true }));
  check('gate: không có generatedRig nhưng scene có skeleton thật -> qua cổng bằng xương live',
    Array.isArray(liveJoints) && liveJoints.length === 64, `got ${liveJoints && liveJoints.length}`);
  check('gate: xương live đọc đúng vị trí matrixWorld',
    liveJoints && liveJoints[0].position[1] === 1);
  check('gate: thật sự không có rig (generatedRig null + scene mesh-only) -> null',
    rigGateJoints(null, fakeScene({ rigged: false })) === null);
  check('gate: generatedRig rỗng + scene mesh-only -> null',
    rigGateJoints({ joints: [] }, fakeScene({ rigged: false })) === null);
  check('gate: không scene, không rig -> null', rigGateJoints(null, null) === null);
  check('gate: message chặn là đúng chuỗi agsNoRig',
    NO_RIG_MSG === 'Chưa có rig — chạy “Tạo bộ xương & Skin” hoặc Auto Rig trước.', NO_RIG_MSG);
}

// ---------- 4) pipeline master: KHÔNG sửa vs CÓ sửa ----------
// Fake api mô phỏng masterApi (js/app.js): rig bước áp (hoặc bỏ qua)
// correctedSkinnedMeshCount rồi quyết nhánh import bằng đúng biểu thức
// của runAutoRigPipeline; testrig luôn trả 50/100, 0/14 (số trong ảnh
// user gửi); autogen bước gọi ĐÚNG rigGateJoints như app.js autoGenRefit.
function makeApi({ state, scene, useRepair }) {
  // measureTestRig đo lại sau refit phải trả điểm ĐÃ SỬA (như app.js thật:
  // bước autogen của pipeline đo lại rig sau khi sửa) — cờ fixed lật khi
  // autoGenRefit chạy xong.
  let fixed = false;
  return {
    async runAutoRig() {
      if (useRepair) {
        const fixed = correctedSkinnedMeshCount(state, scene);
        if (fixed !== (state.character.skinnedMeshes || 0)) state.character = { ...state.character, skinnedMeshes: fixed };
      }
      if (importedExpr(state.character)) {
        // Nhánh "giữ xương import" của runAutoRigPipeline: generatedRig
        // bị xóa; xương live không có -> báo cáo rơi về character.bones.
        const live = liveRigBoneCount(scene);
        state.generatedRig = null;
        return { ok: true, joints: live > 0 ? live : state.character.bones.length, testRigScore: null };
      }
      // Nhánh generate + bind: rig thật 64 xương.
      state.generatedRig = genRig64();
      return { ok: true, joints: 64, testRigScore: null };
    },
    async measureTestRig() {
      return fixed
        ? { score: 78, posesPassed: 12, posesTotal: 14, passed: true }
        : { score: 50, posesPassed: 0, posesTotal: 14, passed: false };
    },
    async autoGenRefit() {
      const joints = rigGateJoints(state.generatedRig, scene);
      if (!joints || !joints.length) return { ok: false, reason: NO_RIG_MSG };
      // Sửa thật: Test Rig 50/100 -> 78/100, 0/14 -> 12/14 tư thế.
      fixed = true;
      return { ok: true, before: { score: 50, poses: 0 }, after: { score: 78, poses: 12 }, rounds: 2 };
    },
    async fixMapping() { return { ok: true, beforeCoverage: 1, afterCoverage: 1, fixed: [], unresolved: [], skipped: false }; },
    async retargetBestClip() { return { ok: true, clipId: 'basic_walk', clipName: 'Walk', status: 'Ready', result: { clipId: 'basic_walk', status: 'Ready', issues: [] }, results: [{ clipId: 'basic_walk', status: 'Ready', issues: [] }] }; },
    async autoApply() { return { ok: true, applied: ['basic_walk'], accepted: ['basic_walk'] }; },
    async exportGLB() { return { ok: true, bytes: 123456, clips: ['basic_walk'], excluded: [] }; },
  };
}
const poisonedState = () => ({ character: { name: 'tripo_convert_nhanvat1.glb', bones: GEN_NAMES, jointCount: 64, skinnedMeshes: 1 }, generatedRig: genRig64() });

{
  // A. KHÔNG sửa (code cũ): bước rig xóa generatedRig, autogen dừng.
  const state = poisonedState();
  const scene = fakeScene({ rigged: false });
  const p = createMasterPipeline(makeApi({ state, scene, useRepair: false }), {});
  const res = await p.runAll();
  check('pipeline CŨ: dừng ở bước autogen', res.ok === false && res.failedStep === 'autogen', `failedStep=${res.failedStep}`);
  check('pipeline CŨ: lý do đúng message agsNoRig', res.error === NO_RIG_MSG, res.error);
  check('pipeline CŨ: bước rig vẫn báo 64 xương (số ảo)', p.state.stepDetail.rig && p.state.stepDetail.rig.joints === 64);
  check('pipeline CŨ: bước testrig 50/100, 0/14', p.state.stepDetail.testrig && p.state.stepDetail.testrig.score === 50 && p.state.stepDetail.testrig.posesPassed === 0);
  check('pipeline CŨ: generatedRig đã bị xóa', state.generatedRig === null);
}
{
  // B. CÓ sửa: bước rig generate rig thật, autogen chạy, pipeline hết.
  const state = poisonedState();
  const scene = fakeScene({ rigged: false });
  const p = createMasterPipeline(makeApi({ state, scene, useRepair: true }), {});
  const res = await p.runAll();
  check('pipeline MỚI: chạy hết 7 bước, ok=true', res.ok === true, `ok=${res.ok} failedStep=${res.failedStep} error=${res.error}`);
  check('pipeline MỚI: bước autogen 50 -> 78, 0/14 -> 12/14',
    p.state.stepDetail.autogen && p.state.stepDetail.autogen.after && p.state.stepDetail.autogen.after.score === 78);
  check('pipeline MỚI: skinnedMeshes đã sửa về 0 trước bước rig', state.character.skinnedMeshes === 0);
  check('pipeline MỚI: generatedRig 64 xương còn nguyên sau bước rig',
    state.generatedRig && state.generatedRig.joints.length === 64);
  check('pipeline MỚI: đủ 7 bước theo thứ tự', p.state.steps.join(',') === MASTER_STEPS.join(','));
}
{
  // C. File rig sẵn (boss1/nv2): sửa không đổi gì, pipeline vẫn hết.
  const state = { character: { name: 'boss1.glb', bones: GEN_NAMES, jointCount: 64, skinnedMeshes: 1 }, generatedRig: null };
  const scene = fakeScene({ rigged: true });
  const p = createMasterPipeline(makeApi({ state, scene, useRepair: true }), {});
  const res = await p.runAll();
  check('pipeline rig-sẵn: sửa không đổi nhánh import, vẫn chạy hết', res.ok === true, `failedStep=${res.failedStep} error=${res.error}`);
  check('pipeline rig-sẵn: skinnedMeshes giữ nguyên 1', state.character.skinnedMeshes === 1);
  check('pipeline rig-sẵn: autogen qua cổng bằng xương live 64',
    p.state.stepDetail.autogen && p.state.stepDetail.autogen.after.score === 78);
}

// ---------- write json + exit ----------
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failed: failedNames, noRigMsg: NO_RIG_MSG }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
