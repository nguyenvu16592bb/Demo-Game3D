// analyzer-app.js — Model Analyzer (browser only). Reuses import + rig checks.
import { loadCharacterFile } from '../js/import.js';
import { checkNeckHeadGeometry } from '../js/rig.js';

const $ = (id) => document.getElementById(id);

function checkWeightAttrs(obj) {
  let verts = 0, unweighted = 0, maxDev = 0, checked = 0;
  obj.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry;
    const sw = g.attributes.skinWeight, si = g.attributes.skinIndex;
    if (!sw || !si) return;
    for (let i = 0; i < sw.count; i++) {
      verts++;
      let sum = 0, wmax = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); sum += w; wmax = Math.max(wmax, w); }
      if (wmax === 0) unweighted++;
      maxDev = Math.max(maxDev, Math.abs(sum - 1));
      checked++;
    }
  });
  return { verts, unweighted, maxDev, checked };
}

function init() {
  $('btn-open').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const { object, stats } = await loadCharacterFile(f);
      const neck = checkNeckHeadGeometry(stats.positions, stats.height);
      const w = checkWeightAttrs(object);
      const issues = [];
      if (stats.skinnedMeshes === 0) issues.push(['High', 'Không có skinned mesh — nhân vật chưa rig, cần tạo skeleton trước (Animation Tool → Tạo bộ xương & Skin).']);
      if (stats.tris > 50000) issues.push(['Medium', `Tris cao (${stats.tris.toLocaleString()}) — cân nhắc tối ưu / LOD trước khi dùng trong game.`]);
      if (Math.abs(stats.feetMinY) > 0.01) issues.push(['Medium', `Chân không chạm đất (min Y = ${stats.feetMinY.toFixed(3)} m).`]);
      if (!neck.usable) issues.push(['Critical', neck.error]);
      if (w.checked && w.unweighted > 0) issues.push(['High', `${w.unweighted}/${w.verts} đỉnh chưa có trọng số.`]);
      if (w.checked && w.maxDev > 0.001) issues.push(['High', `Skin weights lệch khỏi 1.0 tối đa ${w.maxDev.toFixed(4)}.`]);
      if (stats.bones.length > 0 && stats.bones.length < 15) issues.push(['Medium', `Chỉ có ${stats.bones.length} xương — rig có thể thiếu tay/chân.`]);
      $('result').innerHTML = `
        <h2>${stats.name} — ${(stats.size / 1024).toFixed(0)} KB</h2>
        <p>Meshes: ${stats.meshes} · Skinned meshes: ${stats.skinnedMeshes} · Tris: ${stats.tris.toLocaleString()} · Verts: ${stats.verts.toLocaleString()}</p>
        <p>Height: ${stats.height.toFixed(2)} m · Feet min Y: ${stats.feetMinY.toFixed(3)} m · Joints: ${stats.jointCount}</p>
        <p>Neck geometry: ${neck.neck.max} verts trong 0.05 m · Head geometry: ${neck.head.max} verts trong 0.05 m</p>
        <p>Skin weights: ${w.checked ? `${w.verts} verts, unweighted ${w.unweighted}, maxDev ${w.maxDev.toFixed(4)}` : 'không có skin (mesh-only)'}</p>
        <h3>Vấn đề (${issues.length})</h3>
        ${issues.length ? `<ul>${issues.map(([s, x]) => `<li>[${s}] ${x}</li>`).join('')}</ul>` : '<p>✓ Không phát hiện vấn đề cơ bản.</p>'}
        <p><a href="animation.html">Mở trong Animation Tool →</a></p>`;
    } catch (err) {
      $('result').innerHTML = `<p>Không mở được file: ${err.message}</p>`;
    }
  });
}
document.addEventListener('DOMContentLoaded', init);
