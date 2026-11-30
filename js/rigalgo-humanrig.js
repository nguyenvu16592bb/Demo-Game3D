// rigalgo-humanrig.js — HumanRig-STYLE prior-guided skeleton estimation
// (pure). HONEST SCOPE, stated in the UI and docs: the real HumanRig
// uses a Mesh-Skeleton Mutual Attention Network trained on 11,000+
// T-pose meshes — it cannot run in a browser. What this module DOES
// implement, faithfully to the published principle, is the PRIOR +
// COARSE-TO-FINE loop without learned weights:
//   1. 2D prior: the mesh is projected onto its front plane (x-y
//      silhouette); 2D joint positions are estimated from the silhouette
//      width profile (head top, neck narrowing, shoulder width, arm/leg
//      columns, waist/hip narrowing).
//   2. Lift to 3D: each 2D joint gets the mean depth (z) of the mesh
//      vertices near its (x, y) estimate.
//   3. Coarse-to-fine refinement ("mutual attention" by distance):
//      each joint moves toward the distance-weighted centroid of the
//      vertices near it — first a wide radius (coarse), then a narrow
//      radius (fine). Two passes; the mean movement per pass is reported,
//      so the refinement is measured, not asserted.
// Returns the 2D prior, the lifted 3D joints and the refined joints, so
// the page can show before/after and the test can measure the change.
import { generateRig } from './rig.js';
import { sub, len } from './rigalgo-math.js';

export const PRIOR_JOINTS = [
  'Head', 'Neck01', 'Chest', 'Spine01', 'Pelvis',
  'Clavicle_L', 'Clavicle_R', 'UpperArm_L', 'UpperArm_R',
  'ForeArm_L', 'ForeArm_R', 'Hand_L', 'Hand_R',
  'Thigh_L', 'Thigh_R', 'Calf_L', 'Calf_R', 'Foot_L', 'Foot_R',
];
const PARENT_OF = {
  Head: 'Neck01', Neck01: 'Chest', Chest: 'Spine01', Spine01: 'Pelvis', Pelvis: null,
  Clavicle_L: 'Chest', Clavicle_R: 'Chest',
  UpperArm_L: 'Clavicle_L', UpperArm_R: 'Clavicle_R',
  ForeArm_L: 'UpperArm_L', ForeArm_R: 'UpperArm_R',
  Hand_L: 'ForeArm_L', Hand_R: 'ForeArm_R',
  Thigh_L: 'Pelvis', Thigh_R: 'Pelvis',
  Calf_L: 'Thigh_L', Calf_R: 'Thigh_R',
  Foot_L: 'Calf_L', Foot_R: 'Calf_R',
};

// Width profile: for height bands, [minX, maxX] of the silhouette.
function widthProfile(positions, height, bands = 40) {
  const prof = [];
  for (let b = 0; b < bands; b++) {
    const y0 = (b / bands) * height, y1 = ((b + 1) / bands) * height;
    let minX = Infinity, maxX = -Infinity, n = 0;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const y = positions[i + 1];
      if (y >= y0 && y < y1) {
        minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]); n++;
      }
    }
    prof.push({ y: (y0 + y1) / 2, minX: n ? minX : null, maxX: n ? maxX : null, width: n ? maxX - minX : 0, n });
  }
  return prof;
}

function bandAt(prof, y) {
  let best = prof[0];
  for (const b of prof) if (Math.abs(b.y - y) < Math.abs(best.y - y)) best = b;
  return best;
}

// Arm column centre: mean x of verts on one side within a height band.
function sideCenter(positions, y0, y1, side, minAbsX) {
  let s = 0, n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1];
    if (y >= y0 && y < y1 && Math.sign(x) === side && Math.abs(x) >= minAbsX) { s += x; n++; }
  }
  return n ? s / n : null;
}

export function estimate2DPrior(positions, height) {
  const H = height || 1;
  const prof = widthProfile(positions, H);
  const cx = 0; // character centred on x=0 (rig space, feet at y=0)
  const headBand = bandAt(prof, 0.90 * H);
  const neckBand = bandAt(prof, 0.81 * H);
  const shoulderBand = bandAt(prof, 0.78 * H);
  const hipBand = bandAt(prof, 0.52 * H);
  const P = {};
  P.Head = [cx, 0.92 * H];
  P.Neck01 = [cx, 0.81 * H];
  P.Chest = [cx, 0.74 * H];
  P.Spine01 = [cx, 0.62 * H];
  P.Pelvis = [cx, 0.52 * H];
  const shHalf = shoulderBand.width ? shoulderBand.width / 2 : 0.14 * H;
  P.Clavicle_L = [shHalf * 0.75, 0.78 * H];
  P.Clavicle_R = [-shHalf * 0.75, 0.78 * H];
  P.UpperArm_L = [sideCenter(positions, 0.72 * H, 0.80 * H, 1, 0.10 * H) ?? 0.16 * H, 0.76 * H];
  P.UpperArm_R = [sideCenter(positions, 0.72 * H, 0.80 * H, -1, 0.10 * H) ?? -0.16 * H, 0.76 * H];
  P.ForeArm_L = [sideCenter(positions, 0.58 * H, 0.68 * H, 1, 0.10 * H) ?? 0.20 * H, 0.63 * H];
  P.ForeArm_R = [sideCenter(positions, 0.58 * H, 0.68 * H, -1, 0.10 * H) ?? -0.20 * H, 0.63 * H];
  P.Hand_L = [sideCenter(positions, 0.44 * H, 0.54 * H, 1, 0.10 * H) ?? 0.22 * H, 0.49 * H];
  P.Hand_R = [sideCenter(positions, 0.44 * H, 0.54 * H, -1, 0.10 * H) ?? -0.22 * H, 0.49 * H];
  P.Thigh_L = [0.06 * H, 0.50 * H];
  P.Thigh_R = [-0.06 * H, 0.50 * H];
  P.Calf_L = [sideCenter(positions, 0.24 * H, 0.32 * H, 1, 0.02 * H) ?? 0.07 * H, 0.28 * H];
  P.Calf_R = [sideCenter(positions, 0.24 * H, 0.32 * H, -1, 0.02 * H) ?? -0.07 * H, 0.28 * H];
  P.Foot_L = [sideCenter(positions, 0.02 * H, 0.10 * H, 1, 0.02 * H) ?? 0.07 * H, 0.06 * H];
  P.Foot_R = [sideCenter(positions, 0.02 * H, 0.10 * H, -1, 0.02 * H) ?? -0.07 * H, 0.06 * H];
  return {
    prior2D: P,
    silhouette: {
      headWidth: headBand.width, neckWidth: neckBand.width,
      shoulderWidth: shoulderBand.width, hipWidth: hipBand.width,
    },
  };
}

// Lift a 2D prior to 3D: z = mean z of verts near the (x, y) estimate.
export function liftPriorTo3D(positions, prior2D, height) {
  const H = height || 1;
  const radius = 0.06 * H;
  const joints = [];
  for (const name of PRIOR_JOINTS) {
    const [x, y] = prior2D[name];
    let sz = 0, n = 0;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const dx = positions[i] - x, dy = positions[i + 1] - y;
      if (dx * dx + dy * dy <= radius * radius) { sz += positions[i + 2]; n++; }
    }
    joints.push({ name, parent: PARENT_OF[name], position: [x, y, n ? sz / n : 0], support: n });
  }
  return joints;
}

// Coarse-to-fine refinement: each joint moves toward the
// distance-weighted centroid of nearby verts. Pass 1 radius 0.10H
// (coarse), pass 2 radius 0.06H (fine). Returns refined joints + the
// mean movement per pass (measured, in metres).
export function refineJointsCoarseToFine(positions, joints, height, passes = 2) {
  const H = height || 1;
  const radii = [0.10 * H, 0.06 * H, 0.04 * H];
  let cur = joints.map((j) => ({ ...j, position: [...j.position] }));
  const movements = [];
  for (let pass = 0; pass < passes; pass++) {
    const radius = radii[Math.min(pass, radii.length - 1)];
    let total = 0;
    const next = cur.map((j) => {
      let sx = 0, sy = 0, sz = 0, sw = 0;
      for (let i = 0; i + 2 < positions.length; i += 3) {
        const dx = positions[i] - j.position[0], dy = positions[i + 1] - j.position[1], dz = positions[i + 2] - j.position[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > radius * radius) continue;
        const w = 1 / (1 + d2 / (0.02 * H) ** 2); // distance attention
        sx += w * positions[i]; sy += w * positions[i + 1]; sz += w * positions[i + 2]; sw += w;
      }
      if (sw <= 0) return j;
      const np = [sx / sw, sy / sw, sz / sw];
      total += len(sub(np, j.position));
      return { ...j, position: np };
    });
    movements.push(+(total / cur.length).toFixed(5));
    cur = next;
  }
  return { joints: cur, movements };
}

export function humanRigPipeline(positions, height) {
  const H = height || 1;
  const { prior2D, silhouette } = estimate2DPrior(positions, H);
  const lifted = liftPriorTo3D(positions, prior2D, H);
  const { joints: refined, movements } = refineJointsCoarseToFine(positions, lifted, H, 2);
  // Deviation vs the fixed template (reference only — the prior method
  // is supposed to FOLLOW the mesh, not the template).
  const tpl = generateRig('standard64', H);
  const byName = new Map(tpl.joints.map((j) => [j.name, j]));
  let sum = 0, matched = 0;
  for (const j of refined) {
    const t = byName.get(j.name);
    if (!t) continue;
    sum += len(sub(j.position, t.position)); matched++;
  }
  return {
    method: 'humanrig-prior-2d-to-3d', jointCount: refined.length,
    prior2D, silhouette, lifted, refined, movements,
    meanDeviationVsTemplate: matched ? +(sum / matched).toFixed(4) : null,
  };
}
