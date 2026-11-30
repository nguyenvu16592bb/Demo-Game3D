// rigalgo-ik-compare.js — one chain, three solvers, one table (pure).
// Builds the right-arm chain from a generateRig() joint list
// (Clavicle_R -> UpperArm_R -> ForeArm_R -> Hand_R) with per-joint bend
// limits, then runs CCD, FABRIK and Jacobian-DLS on the SAME target and
// returns comparable rows: iterations, time, final error, limit
// compliance and motion jerk. The page and the Node test share this.
import { generateRig } from './rig.js';
import { solveCCD } from './rigalgo-ccd.js';
import { solveFABRIK } from './rigalgo-fabrik.js';
import { solveJacobianDLS } from './rigalgo-jacobian.js';
import { len, sub } from './rigalgo-math.js';

export const ARM_CHAIN = ['Clavicle_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R'];
// Max bend (deg) between consecutive segments at each joint.
export const ARM_LIMITS = { Clavicle_R: 90, UpperArm_R: 130, ForeArm_R: 150, Hand_R: 180 };

export function buildArmChain(joints, names = ARM_CHAIN, limits = ARM_LIMITS) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const chain = [];
  for (const name of names) {
    const j = byName.get(name);
    if (!j) return { error: 'missing joint ' + name, chain: null };
    chain.push({ name, pos: [...j.position], limitDeg: limits[name] ?? 180 });
  }
  return { chain, error: null };
}

export function standard64ArmChain(height = 1.0) {
  const rig = generateRig('standard64', height);
  return buildArmChain(rig.joints);
}

// Three preset targets (in character space, arm on the -x side):
// in-reach: comfortably inside the workspace; out-of-reach: beyond the
// total chain length; near-singularity: almost fully extended, where the
// Jacobian is at its worst and CCD/FABRIK must not overshoot.
export function ikPresetTargets(chain) {
  const root = chain[0].pos, end = chain[chain.length - 1].pos;
  let totalLen = 0;
  for (let i = 0; i + 1 < chain.length; i++) totalLen += len(sub(chain[i + 1].pos, chain[i].pos));
  const dir = [end[0] - root[0], end[1] - root[1], end[2] - root[2]];
  const dl = len(dir) || 1;
  const u = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  return {
    inReach: { label: 'Trong tầm', target: [end[0] - 0.08, end[1] + 0.10, end[2] + 0.12] },
    outOfReach: { label: 'Ngoài tầm', target: [root[0] + u[0] * (totalLen + 0.30), root[1] + u[1] * (totalLen + 0.30), root[2] + u[2] * (totalLen + 0.30) + 0.05] },
    nearSingularity: { label: 'Gần kỳ dị (duỗi thẳng)', target: [root[0] + u[0] * (totalLen - 0.005), root[1] + u[1] * (totalLen - 0.005), root[2] + u[2] * (totalLen - 0.005)] },
    totalLen,
  };
}

export function compareIK(chain, target) {
  const ccd = solveCCD(chain, target);
  const fabrik = solveFABRIK(chain, target);
  const jac = solveJacobianDLS(chain, target);
  const rows = [ccd, fabrik, jac].map((r) => ({
    solver: r.solver,
    iterations: r.iterations,
    timeMs: r.timeMs,
    errorMm: +(r.error * 1000).toFixed(2),
    reached: r.reached,
    limitsOk: r.limitsOk,
    jerkDeg: r.jerkDeg,
    perJointBendDeg: r.perJointBendDeg,
    positions: r.positions,
  }));
  return { target: [...target], rows };
}
