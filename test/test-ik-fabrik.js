// test-ik-fabrik.js — tests for js/ik-fabrik.js (FABRIK toàn thân +
// chain tổng quát, wrap js/rigalgo-fabrik.js).
// Pure Node, no THREE, no browser. Synthetic chains + synthetic rigs.
// Run: node test/test-ik-fabrik.js — writes test/test-ik-fabrik.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  solveFabrikChain, measureChain, chainFromJoints, chainFromPositions,
  segmentLengths, totalChainLength, bendAnglesDeg, detectChains,
  defaultLimitsForChain, solveFullBodyIK, JOINT_LIMITS,
} from '../js/ik-fabrik.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-ik-fabrik.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// --- fixtures ---
// Cánh tay 3 khớp, duỗi thẳng dọc -Y (vai -> khuỷu -> tay), mỗi đoạn 0.3 m.
const ARM = [[0, 1.0, 0], [0, 0.7, 0], [0, 0.4, 0]];
// Cột sống 5 khớp (4 đoạn 0.15 m), thẳng dọc +Y.
const SPINE = [[0, 0.9, 0], [0, 1.05, 0], [0, 1.2, 0], [0, 1.35, 0], [0, 1.5, 0]];
// Chuỗi dài 8 khớp (7 đoạn 0.1 m).
const LONG = Array.from({ length: 8 }, (_, i) => [0, 1.0 - i * 0.1, 0]);

// --- 1) chain cơ bản: tới được, sai số < 1 mm ---
{
  const r = solveFabrikChain(ARM, [0.25, 0.75, 0.1]);
  check('f1: reachable target converges < 1 mm', r.reached && r.residualMm < 1,
    `iterations=${r.iterations} residual=${r.residualMm} mm`);
  check('f2: root does not move', near(dist(r.positions[0], ARM[0]), 0),
    `root moved ${dist(r.positions[0], ARM[0]).toFixed(5)} m`);
  check('f3: segment lengths preserved', segmentLengths(r.positions).every((l, i) => near(l, 0.3, 1e-6)),
    `lengths=[${segmentLengths(r.positions).map((l) => l.toFixed(4)).join(', ')}]`);
  check('f4: elbow bends (not straight) toward target', r.perJointBendDeg[1] > 5,
    `elbow bend=${r.perJointBendDeg[1]}°`);
}

// --- 2) không tới được: duỗi tối đa + báo residual ---
{
  const total = totalChainLength(ARM); // 0.6 m
  const target = [0, 1.0, 0.9]; // cách root 0.9 m > 0.6 m
  const r = solveFabrikChain(ARM, target);
  check('f5: unreachable target reports unreachable=true', r.unreachable === true && r.reached === false,
    `reached=${r.reached} unreachable=${r.unreachable}`);
  check('f6: unreachable residual = dist - totalLen (mm)', near(r.residualMm, (0.9 - total) * 1000, 0.5),
    `residual=${r.residualMm} mm expected=${((0.9 - total) * 1000).toFixed(1)} mm`);
  check('f7: unreachable chain is straight (bend ~0)', r.perJointBendDeg[1] < 1,
    `elbow bend=${r.perJointBendDeg[1]}°`);
}

// --- 3) chuỗi dài (cột sống / toàn thân) ---
{
  const r = solveFabrikChain(SPINE, [0.1, 1.35, 0.25]);
  check('f8: 5-joint spine chain converges < 1 mm', r.reached && r.residualMm < 1,
    `iterations=${r.iterations} residual=${r.residualMm} mm`);
  const r2 = solveFabrikChain(LONG, [0.3, 0.6, 0.2]);
  check('f9: 8-joint long chain converges < 1 mm', r2.reached && r2.residualMm < 1,
    `iterations=${r2.iterations} residual=${r2.residualMm} mm`);
  check('f10: iterations counted and bounded', r2.iterations >= 1 && r2.iterations <= 20,
    `iterations=${r2.iterations}`);
}

// --- 4) giới hạn khớp: cone limit + hinge violation ---
{
  // Target đòi gập khuỷu ~90° nhưng limit 30° -> cone kẹp, hinge báo vi phạm nếu vượt.
  const r = solveFabrikChain(ARM, [0.3, 1.0, 0.0], { limits: [180, 30, 180] });
  check('f11: cone limit holds (bend <= limit + 0.5)', r.limitsOk && r.perJointBendDeg[1] <= 30.5,
    `elbow bend=${r.perJointBendDeg[1]}° limit=30°`);
  const r2 = solveFabrikChain(ARM, [0.3, 1.0, 0.0], { hingeLimits: { 1: 20 } });
  check('f12: hinge violation reported when bend exceeds hinge max',
    r2.hingeViolations.length === 1 && r2.hingeViolations[0].jointIndex === 1,
    `violations=${JSON.stringify(r2.hingeViolations)} bend=${r2.perJointBendDeg[1]}°`);
  check('f13: no hinge violation when within limit',
    solveFabrikChain(ARM, [0.25, 0.75, 0.1], { hingeLimits: { 1: JOINT_LIMITS.elbow } }).hingeViolations.length === 0);
}

// --- 5) pole bias: khuỷu gập đúng chiều ---
{
  const noPole = solveFabrikChain(ARM, [0.0, 0.7, 0.25]);
  const withPole = solveFabrikChain(ARM, [0.0, 0.7, 0.25], { pole: [0, 0, -1] });
  check('f14: pole bias pushes mid joint toward pole side (-Z)',
    withPole.positions[1][2] < noPole.positions[1][2],
    `midZ noPole=${noPole.positions[1][2].toFixed(3)} withPole=${withPole.positions[1][2].toFixed(3)}`);
  check('f15: pole bias keeps target reached < 1 mm', withPole.reached && withPole.residualMm < 1,
    `residual=${withPole.residualMm} mm`);
}

// --- 6) builders ---
{
  const c = chainFromPositions(ARM, [180, 145, 180]);
  check('f16: chainFromPositions keeps limits', c[1].limitDeg === 145 && c[0].pos[1] === 1.0);
  check('f17: bendAnglesDeg straight = 0, right angle = 90',
    near(bendAnglesDeg(ARM)[1], 0) && near(bendAnglesDeg([[0, 0, 0], [1, 0, 0], [1, 1, 0]])[1], 90, 0.01),
    `straight=${bendAnglesDeg(ARM)[1]} right=${bendAnglesDeg([[0, 0, 0], [1, 0, 0], [1, 1, 0]])[1]}`);
  const joints = [
    { name: 'Hips', position: [0, 0.9, 0] }, { name: 'Spine', position: [0, 1.05, 0] },
    { name: 'Chest', position: [0, 1.2, 0] }, { name: 'Neck', position: [0, 1.35, 0] },
    { name: 'Head', position: [0, 1.5, 0] },
  ];
  const built = chainFromJoints(joints, ['Hips', 'Spine', 'Chest', 'Neck', 'Head']);
  check('f18: chainFromJoints builds 5-joint chain', !built.error && built.chain.length === 5);
  check('f19: chainFromJoints reports missing joint',
    chainFromJoints(joints, ['Hips', 'Spine2']).error === 'missing joint: Spine2');
}

// --- 7) detectChains: boss1, nv2/Mixamo, standard64 ---
{
  const boss1 = ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head', 'Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Hand.L', 'Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Hand.R', 'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toe.L', 'UpperLeg.R', 'LowerLeg.R', 'Foot.R', 'Toe.R'];
  const d1 = detectChains(boss1);
  check('f20: detectChains finds boss1 spine+arms+legs',
    d1.chains.spine.join('/') === 'Hips/Spine/Chest/Neck/Head' && d1.chains.armL.length === 4 && d1.chains.legR.length === 4,
    `spine=[${d1.chains.spine.join(', ')}] missing=[${d1.missing.join(', ')}]`);
  const nv2 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
  const d2 = detectChains(nv2);
  check('f21: detectChains finds nv2/Mixamo spine+arms+legs',
    d2.chains.spine.join('/') === 'Hips/Spine/Spine1/Neck/Head' && d2.chains.armL[2] === 'LeftForeArm' && d2.chains.legL[1] === 'LeftLeg');
  const d3 = detectChains(['Foo', 'Bar']);
  check('f22: detectChains reports all missing on unknown rig',
    Object.keys(d3.chains).length === 0 && d3.missing.length === 5);
  const lims = defaultLimitsForChain(['UpperArm_L', 'ForeArm_L', 'Hand_L'], 'arm');
  check('f23: defaultLimitsForChain gives elbow 145 / wrist 70',
    lims.ForeArm_L === JOINT_LIMITS.elbow && lims.Hand_L === JOINT_LIMITS.wrist,
    `limits=${JSON.stringify(lims)}`);
}

// --- 8) full-body: synthetic standard64 rig, head + 2 hands + 2 feet ---
{
  const J = (name, p) => ({ name, position: p });
  const joints = [
    J('Hips', [0, 0.9, 0]), J('Spine', [0, 1.05, 0]), J('Spine1', [0, 1.2, 0]),
    J('Spine2', [0, 1.3, 0]), J('Chest', [0, 1.4, 0]), J('Neck', [0, 1.5, 0]), J('Head', [0, 1.65, 0]),
    J('Shoulder_L', [0.15, 1.45, 0]), J('UpperArm_L', [0.25, 1.45, 0]), J('ForeArm_L', [0.25, 1.15, 0]), J('Hand_L', [0.25, 0.85, 0]),
    J('Shoulder_R', [-0.15, 1.45, 0]), J('UpperArm_R', [-0.25, 1.45, 0]), J('ForeArm_R', [-0.25, 1.15, 0]), J('Hand_R', [-0.25, 0.85, 0]),
    J('Thigh_L', [0.1, 0.9, 0]), J('Calf_L', [0.1, 0.5, 0]), J('Foot_L', [0.1, 0.1, 0]), J('Toe_L', [0.1, 0.05, 0.1]),
    J('Thigh_R', [-0.1, 0.9, 0]), J('Calf_R', [-0.1, 0.5, 0]), J('Foot_R', [-0.1, 0.1, 0]), J('Toe_R', [-0.1, 0.05, 0.1]),
  ];
  const { chains } = detectChains(joints.map((j) => j.name));
  const out = solveFullBodyIK(joints, chains, {
    head: [0.05, 1.6, 0.15],
    handL: [0.45, 1.2, 0.15], handR: [-0.45, 1.2, 0.15],
    footL: [0.2, 0.1, 0.15], footR: [-0.2, 0.1, 0.15],
  });
  const ok = (name, target) => {
    const r = out.results[name];
    return r && !r.error && r.reached && r.residualMm < 1;
  };
  check('f24: full-body head reaches target < 1 mm', ok('spine', null), `residual=${out.results.spine?.residualMm} mm`);
  check('f25: full-body both hands reach < 1 mm',
    ok('armL') && ok('armR'), `L=${out.results.armL?.residualMm} R=${out.results.armR?.residualMm} mm`);
  check('f26: full-body both feet reach < 1 mm',
    ok('legL') && ok('legR'), `L=${out.results.legL?.residualMm} R=${out.results.legR?.residualMm} mm`);
  check('f27: full-body root Hips unmoved by limb solves',
    near(dist(out.positions.get('Hips'), [0, 0.9, 0]), 0),
    `hips=${JSON.stringify(out.positions.get('Hips'))}`);
}

// --- 9) measureChain: 5 targets, số đo hội tụ ---
{
  const targets = [
    [0.25, 0.75, 0.1], [-0.2, 0.8, 0.1], [0.0, 0.7, 0.3],
    [0.15, 0.9, -0.15], [0.0, 1.0, 0.9], // target 5: không tới được
  ];
  const ms = measureChain(ARM, targets);
  check('f28: measureChain returns one result per target', ms.length === 5);
  check('f29: measureChain reachable targets < 1 mm, last unreachable',
    ms.slice(0, 4).every((m) => m.reached && m.residualMm < 1) && ms[4].unreachable === true,
    `residuals=[${ms.map((m) => m.residualMm).join(', ')}] mm`);
  check('f30: measureChain reports iterations per target',
    ms.every((m) => typeof m.iterations === 'number' && m.iterations >= 0),
    `iterations=[${ms.map((m) => m.iterations).join(', ')}]`);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
