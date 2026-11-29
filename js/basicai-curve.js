// basicai-curve.js — Bone Chain From Curve (SuperHive Bonera lesson:
// rig hair, ropes and tails by drawing a curve and generating a bone
// chain along it). Pure, no DOM/THREE.
// The chain follows the curve at equal ARC length, so a tight bend does
// not bunch bones. First joint = curve start, last joint = curve end.
import { sampleCatmullRom, arcLengthResample } from './basicai-splineik.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Control points -> a parent-chained bone list.
// controlPoints: at least 2 [x,y,z] points. boneCount: joints - 1.
// Returns {joints, length, segmentLengths, maxMinRatio} — maxMinRatio is
// the longest/shortest segment length (1 = perfectly even spacing).
export function buildBoneChainFromCurve(controlPoints, { boneCount = 5, namePrefix = 'CurveBone', parent = null } = {}) {
  if (!controlPoints || controlPoints.length < 2) {
    return { ok: false, reason: 'need at least 2 control points', joints: [] };
  }
  if (boneCount < 1) {
    return { ok: false, reason: 'boneCount must be >= 1', joints: [] };
  }
  const dense = sampleCatmullRom(controlPoints, 16);
  const pts = arcLengthResample(dense, boneCount + 1);
  const joints = pts.map((p, i) => ({
    name: `${namePrefix}${String(i + 1).padStart(2, '0')}`,
    parent: i === 0 ? parent : `${namePrefix}${String(i).padStart(2, '0')}`,
    position: [...p],
  }));
  const segmentLengths = [];
  let length = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i], pts[i - 1]);
    segmentLengths.push(l);
    length += l;
  }
  const maxMinRatio = segmentLengths.length
    ? Math.max(...segmentLengths) / Math.max(1e-9, Math.min(...segmentLengths))
    : 1;
  return {
    ok: true,
    joints, length, segmentLengths,
    maxMinRatio: +maxMinRatio.toFixed(3),
    start: [...pts[0]], end: [...pts[pts.length - 1]],
  };
}

// Ready-made curves for the page UI (a ponytail arc behind the head, a
// rope hanging from a hand, a tail behind the pelvis). Positions are in
// rig space (feet y=0, height 1 m) — the page scales/translates them to
// the character's world frame.
export function presetCurves(height = 1) {
  return {
    ponytail: {
      label: 'Tóc đuôi ngựa',
      points: [
        [0, 0.92 * height, -0.06 * height],
        [0, 0.82 * height, -0.16 * height],
        [0, 0.68 * height, -0.22 * height],
        [0, 0.52 * height, -0.20 * height],
      ],
    },
    rope: {
      label: 'Dây thừng (tay phải)',
      points: [
        [0.22 * height, 0.48 * height, 0.02 * height],
        [0.26 * height, 0.30 * height, 0.06 * height],
        [0.24 * height, 0.12 * height, 0.04 * height],
      ],
    },
    tail: {
      label: 'Đuôi (sau hông)',
      points: [
        [0, 0.52 * height, -0.12 * height],
        [0, 0.48 * height, -0.28 * height],
        [0.02 * height, 0.40 * height, -0.40 * height],
        [0.05 * height, 0.28 * height, -0.44 * height],
      ],
    },
  };
}
