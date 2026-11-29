// stl-viewer-app.js — STL Viewer browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js / STLLoader / Viewer via dynamic import.
// Loads .stl ASCII or binary via STLLoader. Volume is estimated from the
// triangle mesh (signed-tetrahedron sum, assumes a closed mesh — labelled
// as an estimate in the UI). Everything runs locally; nothing is uploaded.

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

export function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('detectSTLFormat expects an ArrayBuffer, Uint8Array or Buffer');
}

// 'ascii' when the file starts with "solid" and parses as text, 'binary'
// otherwise. A binary STL whose 80-byte header happens to start with
// "solid" is disambiguated by size: binary length must be 84 + 50*count.
export function detectSTLFormat(buf) {
  const u8 = toU8(buf);
  if (u8.length < 84) return 'ascii';
  const head = String.fromCharCode(...u8.subarray(0, 5));
  if (head !== 'solid') return 'binary';
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = dv.getUint32(80, true);
  if (84 + 50 * count === u8.length) return 'binary';
  return 'ascii';
}

// Signed volume of one triangle (a,b,c) against the origin, in cubic units.
export function triangleSignedVolume(ax, ay, az, bx, by, bz, cx, cy, cz) {
  return (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
}

// Volume of a closed triangle mesh from flat positions (9 numbers per tri)
// or indexed positions + index array. Returns |sum| (absolute volume).
export function computeMeshVolume(positions, indices = null) {
  let vol = 0;
  const tri = (ia, ib, ic) => {
    vol += triangleSignedVolume(
      positions[ia * 3], positions[ia * 3 + 1], positions[ia * 3 + 2],
      positions[ib * 3], positions[ib * 3 + 1], positions[ib * 3 + 2],
      positions[ic * 3], positions[ic * 3 + 1], positions[ic * 3 + 2]);
  };
  if (indices) {
    for (let t = 0; t + 2 < indices.length; t += 3) tri(indices[t], indices[t + 1], indices[t + 2]);
  } else {
    const n = Math.floor(positions.length / 9);
    for (let t = 0; t < n; t++) tri(t * 3, t * 3 + 1, t * 3 + 2);
  }
  return Math.abs(vol);
}

// Axis-aligned bounding box of a flat position array. Returns
// { min: [x,y,z], max: [x,y,z], size: [x,y,z] } or null for empty input.
export function computeBBox(positions) {
  if (!positions || positions.length < 3) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (positions[i + k] < min[k]) min[k] = positions[i + k];
      if (positions[i + k] > max[k]) max[k] = positions[i + k];
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

// Count triangles in an ASCII STL text (lines starting "facet normal").
export function countAsciiSTLFacets(text) {
  let n = 0;
  for (const raw of String(text).split('\n')) {
    if (raw.trim().startsWith('facet normal')) n++;
  }
  return n;
}

// ---------- browser app (guarded: never runs under Node) ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => {
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Lỗi: ' + err.message; t.classList.add('show'); }
    console.error(err);
  });
}

async function initApp() {
  const THREE = await import('three');
  const { Viewer } = await import('./viewer.js');
  const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  let mesh = null, wire = false;

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const applyMode = () => {
    wire = $('mode-wire').checked;
    $('btn-mode').textContent = wire ? 'Đặc (solid)' : 'Khung dây';
    if (mesh) mesh.material.wireframe = wire;
  };
  $('mode-solid').addEventListener('change', applyMode);
  $('mode-wire').addEventListener('change', applyMode);
  $('btn-mode').addEventListener('click', () => {
    $('mode-wire').checked = !$('mode-wire').checked;
    $('mode-solid').checked = !$('mode-wire').checked;
    applyMode();
  });
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('opt-rotate').addEventListener('change', (e) => { viewer.controls.autoRotate = e.target.checked; });
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .stl.',
      'Tiếp theo: xem và xoay mô hình.',
      'Xong — xem thống kê và thể tích ước tính ở cột phải.',
    ][n] || '';
  }

  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const format = detectSTLFormat(buf);
      const geometry = new STLLoader().parse(buf);
      geometry.computeBoundingBox();
      const pos = geometry.attributes.position;
      const tris = Math.round((geometry.index ? geometry.index.count : pos.count) / 3);
      const bbox = computeBBox(pos.array);
      const volume = computeMeshVolume(pos.array, geometry.index ? geometry.index.array : null);
      const mat = new THREE.MeshStandardMaterial({ color: 0x8fb8ff, metalness: 0.1, roughness: 0.6, wireframe: wire });
      mesh = new THREE.Mesh(geometry, mat);
      $('empty-state').style.display = 'none';
      viewer.setObject(mesh);
      $('stl-format').textContent = format === 'ascii'
        ? 'ASCII STL — file văn bản, mỗi mặt ghi rõ pháp tuyến và 3 đỉnh.'
        : 'Binary STL — file nhị phân, header 80 byte + số mặt (uint32) + 50 byte/mặt.';
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + file.name;
      st.classList.remove('bad'); st.classList.add('ok');
      const fmt = (v) => Number(v).toFixed(3);
      $('results').innerHTML = `<div class="stat-grid">
        <div><b>${formatNumber(tris)}</b><span>Tam giác</span></div>
        <div><b>${formatNumber(pos.count)}</b><span>Đỉnh</span></div>
        <div><b>${formatBytes(file.size)}</b><span>Dung lượng file</span></div>
        <div><b>${volume.toFixed(3)}</b><span>Thể tích ước tính (đơn vị³)</span></div>
        <div><b>${bbox ? fmt(bbox.size[0]) : '—'}</b><span>Rộng (X)</span></div>
        <div><b>${bbox ? fmt(bbox.size[1]) : '—'}</b><span>Cao (Y)</span></div>
        <div><b>${bbox ? fmt(bbox.size[2]) : '—'}</b><span>Sâu (Z)</span></div>
        <div><b>${format.toUpperCase()}</b><span>Định dạng STL</span></div>
      </div>
      <p class="muted" style="margin-top:8px">File: ${file.name} · Bao: X [${fmt(bbox.min[0])}, ${fmt(bbox.max[0])}] · Y [${fmt(bbox.min[1])}, ${fmt(bbox.max[1])}] · Z [${fmt(bbox.min[2])}, ${fmt(bbox.max[2])}]. Thể tích là ước tính theo lưới kín — với lưới hở, con số chỉ mang tính tham khảo.</p>`;
      setStep(2);
      toast('Đã tải ' + file.name + ' (' + format + ')');
    } catch (err) {
      console.error(err);
      toast('Không tải được: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });
}
