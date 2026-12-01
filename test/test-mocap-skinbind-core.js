// test-mocap-skinbind-core.js — tests for js/mocap-skinbind-core.js
// (module lõi skin-bind của trang "Motion Capture + Skin Bind Studio").
// Node, không cần DOM/trình duyệt (module pure).
// Run: node test/test-mocap-skinbind-core.js — writes test/test-mocap-skinbind-core.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bindNearestBones, normalizeWeights, smoothWeights, boneHeatApprox,
  BONE_HEAT_NOTE, findUnweighted, fixUnweighted, pruneZeroWeights,
  mirrorWeights, captureBindPose, restoreBindPose, boneWeightStats,
  vertexInfluences, MAX_INFLUENCES,
} from '../js/mocap-skinbind-core.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-mocap-skinbind-core.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const rowSum = (w, v) => w[v * 4] + w[v * 4 + 1] + w[v * 4 + 2] + w[v * 4 + 3];
const countNonZero = (w, v) => [0, 1, 2, 3].filter((k) => w[v * 4 + k] > 0).length;
const allSumsOne = (w, n) => { for (let v = 0; v < n; v++) if (!approx(rowSum(w, v), 1)) return false; return true; };

// Fixture chung: 2 xương thẳng hàng trên trục X.
const BONES_2 = [
  { name: 'Arm_L', pos: [-1, 0, 0] },
  { name: 'Arm_R', pos: [1, 0, 0] },
];
// Lưới điểm 1D: x = -1, -0.5, 0, 0.5, 1 (y = z = 0).
const LINE_5 = new Float32Array([-1, 0, 0, -0.5, 0, 0, 0, 0, 0, 0.5, 0, 0, 1, 0, 0]);
// Mesh 4 đỉnh (hình vuông) + 2 xương.
const QUAD_4 = new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]);

// ---------- 1) bind cơ bản: 2 xương + lưới 1D ----------
{
  const r = bindNearestBones(LINE_5, BONES_2);
  check('bind: trả Float32Array weights + Uint16Array indices đúng kích thước',
    r.weights instanceof Float32Array && r.indices instanceof Uint16Array
    && r.weights.length === 20 && r.indices.length === 20,
    `${r.weights.length}/${r.indices.length}`);
  check('bind: tổng weight mỗi đỉnh = 1.0 (sai số < 1e-6)', allSumsOne(r.weights, 5), '5 đỉnh');
  check('bind: tối đa 4 influences/đỉnh',
    [0, 1, 2, 3, 4].every((v) => countNonZero(r.weights, v) <= MAX_INFLUENCES), `MAX ${MAX_INFLUENCES}`);
  check('bind: đỉnh trùng xương trái (x=-1) -> weight 1.0 cho xương 0',
    r.weights[0] === 1 && r.indices[0] === 0 && countNonZero(r.weights, 0) === 1, `w ${r.weights[0]}`);
  check('bind: đỉnh trùng xương phải (x=1) -> weight 1.0 cho xương 1',
    r.weights[16] === 1 && r.indices[16] === 1, `w ${r.weights[16]}`);
  check('bind: đỉnh giữa (x=0) -> 0.5/0.5 hai xương',
    approx(r.weights[8], 0.5) && approx(r.weights[9], 0.5)
    && ((r.indices[8] === 0 && r.indices[9] === 1) || (r.indices[8] === 1 && r.indices[9] === 0)),
    `w ${r.weights[8]}/${r.weights[9]}`);
  check('bind: đỉnh x=-0.5 nghiêng về xương trái (falloff=2)',
    (() => {
      const inf = vertexInfluences(r.weights, r.indices, 1);
      return inf[0].bone === 0 && approx(inf[0].weight, 0.9, 1e-4) && approx(inf[1].weight, 0.1, 1e-4);
    })(), JSON.stringify(vertexInfluences(r.weights, r.indices, 1)));
  check('bind: stats đếm đúng (5 đỉnh, 2 xương, 0 chưa gán)',
    r.stats.nVerts === 5 && r.stats.nBones === 2 && r.stats.unweighted === 0,
    JSON.stringify(r.stats));
}

// ---------- 2) mesh 4 đỉnh + 2 xương ----------
{
  const r = bindNearestBones(QUAD_4, BONES_2);
  check('bind quad: 4 đỉnh đều tổng = 1.0, không đỉnh chưa gán',
    allSumsOne(r.weights, 4) && r.stats.unweighted === 0, JSON.stringify(r.stats));
  check('bind quad: đỉnh (-1,1) nghiêng xương trái, đỉnh (1,1) nghiêng xương phải',
    vertexInfluences(r.weights, r.indices, 2)[0].bone === 0
    && vertexInfluences(r.weights, r.indices, 3)[0].bone === 1,
    `v2 ${JSON.stringify(vertexInfluences(r.weights, r.indices, 2))} v3 ${JSON.stringify(vertexInfluences(r.weights, r.indices, 3))}`);
}

// ---------- 3) falloff thay đổi độ nhọn của weight ----------
{
  const sharp = bindNearestBones(LINE_5, BONES_2, { falloff: 4 });
  const flat = bindNearestBones(LINE_5, BONES_2, { falloff: 0.5 });
  const wSharp = vertexInfluences(sharp.weights, sharp.indices, 1)[0].weight;
  const wFlat = vertexInfluences(flat.weights, flat.indices, 1)[0].weight;
  check('bind falloff: falloff lớn -> xương gần chiếm tỉ trọng cao hơn',
    wSharp > wFlat && approx(wSharp, 0.9877, 1e-3) && approx(wFlat, 0.634, 1e-3),
    `falloff4 ${wSharp.toFixed(4)} vs falloff0.5 ${wFlat.toFixed(4)}`);
  check('bind falloff: cả hai vẫn tổng = 1.0',
    allSumsOne(sharp.weights, 5) && allSumsOne(flat.weights, 5), 'sums');
}

// ---------- 4) maxInfluences ----------
{
  const bones6 = [
    { name: 'B0', pos: [0, 0, 0] }, { name: 'B1', pos: [1, 0, 0] },
    { name: 'B2', pos: [2, 0, 0] }, { name: 'B3', pos: [3, 0, 0] },
    { name: 'B4', pos: [4, 0, 0] }, { name: 'B5', pos: [5, 0, 0] },
  ];
  const pos = new Float32Array([1.5, 0.2, 0, 2.5, -0.2, 0]);
  const r2 = bindNearestBones(pos, bones6, { maxInfluences: 2 });
  check('bind maxInf=2: mỗi đỉnh tối đa 2 influences, tổng vẫn = 1.0',
    [0, 1].every((v) => countNonZero(r2.weights, v) <= 2) && allSumsOne(r2.weights, 2),
    `counts ${countNonZero(r2.weights, 0)}/${countNonZero(r2.weights, 1)}`);
  const r4 = bindNearestBones(pos, bones6);
  check('bind mặc định: tối đa 4 influences dù có 6 xương',
    [0, 1].every((v) => countNonZero(r4.weights, v) <= 4) && allSumsOne(r4.weights, 2),
    `counts ${countNonZero(r4.weights, 0)}/${countNonZero(r4.weights, 1)}`);
}

// ---------- 5) radius: đỉnh xa mọi xương -> chưa gán ----------
{
  const far = new Float32Array([-1, 0, 0, 10, 0, 0]); // đỉnh 1 cách xa 9m
  const r = bindNearestBones(far, BONES_2, { radius: 2 });
  check('bind radius: đỉnh trong radius được gán, đỉnh xa -> weight 0',
    approx(rowSum(r.weights, 0), 1) && rowSum(r.weights, 1) === 0, `sums ${rowSum(r.weights, 0)}/${rowSum(r.weights, 1)}`);
  check('bind radius: stats.unweighted = 1', r.stats.unweighted === 1, `unweighted ${r.stats.unweighted}`);
  check('findUnweighted: tìm đúng đỉnh xa (chỉ số 1)',
    JSON.stringify(findUnweighted(r.weights, 2)) === '[1]', JSON.stringify(findUnweighted(r.weights, 2)));
  const fixed = fixUnweighted(r.weights, r.indices, far, BONES_2);
  check('fixUnweighted: sửa đúng đỉnh 1, gán weight 1.0 vào xương gần nhất (xương 1)',
    fixed.length === 1 && fixed[0] === 1 && r.weights[4] === 1 && r.indices[4] === 1,
    `fixed ${fixed}, w ${r.weights[4]}, bone ${r.indices[4]}`);
  check('fixUnweighted xong: findUnweighted rỗng, mọi đỉnh tổng = 1.0',
    findUnweighted(r.weights, 2).length === 0 && allSumsOne(r.weights, 2), 'rỗng');
  const fixedAgain = fixUnweighted(r.weights, r.indices, far, BONES_2);
  check('fixUnweighted: không còn đỉnh chưa gán -> trả [] (không sửa gì)',
    fixedAgain.length === 0, `fixed ${fixedAgain.length}`);
}

// ---------- 6) normalizeWeights ----------
{
  const w = new Float32Array([2, 2, 0, 0, 0.3, 0.1, 0, 0, 0, 0, 0, 0]); // 3 đỉnh
  normalizeWeights(w, 3);
  check('normalize: (2,2) -> (0.5,0.5); (0.3,0.1) -> (0.75,0.25)',
    approx(w[0], 0.5) && approx(w[1], 0.5) && approx(w[4], 0.75) && approx(w[5], 0.25),
    `[${w[0]},${w[1]}] [${w[4]},${w[5]}]`);
  check('normalize: đỉnh tổng 0 giữ nguyên 0 (không NaN)',
    w[8] === 0 && w[9] === 0 && Number.isFinite(w[8]), 'đỉnh 2 vẫn 0');
  check('normalize: sau chuẩn hóa mọi đỉnh có weight đều tổng = 1.0',
    approx(rowSum(w, 0), 1) && approx(rowSum(w, 1), 1), 'sums');
}

// ---------- 7) findUnweighted với eps ----------
{
  const w = new Float32Array([1, 0, 0, 0, 5e-7, 0, 0, 0, 0.5, 0.5, 0, 0]);
  check('findUnweighted eps mặc định: đỉnh tổng 5e-7 (< 1e-6) tính là chưa gán',
    JSON.stringify(findUnweighted(w, 3)) === '[1]', JSON.stringify(findUnweighted(w, 3)));
  check('findUnweighted eps=1e-7: cùng đỉnh đó KHÔNG tính là chưa gán',
    JSON.stringify(findUnweighted(w, 3, 1e-7)) === '[]', JSON.stringify(findUnweighted(w, 3, 1e-7)));
}

// ---------- 8) smoothWeights làm giảm phương sai ----------
{
  // Dãy 5 đỉnh thẳng hàng, kề nhau; đỉnh giữa bị "gai" xương 1, còn lại xương 0.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0]);
  const adj = [[1], [0, 2], [1, 3], [2, 4], [3]];
  const weights = new Float32Array(20);
  const indices = new Uint16Array(20);
  for (let v = 0; v < 5; v++) {
    indices[v * 4] = v === 2 ? 1 : 0;
    weights[v * 4] = 1;
  }
  const variance = (arr) => {
    const m = arr.reduce((s, x) => s + x, 0) / arr.length;
    return arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length;
  };
  const bone1Before = [0, 1, 2, 3, 4].map((v) => vertexInfluences(weights, indices, v).find((e) => e.bone === 1)?.weight || 0);
  smoothWeights(weights, indices, adj, 1);
  const bone1After = [0, 1, 2, 3, 4].map((v) => vertexInfluences(weights, indices, v).find((e) => e.bone === 1)?.weight || 0);
  check('smooth: phương sai weight xương 1 giữa các đỉnh kề GIẢM sau 1 pass',
    variance(bone1After) < variance(bone1Before),
    `var ${variance(bone1Before).toFixed(4)} -> ${variance(bone1After).toFixed(4)}`);
  check('smooth: đỉnh gai giữa giảm từ 1.0 xuống 0.5, đỉnh kề nhận 0.25',
    approx(bone1After[2], 0.5) && approx(bone1After[1], 0.25) && approx(bone1After[3], 0.25),
    `[${bone1After.map((x) => x.toFixed(2)).join(',')}]`);
  check('smooth: sau làm mượt mọi đỉnh tổng vẫn = 1.0, tối đa 4 influences',
    allSumsOne(weights, 5) && [0, 1, 2, 3, 4].every((v) => countNonZero(weights, v) <= 4), 'sums');
  // Đỉnh không có kề: giữ nguyên.
  const w2 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0]);
  const i2 = new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0]);
  smoothWeights(w2, i2, [[], []], 2);
  check('smooth: đỉnh không có đỉnh kề giữ nguyên weight',
    w2[0] === 1 && w2[5] === 1, `[${w2[0]},${w2[5]}]`);
}

// ---------- 9) boneHeatApprox ----------
{
  const adj = [[1], [0, 2], [1, 3], [2, 4], [3]];
  const r = boneHeatApprox(LINE_5, BONES_2, adj, { passes: 4 });
  check('boneHeat: trả kèm note đúng hằng BONE_HEAT_NOTE',
    r.note === BONE_HEAT_NOTE && BONE_HEAT_NOTE.includes('KHÔNG phải Bone Heat thật của Blender'),
    r.note);
  check('boneHeat: mọi đỉnh tổng = 1.0, tối đa 4 influences',
    allSumsOne(r.weights, 5) && [0, 1, 2, 3, 4].every((v) => countNonZero(r.weights, v) <= 4), 'sums');
  check('boneHeat: đỉnh trùng xương vẫn nghiêng mạnh về xương đó sau khuếch tán (khuếch tán làm mềm 1.0 -> ~0.78, vẫn là influence lớn nhất)',
    vertexInfluences(r.weights, r.indices, 0)[0].bone === 0
    && vertexInfluences(r.weights, r.indices, 0)[0].weight > 0.7
    && vertexInfluences(r.weights, r.indices, 4)[0].bone === 1
    && vertexInfluences(r.weights, r.indices, 4)[0].weight > 0.7,
    `w ${vertexInfluences(r.weights, r.indices, 0)[0].weight.toFixed(3)}/${vertexInfluences(r.weights, r.indices, 4)[0].weight.toFixed(3)}`);
  check('boneHeat: mượt hơn bind thô (đỉnh x=-0.5 bớt nghiêng xương trái sau khuếch tán)',
    (() => {
      const raw = bindNearestBones(LINE_5, BONES_2);
      const rawW = vertexInfluences(raw.weights, raw.indices, 1)[0].weight;
      const heatW = vertexInfluences(r.weights, r.indices, 1)[0].weight;
      return heatW < rawW && heatW > 0.5;
    })(), `heat ${vertexInfluences(r.weights, r.indices, 1)[0].weight.toFixed(3)} vs raw 0.9`);
  check('boneHeat: stats.unweighted = 0 (đỉnh trơ đã được gán)',
    r.stats.unweighted === 0, `unweighted ${r.stats.unweighted}`);
  // Không có adjacency: vẫn chạy (chỉ bind + fix), không throw.
  const rNoAdj = boneHeatApprox(LINE_5, BONES_2, null, { passes: 2 });
  check('boneHeat: adjacency null vẫn chạy, tổng = 1.0',
    allSumsOne(rNoAdj.weights, 5) && rNoAdj.note === BONE_HEAT_NOTE, 'null adj ok');
}

// ---------- 10) pruneZeroWeights ----------
{
  // Hàng 0: [0.5 (bone0), 0 (bone1), 0.5 (bone2), 0] — có "lỗ" weight 0 ở giữa.
  // Hàng 1: chưa chuẩn hóa [0.6, 0.3, 0, 0] -> (2/3, 1/3).
  // Hàng 2: chưa gán [0,0,0,0] -> giữ nguyên.
  const w = new Float32Array([0.5, 0, 0.5, 0, 0.6, 0.3, 0, 0, 0, 0, 0, 0]);
  const idx = new Uint16Array([0, 1, 2, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const res = pruneZeroWeights(w, idx, 3);
  check('prune: xóa đúng 1 slot weight 0 nằm giữa hàng 0',
    res.removed === 1, `removed ${res.removed}`);
  check('prune: hàng 0 nén thành [bone0 0.5, bone2 0.5], không mất influence',
    idx[0] === 0 && idx[1] === 2 && approx(w[0], 0.5) && approx(w[1], 0.5) && w[2] === 0,
    `[${idx[0]},${idx[1]}] [${w[0]},${w[1]}]`);
  check('prune: hàng 1 chuẩn hóa lại (0.6,0.3) -> (2/3,1/3)',
    approx(w[4], 2 / 3) && approx(w[5], 1 / 3), `[${w[4].toFixed(3)},${w[5].toFixed(3)}]`);
  check('prune: không làm mất đỉnh — đỉnh chưa gán vẫn 0, đỉnh có weight vẫn tổng = 1.0',
    rowSum(w, 2) === 0 && approx(rowSum(w, 0), 1) && approx(rowSum(w, 1), 1), 'không mất đỉnh');
}

// ---------- 11) mirrorWeights ----------
{
  // Mesh đối xứng: cặp (-1,0,0)/(1,0,0) và (-1,1,0)/(1,1,0), đỉnh giữa (0,0.5,0).
  const pos = new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0, 0, 0.5, 0]);
  const names = ['Arm_L', 'Arm_R'];
  // Weight cố tình lệch: đỉnh trái 0.8 L / 0.2 R, đỉnh phải 0.3 L / 0.7 R.
  const w = new Float32Array([
    0.8, 0.2, 0, 0,
    0.3, 0.7, 0, 0,
    0.8, 0.2, 0, 0,
    0.3, 0.7, 0, 0,
    0.5, 0.5, 0, 0,
  ]);
  const idx = new Uint16Array([
    0, 1, 0, 0,
    0, 1, 0, 0,
    0, 1, 0, 0,
    0, 1, 0, 0,
    0, 1, 0, 0,
  ]);
  const res = mirrorWeights(w, idx, pos, [['Arm_L', 'Arm_R']], names);
  check('mirror (tên xương): tìm đúng 4 đỉnh có đối tác (đỉnh giữa x=0 không mirror)',
    res.mirrored === 4 && res.pairs === 1, `mirrored ${res.mirrored}, pairs ${res.pairs}`);
  const symmetric = (vL, vR) => {
    const l = vertexInfluences(w, idx, vL);
    const r = vertexInfluences(w, idx, vR);
    const get = (list, bone) => list.find((e) => e.bone === bone)?.weight || 0;
    return approx(get(l, 0), get(r, 1)) && approx(get(l, 1), get(r, 0));
  };
  check('mirror: cặp đỉnh (0,1) đối xứng sau mirror (L trái = R phải và ngược lại)',
    symmetric(0, 1), `v0 ${JSON.stringify(vertexInfluences(w, idx, 0))} v1 ${JSON.stringify(vertexInfluences(w, idx, 1))}`);
  check('mirror: cặp đỉnh (2,3) cũng đối xứng',
    symmetric(2, 3), `v2 ${JSON.stringify(vertexInfluences(w, idx, 2))} v3 ${JSON.stringify(vertexInfluences(w, idx, 3))}`);
  check('mirror: giá trị trung bình đúng — đỉnh trái thành 0.75 L / 0.25 R',
    approx(vertexInfluences(w, idx, 0).find((e) => e.bone === 0).weight, 0.75)
    && approx(vertexInfluences(w, idx, 0).find((e) => e.bone === 1).weight, 0.25),
    JSON.stringify(vertexInfluences(w, idx, 0)));
  check('mirror: đỉnh giữa (x=0) giữ nguyên 0.5/0.5',
    approx(w[16], 0.5) && approx(w[17], 0.5), `[${w[16]},${w[17]}]`);
  check('mirror: sau mirror mọi đỉnh tổng vẫn = 1.0',
    allSumsOne(w, 5), 'sums');
  // Cặp bằng chỉ số xương (không cần boneNames) cũng chạy.
  // Đỉnh 0: bone 0 weight 1.0 (slot 0); đỉnh 1: bone 1 weight 1.0 (slot 0).
  const w2 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0]);
  const i2 = new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0]);
  const p2 = new Float32Array([-1, 0, 0, 1, 0, 0]);
  const res2 = mirrorWeights(w2, i2, p2, [[0, 1]]);
  check('mirror (chỉ số xương): đỉnh trái L=1 + phải R=1 đã đối xứng -> giữ nguyên',
    res2.mirrored === 2
    && vertexInfluences(w2, i2, 0)[0].bone === 0 && vertexInfluences(w2, i2, 0)[0].weight === 1
    && vertexInfluences(w2, i2, 1)[0].bone === 1 && vertexInfluences(w2, i2, 1)[0].weight === 1,
    `mirrored ${res2.mirrored}`);
  check('mirror: bonePairs tên mà thiếu boneNames -> throw rõ ràng',
    (() => { try { mirrorWeights(w2, i2, p2, [['Arm_L', 'Arm_R']]); return false; } catch (e) { return /boneNames/.test(e.message); } })(),
    'throw boneNames');
}

// ---------- 12) capture/restore bind pose ----------
{
  const pose = {
    Hips: { pos: [0, 1, 0], quat: [0, 0, 0, 1] },
    Arm_L: { pos: [-0.2, 1.4, 0], quat: [0, 0, 0.7071, 0.7071] },
  };
  const snap = captureBindPose(pose);
  pose.Hips.pos[0] = 99; // sửa gốc sau khi chụp
  pose.Arm_L.quat[2] = 99;
  check('capture: deep copy — sửa object gốc không làm hỏng snapshot',
    snap.Hips.pos[0] === 0 && snap.Arm_L.quat[2] === 0.7071, JSON.stringify(snap.Hips));
  const restored = restoreBindPose(snap);
  check('restore: khôi phục đúng pos + quat từ snapshot',
    restored.Hips.pos[0] === 0 && restored.Hips.pos[1] === 1
    && restored.Arm_L.quat[2] === 0.7071 && restored.Arm_L.quat[3] === 0.7071,
    JSON.stringify(restored.Arm_L));
  restored.Hips.pos[1] = 55; // sửa bản khôi phục
  check('restore: sửa bản khôi phục không làm hỏng snapshot gốc',
    snap.Hips.pos[1] === 1, `snap Hips.y ${snap.Hips.pos[1]}`);
  check('capture: xương thiếu quat -> mặc định identity [0,0,0,1]',
    JSON.stringify(captureBindPose({ X: { pos: [1, 2, 3] } }).X.quat) === '[0,0,0,1]',
    'quat mặc định');
}

// ---------- 13) boneWeightStats ----------
{
  const r = bindNearestBones(LINE_5, BONES_2);
  const stats = boneWeightStats(r.weights, r.indices, 5, ['Arm_L', 'Arm_R']);
  check('stats: trả 1 entry mỗi xương, đúng tên',
    stats.length === 2 && stats[0].bone === 'Arm_L' && stats[1].bone === 'Arm_R',
    stats.map((s) => s.bone).join(','));
  check('stats: mỗi xương ảnh hưởng 4 đỉnh (đỉnh trùng 1 + 3 đỉnh chung: nghiêng 2 + giữa 1)',
    stats[0].verts === 4 && stats[1].verts === 4, `verts ${stats[0].verts}/${stats[1].verts}`);
  check('stats: mean/max đúng — xương trái max 1.0 (đỉnh trùng), mean = (1+0.9+0.5+0.1)/4',
    approx(stats[0].max, 1) && approx(stats[0].mean, (1 + 0.9 + 0.5 + 0.1) / 4, 1e-4),
    `mean ${stats[0].mean.toFixed(4)} max ${stats[0].max}`);
  const empty = boneWeightStats(new Float32Array(8), new Uint16Array(8), 2, ['A', 'B']);
  check('stats: xương không có đỉnh nào -> verts 0, mean 0, max 0',
    empty[0].verts === 0 && empty[0].mean === 0 && empty[0].max === 0, JSON.stringify(empty[0]));
}

// ---------- 14) vertexInfluences ----------
{
  const r = bindNearestBones(LINE_5, BONES_2);
  const mid = vertexInfluences(r.weights, r.indices, 2);
  check('vertexInfluences: đỉnh giữa trả 2 influence, sắp xếp giảm dần',
    mid.length === 2 && mid[0].weight >= mid[1].weight && approx(mid[0].weight, 0.5),
    JSON.stringify(mid));
  const tip = vertexInfluences(r.weights, r.indices, 0);
  check('vertexInfluences: đỉnh trùng xương trả 1 influence weight 1.0',
    tip.length === 1 && tip[0].bone === 0 && tip[0].weight === 1, JSON.stringify(tip));
  const w = new Float32Array([0.5, 0, 0.5, 0]);
  const idx = new Uint16Array([0, 1, 2, 0]);
  check('vertexInfluences: bỏ weight 0 (chỉ trả bone 0 và 2)',
    JSON.stringify(vertexInfluences(w, idx, 0).map((e) => e.bone)) === '[0,2]',
    JSON.stringify(vertexInfluences(w, idx, 0)));
  check('vertexInfluences: đỉnh chưa gán -> []',
    vertexInfluences(new Float32Array(4), new Uint16Array(4), 0).length === 0, '[]');
  check('vertexInfluences: đỉnh ngoài khoảng -> throw RangeError',
    (() => { try { vertexInfluences(w, idx, 5); return false; } catch (e) { return e instanceof RangeError; } })(),
    'throw RangeError');
}

// ---------- 15) lỗi đầu vào ----------
{
  check('bind: bones rỗng -> throw',
    (() => { try { bindNearestBones(LINE_5, []); return false; } catch (e) { return /ít nhất 1 xương/.test(e.message); } })(),
    'throw bones rỗng');
  check('bind: positions độ dài không chia hết cho 3 -> throw',
    (() => { try { bindNearestBones(new Float32Array([1, 2]), BONES_2); return false; } catch (e) { return /chia hết cho 3/.test(e.message); } })(),
    'throw positions');
  check('capture: đầu vào không phải object -> throw',
    (() => { try { captureBindPose(null); return false; } catch (e) { return /object/.test(e.message); } })(),
    'throw capture');
}

// ---------- 16) source-level: pure, không DOM/THREE/API key/cloud ----------
{
  const src = fs.readFileSync(path.join(DIR, '..', 'js', 'mocap-skinbind-core.js'), 'utf8');
  check('source: đầu file ghi rõ pure, không API key, không cloud',
    src.includes('PURE') && src.includes('không API key') && src.includes('không cloud'), 'header');
  check('source: KHÔNG dùng document/window/THREE./fetch (chữ THREE trong comment header không tính)',
    !src.includes('document.') && !src.includes('window.') && !src.includes('THREE.') && !src.includes('fetch('),
    'không DOM/THREE/fetch');
  check('source: export đủ 11 hàm + hằng BONE_HEAT_NOTE theo contract',
    ['bindNearestBones', 'normalizeWeights', 'smoothWeights', 'boneHeatApprox',
      'findUnweighted', 'fixUnweighted', 'pruneZeroWeights', 'mirrorWeights',
      'captureBindPose', 'restoreBindPose', 'boneWeightStats', 'vertexInfluences']
      .every((f) => src.includes(`export function ${f}`))
    && src.includes('export const BONE_HEAT_NOTE'), 'đủ export');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Skin-bind core tests (Node, no browser). bindNearestBones: weight 1/d^falloff, tối đa 4 influences/đỉnh, tổng = 1.0 (eps 1e-6); boneHeatApprox là xấp xỉ khuếch tán trên lưới kề, KHÔNG phải Bone Heat thật của Blender; mirror hai chiều bằng trung bình đối xứng.',
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
