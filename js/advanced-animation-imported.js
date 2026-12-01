// advanced-animation-imported.js — chuyển clip của file GLB/FBX nhập
// vào thành clip dạng procedural của trang (để vào select + phát được).
// Pure (chỉ toán quat/euler), no THREE, no DOM — Node-testable.
// VẤN ĐỀ (audit h2): loadCharacterFile trả animations nhưng
// importAndRig bỏ qua — clip của file rigged không bao giờ vào select.
// Chuyển đổi:
//   - track `bone.quaternion` (flat x,y,z,w) -> 3 track Euler deg
//     (trừ rest Euler của xương đó, unwrap liên tục từng trục để
//     không nhảy ±180°) — viewer.applyClipPose cộng delta vào
//     baseRot lúc phát, nên delta = Euler tuyệt đối − rest Euler.
//   - track `bone.position` chỉ giữ cho xương hông (Y offset, unit
//     'm' — hips bob); position của xương khác và scale đều bỏ (viewer
//     không dùng được, mà ghi nhầm thành rotation sẽ sai pose).
//   - track của node không phải xương (mesh...) bị bỏ.
// Clip trả về: {id: 'imported:<file>:<name>', name: '<name> (file)',
// kind: null, form: <form của rig lúc nhập>, sourceFile, imported:
// true, duration, tracks}. form được gắn lúc nhập từ dạng rig đo
// được (xem importAndRig) — không đoán từ tên file.
import { quatToEulerXYZ } from './clip-tracks.js';

// threeClip: {name, duration, tracks: [{name, times, values}]} (shape
// của THREE.AnimationClip). restEulerByBone: {boneName: [x,y,z] deg}.
// restPosByBone: {boneName: [x,y,z]}. hipsBoneName: tên xương hông
// (để giữ position track). Trả proc-clip hoặc null khi clip rỗng.
export function threeClipToProcClip(threeClip, restEulerByBone, restPosByBone, { sourceFile = '', form = 'human', hipsBoneName = null } = {}) {
  if (!threeClip || !Array.isArray(threeClip.tracks) || !threeClip.tracks.length) return null;
  const duration = threeClip.duration || 0;
  if (!(duration > 0)) return null;
  const tracks = [];
  for (const tr of threeClip.tracks) {
    // THREE lưu times/values dạng Float32Array (Array.isArray === false)
    // — chấp nhận mọi array-like, chuẩn hoá thành mảng thường.
    if (!tr || typeof tr.name !== 'string'
      || !tr.times || typeof tr.times.length !== 'number'
      || !tr.values || typeof tr.values.length !== 'number') continue;
    const times = Array.from(tr.times);
    const values = tr.values;
    const dot = tr.name.lastIndexOf('.');
    if (dot < 0) continue;
    const bone = tr.name.slice(0, dot);
    const prop = tr.name.slice(dot + 1);
    if (prop === 'quaternion') {
      const rest = restEulerByBone[bone];
      if (!rest) continue; // node không phải xương của rig này
      const n = times.length;
      if (values.length < n * 4) continue;
      const eulers = [];
      for (let i = 0; i < n; i++) {
        eulers.push(quatToEulerXYZ([values[i * 4], values[i * 4 + 1], values[i * 4 + 2], values[i * 4 + 3]]));
      }
      // Delta so với rest + unwrap liên tục từng trục.
      for (let a = 0; a < 3; a++) {
        let prev = null;
        const deltas = [];
        for (let i = 0; i < n; i++) {
          let v = eulers[i][a] - rest[a];
          if (prev !== null) {
            while (v - prev > 180) v -= 360;
            while (v - prev < -180) v += 360;
          }
          deltas.push(v);
          prev = v;
        }
        tracks.push({ bone, axis: 'xyz'[a], unit: 'deg', times, values: deltas });
      }
    } else if (prop === 'position' && hipsBoneName && bone === hipsBoneName) {
      const rest = restPosByBone[bone];
      if (!rest) continue;
      const n = times.length;
      if (values.length < n * 3) continue;
      tracks.push({
        bone, axis: 'y', unit: 'm', times,
        values: times.map((_, i) => values[i * 3 + 1] - rest[1]),
      });
    }
    // scale + position của xương khác: bỏ (viewer không dùng được).
  }
  if (!tracks.length) return null;
  const baseName = (threeClip.name || 'clip').toString();
  return {
    id: `imported:${sourceFile}:${baseName}`,
    name: `${baseName} (${sourceFile || 'file'})`,
    duration, kind: null, form, sourceFile, imported: true,
    procedural: false, tracks,
  };
}
