// cleaner-app.js — Mesh Cleaner (browser only): merge duplicate vertices +
// remove degenerate triangles, then download a cleaned GLB.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from '../js/import.js';

const $ = (id) => document.getElementById(id);
let model = null, cleanedBlob = null;

function countStats(obj) {
  let tris = 0, verts = 0;
  obj.traverse((o) => {
    if (o.isMesh && o.geometry) {
      const g = o.geometry;
      verts += g.attributes.position ? g.attributes.position.count : 0;
      tris += (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3;
    }
  });
  return { tris: Math.round(tris), verts };
}

function removeDegenerate(geo) {
  if (!geo.index) return 0;
  const idx = geo.index.array;
  const pos = geo.attributes.position;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a === b || b === c || a === c) { removed++; continue; }
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    if (Math.hypot(crx, cry, crz) < 1e-12) { removed++; continue; }
    keep.push(a, b, c);
  }
  geo.setIndex(keep);
  return removed;
}

function init() {
  $('btn-open').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const { object, stats } = await loadCharacterFile(f);
      model = object;
      $('result').innerHTML = `<p>${stats.name} — Tris: ${stats.tris.toLocaleString()} · Verts: ${stats.verts.toLocaleString()}</p>`;
      $('btn-clean').disabled = false;
    } catch (err) { $('result').innerHTML = `<p>Không mở được file: ${err.message}</p>`; }
  });
  $('btn-clean').onclick = () => {
    if (!model) return;
    const before = countStats(model);
    let merged = 0, degen = 0;
    model.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return; // never touch skinned meshes
      const beforeVerts = o.geometry.attributes.position.count;
      o.geometry = mergeVertices(o.geometry, 1e-4);
      merged += beforeVerts - o.geometry.attributes.position.count;
      degen += removeDegenerate(o.geometry);
    });
    const after = countStats(model);
    $('result').innerHTML = `<p>Trước: ${before.tris.toLocaleString()} tris · ${before.verts.toLocaleString()} verts</p>
      <p>Sau: ${after.tris.toLocaleString()} tris · ${after.verts.toLocaleString()} verts</p>
      <p>Đã gỡ ${merged.toLocaleString()} đỉnh trùng, ${degen.toLocaleString()} tam giác suy biến. (Skinned mesh không đụng tới.)</p>`;
    $('btn-download').disabled = false;
  };
  $('btn-download').onclick = async () => {
    if (!model) return;
    const out = await new GLTFExporter().parseAsync(model, { binary: true });
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cleaned.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
document.addEventListener('DOMContentLoaded', init);
