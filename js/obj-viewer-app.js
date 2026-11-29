// obj-viewer-app.js — OBJ Viewer browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js / OBJLoader / MTLLoader / Viewer via dynamic import.
// Loads .obj, optionally with a .mtl (+ textures) selected in the same pick.
// Everything runs locally; nothing is uploaded.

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

// Count geometry + structure of an .obj text file, line by line.
// Faces are triangulated the way three.js OBJLoader does: an n-gon face
// contributes (n - 2) triangles.
export function parseOBJCounts(text) {
  let vertices = 0, normals = 0, uvs = 0, faces = 0, tris = 0;
  const objects = new Set(), groups = new Set(), materials = new Set();
  let curObject = null, curGroup = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [kw, ...rest] = line.split(/\s+/);
    if (kw === 'v') vertices++;
    else if (kw === 'vn') normals++;
    else if (kw === 'vt') uvs++;
    else if (kw === 'f') {
      faces++;
      const n = rest.filter(Boolean).length;
      if (n >= 3) tris += n - 2;
    } else if (kw === 'o') { curObject = rest.join(' '); objects.add(curObject); }
    else if (kw === 'g') { curGroup = rest.join(' '); groups.add(curGroup); }
    else if (kw === 'usemtl') materials.add(rest.join(' '));
  }
  return { vertices, normals, uvs, faces, tris, objects: objects.size, groups: groups.size, materials: [...materials] };
}

// Material names declared in an .mtl text file (lines starting "newmtl ").
export function parseMTLNames(text) {
  const names = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line.startsWith('newmtl ')) names.push(line.slice(7).trim());
  }
  return names;
}

// The .mtl file an .obj text refers to (mtllib line), or null.
export function objMTLRef(text) {
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line.startsWith('mtllib ')) return line.slice(7).trim().split(/\s+/)[0] || null;
  }
  return null;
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
  const { Viewer } = await import('./viewer.js');
  const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
  const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  let wire = false;

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const setWire = (v) => {
    wire = v;
    $('opt-wire').checked = v;
    $('btn-wire2').classList.toggle('on', v);
    if (viewer.model) viewer.setDisplayMode(v ? 'wireframe' : 'material');
  };
  $('opt-wire').addEventListener('change', (e) => setWire(e.target.checked));
  $('btn-wire2').addEventListener('click', () => setWire(!wire));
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
      'Tiếp theo: nhập một file .obj.',
      'Tiếp theo: xem và xoay mô hình.',
      'Xong — xem thống kê và vật liệu ở cột phải.',
    ][n] || '';
  }

  $('file-input').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    $('file-list').innerHTML = files.map((f) => `<li>${f.name} — ${formatBytes(f.size)}</li>`).join('');
    const objFile = files.find((f) => /\.obj$/i.test(f.name));
    if (!objFile) { toast('Hãy chọn file .obj.'); return; }
    try {
      const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
      const objText = await objFile.text();
      const mtlRef = objMTLRef(objText);
      const mtlFile = mtlRef ? byName.get(decodeURIComponent(mtlRef.split('/').pop()).toLowerCase()) : files.find((f) => /\.mtl$/i.test(f.name));
      let materials = null;
      if (mtlFile) {
        const texUrls = new Map(files.map((f) => [f.name.toLowerCase(), URL.createObjectURL(f)]));
        const { LoadingManager } = await import('three');
        const manager = new LoadingManager();
        manager.setURLModifier((url) => {
          const base = decodeURIComponent(url.split('/').pop().split('?')[0]).toLowerCase();
          return texUrls.get(base) || url;
        });
        materials = new MTLLoader(manager).parse(await mtlFile.text(), '');
        materials.preload();
      }
      const loader = new OBJLoader();
      if (materials) loader.setMaterials(materials);
      const obj = loader.parse(objText);
      const counts = parseOBJCounts(objText);
      // Real rendered stats from the loaded object (may differ from the
      // text count when the loader merges groups).
      let tris = 0, verts = 0, meshes = 0;
      const matNames = new Set();
      obj.traverse((o) => {
        if (o.isMesh) {
          meshes++;
          const g = o.geometry;
          if (g?.attributes?.position) {
            verts += g.attributes.position.count;
            tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
          }
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) if (m?.name) matNames.add(m.name);
        }
      });
      $('empty-state').style.display = 'none';
      viewer.setObject(obj);
      if (wire) viewer.setDisplayMode('wireframe');
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + objFile.name;
      st.classList.remove('bad'); st.classList.add('ok');
      $('results').innerHTML = `<div class="stat-grid">
        <div><b>${formatNumber(tris)}</b><span>Tam giác (hiển thị)</span></div>
        <div><b>${formatNumber(verts)}</b><span>Đỉnh</span></div>
        <div><b>${meshes}</b><span>Mesh</span></div>
        <div><b>${counts.objects}</b><span>Object (o)</span></div>
        <div><b>${counts.groups}</b><span>Nhóm (g)</span></div>
        <div><b>${counts.faces}</b><span>Mặt (f) trong file</span></div>
        <div><b>${formatNumber(counts.tris)}</b><span>Tam giác (đếm từ file)</span></div>
        <div><b>${formatBytes(objFile.size)}</b><span>Dung lượng file</span></div>
      </div>
      <p class="muted" style="margin-top:8px">File: ${objFile.name} · ${counts.vertices.toLocaleString('en-US')} đỉnh v, ${counts.normals.toLocaleString('en-US')} pháp tuyến vn, ${counts.uvs.toLocaleString('en-US')} UV vt.${mtlRef ? ` Tham chiếu .mtl: ${mtlRef}${mtlFile ? '' : ' (không chọn kèm — dùng vật liệu mặc định)'}` : ' Không tham chiếu file .mtl.'}</p>`;
      const names = [...matNames].length ? [...matNames] : counts.materials;
      $('mat-list').innerHTML = names.length
        ? names.map((n) => `<li><span class="swatch" style="background:#888"></span>${n}<div class="meta">Vật liệu trong file .obj${materials ? ' (đã nạp .mtl)' : ' (chưa nạp .mtl — màu mặc định)'}</div></li>`).join('')
        : '<li class="muted">File này không khai báo vật liệu nào.</li>';
      setStep(2);
      toast('Đã tải ' + objFile.name);
    } catch (err) {
      console.error(err);
      toast('Không tải được: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });
}
