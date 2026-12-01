// test-testrig-65.js — BOSS1-TESTRIG65-FIX 2026-12-01 (builder 6, vòng boss1-Walk).
// Kết luận chẩn đoán: (A) LỖI CÁCH ĐO — điểm Test Rig tụt 88 -> 65 sau remap
// tay 21/23 KHÔNG phải do hình học rig đổi (cùng 1 file, cùng mesh/skin),
// mà do điểm 88 bị thổi phồng 30 điểm free.
//
// Cơ chế (đã tái hiện cả Node lẫn trình duyệt thật, xem
// ~/workspace/fix-boss1-walk-test/testrig65/repro-node.mjs + probe-browser.mjs):
//   - Ở mapping 5/23, extreme pose (Head + UpperArm_L) không resolve được
//     upperArmL (mapping null + ROLE_BONES không có tên Blender 'UpperArm.L')
//     nên measureTestRig trả stretchP95/stretchMax = null, unmeasured ghi
//     "stretch (extreme pose needs bones: missing upperArmL)".
//   - scoreTestRig lại mặc định null -> 1.0 (hoàn hảo): 15 + 15 điểm free.
//     88 = 15+10+13+10+0+10+15+15; 21/23 đo thật stretch p95 2.60/max 15.26
//     chỉ còn 4 + 4.3 -> 66. Chênh 22 điểm = đúng 30 - 8.3 điểm stretch.
//   - Giả thuyết "pose-check chân bị bỏ qua cho điểm free" là SAI: ở 5/23
//     10/14 pose FAIL với reason "missing bone" (poses 4/14), không pose nào
//     được điểm free — poseChecks vốn không cộng vào điểm 8-test.
//   - Lỗi thứ hai cùng họ: symmetryDiff trả null trên tên Blender
//     (SYMMETRY_PAIRS chỉ có Mixamo/underscore) nên rig đối xứng gương
//     hoàn hảo (đùi 0.2202/0.2202 m, cẳng 0.1458/0.1458 m) vẫn bị 0/10 ở
//     CẢ HAI lần đo — không gây tụt, nhưng là điểm sai 10 điểm.
//
// Sửa (tối thiểu, chỉ đo — không chạm rig/mapping/retarget):
//   (1) js/testrig.js scoreTestRig: stretch null -> Infinity (0 điểm) thay
//       vì 1.0 (15 điểm). 5/23 giờ phản ánh đúng "chưa đo được" = FAIL.
//   (2) js/testrig-measure.js SYMMETRY_PAIRS: thêm cặp tên Blender có dấu
//       chấm (UpperArm.L...) và không dấu chấm (UpperArmL...) — dạng sau là
//       dạng THREE skeleton trong trình duyệt mang; GLB gốc mang dạng trước.
// Sau sửa (Node + trình duyệt thật): 5/23 -> 68 FAIL, 21/23 -> 76 PASS,
// chạy lại 21/23 vẫn 76 (ổn định, không tụt vô lý).
//
// Chạy: node test/test-testrig-65.js (đọc boss1 SMOOTHED GLB, read-only).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { autoMap } from '../js/mapping.js';
import { scoreTestRig } from '../js/testrig.js';
import { measureTestRig, symmetryDiff } from '../js/testrig-measure.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(process.env.HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, tol) => a != null && Math.abs(a - b) <= tol;

// ---------- browser-style assembly (như test/test-testrig.js) ----------
function buildBrowserInput(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [], indices = [], skinJoints = [], skinWeights = [];
  let hasSkin = false, vertBase = 0;
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        for (let i = 0; i < pos.count; i++) {
          const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
          positions.push(p[0], p[1], p[2]);
        }
        if (prim.indices !== undefined) {
          const idx = readAccessor(gltf, prim.indices);
          for (let i = 0; i < idx.count; i++) indices.push(vertBase + idx.data[i]);
        } else { for (let i = 0; i < pos.count; i++) indices.push(vertBase + i); }
        const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
        const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
        if (j && w) {
          hasSkin = true;
          for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) {
            skinJoints.push(j.data[vi * 4 + k]); skinWeights.push(w.data[vi * 4 + k]);
          }
        } else { for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); } }
        vertBase += pos.count;
      }
    }
    for (const c of node.children || []) visit(c);
  };
  const scene = gltf.json.scenes[gltf.json.scene || 0];
  for (const ni of scene.nodes) visit(ni);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  const skin = gltf.json.skins[0];
  const jointNames = skin.joints.map((ji) => gltf.json.nodes[ji].name);
  const jointPositions = {};
  for (const ji of skin.joints) { const w = worlds[ji]; jointPositions[gltf.json.nodes[ji].name] = [w[12], w[13], w[14]]; }
  return {
    positions, indices: indices.length ? indices : null,
    skinJoints: hasSkin ? skinJoints : null, skinWeights: hasSkin ? skinWeights : null,
    jointNames, jointPositions, segments: null,
    height: maxY - minY, feetMinY: minY,
  };
}

// ---------- (1) scoreTestRig: stretch chưa đo được = 0 điểm, không phải 15 ----------
const perfectNoStretch = { weightMaxDev: 0, unweightedFrac: 0, jointsInsideFrac: 1, feetMinY: 0, symmetryDiff: 0.01, neckVertsNear: 300, headVertsNear: 300, stretchP95: null, stretchMax: null };
const tNoStretch = scoreTestRig(perfectNoStretch);
check('testrig65: stretch null -> stretch-p95 0/15 (was 15 free)', tNoStretch.tests.find((t) => t.id === 'stretch-p95').points === 0, `points=${tNoStretch.tests.find((t) => t.id === 'stretch-p95').points}`);
check('testrig65: stretch null -> stretch-max 0/15 (was 15 free)', tNoStretch.tests.find((t) => t.id === 'stretch-max').points === 0, `points=${tNoStretch.tests.find((t) => t.id === 'stretch-max').points}`);
check('testrig65: perfect-but-unmeasured-stretch scores 70, not 100', tNoStretch.score === 70, `score=${tNoStretch.score}`);
const perfect = { ...perfectNoStretch, stretchP95: 1.1, stretchMax: 1.5 };
check('testrig65: measured stretch still scores (perfect input = 100)', scoreTestRig(perfect).score === 100);
const boss1Stretch = { ...perfectNoStretch, stretchP95: 2.60, stretchMax: 15.26 };
const tBoss1Stretch = scoreTestRig(boss1Stretch);
check('testrig65: measured p95 2.60 -> 4/15', tBoss1Stretch.tests.find((t) => t.id === 'stretch-p95').points === 4);
check('testrig65: measured max 15.26 -> 4.3/15', tBoss1Stretch.tests.find((t) => t.id === 'stretch-max').points === 4.3);
check('testrig65: scoreTestRig still has exactly 8 tests', tNoStretch.tests.length === 8);

// ---------- boss1: đo thật ở 2 mapping ----------
const base = buildBrowserInput(FILE);
const am = autoMap(base.jointNames);
check('testrig65: boss1 autoMap is 21/23', am.mapped === 21, am.summary);
const KEEP5 = ['hips', 'spine', 'chest', 'neck', 'head'];
const map5 = {}, map21 = {};
for (const k of Object.keys(am.map)) { map21[k] = am.map[k]; map5[k] = KEEP5.includes(k) ? am.map[k] : null; }

// (2) symmetry: tên Blender (cả 2 dạng) đo được 0, rig đối xứng thật
check('testrig65: symmetryDiff on boss1 dotted names is 0 (was null -> 0/10)',
  symmetryDiff(base.jointPositions) === 0, `diff=${symmetryDiff(base.jointPositions)}`);
const dotless = {};
for (const [k, v] of Object.entries(base.jointPositions)) dotless[k.replace(/\./g, '')] = v;
check('testrig65: symmetryDiff on boss1 dotless names (browser form) is 0',
  symmetryDiff(dotless) === 0, `diff=${symmetryDiff(dotless)}`);
// Hình học chân lúc nghỉ: đùi/cẳng gần thẳng đứng, L/R dài bằng nhau
const jp = base.jointPositions;
const segLen = (a, b) => Math.hypot(jp[a][0] - jp[b][0], jp[a][1] - jp[b][1], jp[a][2] - jp[b][2]);
check('testrig65: thigh L/R equal length (0.2202 m)', approx(segLen('UpperLeg.L', 'LowerLeg.L'), 0.2202, 0.001) && approx(segLen('UpperLeg.R', 'LowerLeg.R'), 0.2202, 0.001));
check('testrig65: calf L/R equal length (0.1458 m)', approx(segLen('LowerLeg.L', 'Foot.L'), 0.1458, 0.001) && approx(segLen('LowerLeg.R', 'Foot.R'), 0.1458, 0.001));

function run(label, mapping) {
  const m = measureTestRig({ ...base, mapping });
  const tr = scoreTestRig(m);
  console.log(`  [${label}] score=${tr.score} poses=${m.poseChecks.passed}/${m.poseChecks.total} stretch p95=${m.stretchP95} max=${m.stretchMax} symmetry=${m.symmetryDiff} unmeasured=[${m.unmeasured.join('; ')}]`);
  return { m, tr };
}
const r5 = run('mapping 5/23', map5);
check('testrig65: 5/23 score is 68 FAIL (unmeasured stretch = 0, not 30 free)', r5.tr.score === 68, `score=${r5.tr.score}`);
check('testrig65: 5/23 stretch tests are 0/15 + 0/15', r5.tr.tests.find((t) => t.id === 'stretch-p95').points === 0 && r5.tr.tests.find((t) => t.id === 'stretch-max').points === 0);
check('testrig65: 5/23 symmetry is 10/10 (measured, not 0)', r5.tr.tests.find((t) => t.id === 'symmetry').points === 10);
check('testrig65: 5/23 poses are 4/14, missing-bone fails (no free points)',
  r5.m.poseChecks.passed === 4 && r5.m.poseChecks.results.filter((r) => r.reason && r.reason.startsWith('missing bone')).length === 10,
  `passed=${r5.m.poseChecks.passed}/14 missing-bone=${r5.m.poseChecks.results.filter((r) => r.reason && r.reason.startsWith('missing bone')).length}`);
check('testrig65: 5/23 unmeasured lists the stretch cause', r5.m.unmeasured.some((u) => u.includes('stretch') && u.includes('upperArmL')), r5.m.unmeasured.join('; '));

const r21 = run('mapping 21/23', map21);
check('testrig65: 21/23 score is 76 PASS', r21.tr.score === 76, `score=${r21.tr.score}`);
check('testrig65: 21/23 poses are 11/14', r21.m.poseChecks.passed === 11, `poses=${r21.m.poseChecks.passed}/14`);
check('testrig65: 21/23 nothing unmeasured', r21.m.unmeasured.length === 0, r21.m.unmeasured.join('; '));
// Baseline số đo chân (đo thật, để nhóm hình học đối chiếu sau này):
const pose = (id) => r21.m.poseChecks.results.find((r) => r.id === id);
check('testrig65 baseline: legL-raise-90 p95~1.19 max~21.4', approx(pose('legL-raise-90').p95, 1.19, 0.05) && approx(pose('legL-raise-90').max, 21.39, 1.5), `p95=${pose('legL-raise-90').p95?.toFixed(2)} max=${pose('legL-raise-90').max?.toFixed(2)}`);
check('testrig65 baseline: legR-raise-90 p95~1.34 max~23.9', approx(pose('legR-raise-90').p95, 1.34, 0.05) && approx(pose('legR-raise-90').max, 23.93, 1.5), `p95=${pose('legR-raise-90').p95?.toFixed(2)} max=${pose('legR-raise-90').max?.toFixed(2)}`);
check('testrig65 baseline: kneeL-bend-90 p95~1.13 max~20.2', approx(pose('kneeL-bend-90').p95, 1.13, 0.05) && approx(pose('kneeL-bend-90').max, 20.22, 1.0), `p95=${pose('kneeL-bend-90').p95?.toFixed(2)} max=${pose('kneeL-bend-90').max?.toFixed(2)}`);
check('testrig65 baseline: stretch p95~2.60 max~15.26', approx(r21.m.stretchP95, 2.60, 0.1) && approx(r21.m.stretchMax, 15.26, 1.0), `p95=${r21.m.stretchP95?.toFixed(2)} max=${r21.m.stretchMax?.toFixed(2)}`);
check('testrig65 baseline: joints-inside 19/22 (outside: Root, Toe.L, Toe.R)',
  r21.m.jointsInsideDetail.inside === 19 && r21.m.jointsInsideDetail.total === 22, `${r21.m.jointsInsideDetail.inside}/${r21.m.jointsInsideDetail.total}`);
// Ổn định: đo lại 21/23 cho cùng số; remap giờ CẢI THIỆN điểm thật (68 -> 76)
// thay vì làm tụt (88 -> 66) như trước sửa.
const r21b = run('mapping 21/23 (repeat)', map21);
check('testrig65: re-measuring 21/23 is stable (76, 11/14)', r21b.tr.score === 76 && r21b.m.poseChecks.passed === 11, `score=${r21b.tr.score} poses=${r21b.m.poseChecks.passed}/14`);
check('testrig65: remap 5/23 -> 21/23 now raises the honest score (68 -> 76)', r5.tr.score < r21.tr.score, `${r5.tr.score} -> ${r21.tr.score}`);

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
