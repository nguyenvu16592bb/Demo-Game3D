// advanced-animation-export.js — dựng track xuất GLB từ clip của trang.
// Pure, no THREE, no DOM — Node-testable. Trang
// (js/advanced-animation.js exportGLB) chuyển kết quả thành
// THREE.QuaternionKeyframeTrack / VectorKeyframeTrack.
// VẤN ĐỀ (audit h3 + M5): exportGLB cũ bỏ track hips-bob (unit 'm')
// và xuất Euler delta thẳng thành quaternion (sai pose trên rig có
// rest rotation khác 0), không adapt clip trước khi xuất.
// Bản này:
//   - giữ track 'm': thành Vector track vị trí TUYỆT ĐỐI (rest pos +
//     (0, offset, 0)) — đúng cách proceduralToAnimationData làm;
//   - rotation: Euler TUYỆT ĐỐI (rest Euler + delta từng trục), lấy
//     mẫu đều 24 fps, hợp nhất thành 1 quaternion track / xương;
//   - track của xương không resolve được (không có trong rig) bị bỏ
//     và liệt kê ở `dropped`.
// resolveBone(trackBoneKey) -> {node, restEulerDeg:[x,y,z],
// restPos:[x,y,z]} | null. Trang truyền resolver map role-key
// (armL...) qua S.mapping, hoặc tên xương thật (clip import) thẳng.
import { eulerToQuatXYZ } from './clip-tracks.js';

function sampleTrackValue(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const s = times[i + 1] - times[i] || 1;
  return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
}

export function buildExportTracks(clip, resolveBone, { fps = 24 } = {}) {
  const dur = (clip && clip.duration) || 0;
  if (!dur || !clip.tracks || !clip.tracks.length) return { tracks: [], dropped: [] };
  const byNode = new Map(); // node -> {restEuler, restPos, rotTracks: [], mTrack}
  const dropped = new Set();
  for (const tr of clip.tracks) {
    const r = resolveBone(tr.bone);
    if (!r) { dropped.add(tr.bone); continue; }
    if (!byNode.has(r.node)) {
      byNode.set(r.node, { restEuler: r.restEulerDeg || [0, 0, 0], restPos: r.restPos || [0, 0, 0], rotTracks: [], mTrack: null });
    }
    const g = byNode.get(r.node);
    if (tr.unit === 'm') { if (!g.mTrack) g.mTrack = tr; continue; }
    g.rotTracks.push(tr);
  }
  const tracks = [];
  const n = Math.max(2, Math.round(dur * fps));
  for (const [node, g] of byNode) {
    const times = [];
    const quats = [];
    const posValues = g.mTrack ? [] : null;
    for (let f = 0; f <= n; f++) {
      const t = (f / n) * dur;
      times.push(t);
      const e = [...g.restEuler];
      for (const tr of g.rotTracks) {
        const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
        e[ai] = g.restEuler[ai] + (sampleTrackValue(tr, t) || 0);
      }
      const q = eulerToQuatXYZ(e);
      quats.push(q[0], q[1], q[2], q[3]);
      if (posValues) {
        const off = sampleTrackValue(g.mTrack, t) || 0;
        posValues.push(g.restPos[0], g.restPos[1] + off, g.restPos[2]);
      }
    }
    tracks.push({ node, type: 'quaternion', times, values: quats });
    if (posValues) tracks.push({ node, type: 'position', times: [...times], values: posValues });
  }
  return { tracks, dropped: [...dropped] };
}
