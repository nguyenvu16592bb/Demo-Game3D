// bvh-to-solved.mjs — dựng lại solved clip từ BVH CMU đã xuất (dùng chung cho các script kiểm team2).
import fs from 'node:fs';
import { quatToEulerXYZ } from '../../Demo-Game3D/js/clip-tracks.js';

export function parseBVHToSolved(path) {
  const txt = fs.readFileSync(path, 'utf8');
  const [hier, mot] = txt.split('MOTION');
  const joints = []; const parents = {}; const offs = {};
  const par = [];
  const lines = hier.split("\n");
  for (const ln of lines) {
    const s = ln.trim();
    const m = s.match(/^(ROOT|JOINT)\s+(\S+)/);
    if (m) { joints.push(m[2]); parents[m[2]] = par.length ? par[par.length - 1] : null; par.push(m[2]); }
    else if (s.startsWith('End Site')) par.push(null);
    else if (s === '}') { if (par.length) par.pop(); }
  }
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(ROOT|JOINT)\s+(\S+)/);
    if (m) {
      for (let j = i; j < Math.min(i + 4, lines.length); j++) {
        const om = lines[j].match(/^\s*OFFSET\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
        if (om) { offs[m[2]] = [parseFloat(om[1]), parseFloat(om[2]), parseFloat(om[3])]; break; }
      }
    }
  }
  const chans = [...hier.matchAll(/CHANNELS\s+\d+\s+([^\n}]+)/g)].map((m) => m[1].trim().split(/\s+/));
  const mo = mot.match(/Frames:\s*(\d+)\s+Frame Time:\s*([0-9.]+)/);
  const frames = parseInt(mo[1], 10); const ft = parseFloat(mo[2]);
  const body = mot.slice(mo.index + mo[0].length).trim().split(/\s+/);
  const nch = chans.reduce((a, c) => a + c.length, 0);
  const vals = body.slice(0, frames * nch).map(Number);
  // absolute rest positions (T-pose)
  const absPos = {};
  const visit = (jn) => {
    if (absPos[jn]) return absPos[jn];
    const p = parents[jn];
    const o = offs[jn] || [0, 0, 0];
    absPos[jn] = p ? [0, 1, 2].map((a) => visit(p)[a] + o[a]) : [...o];
    return absPos[jn];
  };
  joints.forEach(visit);
  const solvedJoints = joints.map((name) => ({ name, parent: parents[name], position: absPos[name] }));
  // frames: ZYX euler -> quat -> XYZ euler (định dạng solved)
  const outFrames = [];
  for (let f = 0; f < frames; f++) {
    const row = vals.slice(f * nch, (f + 1) * nch);
    let col = 0;
    const rotations = {};
    const rootPos = [row[0], row[1], row[2]];
    col = 3;
    for (let j = 0; j < joints.length; j++) {
      const z = row[col], y = row[col + 1], x = row[col + 2];
      col += 3;
      // ZYX: q = qz * qy * qx (tự dựng quat trực tiếp):
      const cz = Math.cos((z * Math.PI / 180) / 2), sz = Math.sin((z * Math.PI / 180) / 2);
      const cy = Math.cos((y * Math.PI / 180) / 2), sy = Math.sin((y * Math.PI / 180) / 2);
      const cx = Math.cos((x * Math.PI / 180) / 2), sx = Math.sin((x * Math.PI / 180) / 2);
      const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
      const qz = [0, 0, sz, cz], qy = [0, sy, 0, cy], qx = [sx, 0, 0, cx];
      const qq = qmul(qmul(qz, qy), qx);
      rotations[joints[j]] = quatToEulerXYZ(qq);
    }
    outFrames.push({ time: f * ft, rootPos, rotations });
  }
  return { name: 'video1', fps: Math.round(1 / ft), duration: (frames - 1) * ft, frames: outFrames, joints: solvedJoints, audit: null, stats: { estimated_height_m: 1.514 } };
}
