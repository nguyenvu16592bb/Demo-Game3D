// material-inspector-app.js — Material Inspector browser app (browser only
// for the 3D part). Pure helpers are exported and Node-safe: no static
// `three` import, no top-level DOM access — the browser init only runs when
// `document` exists and loads three.js / loaders / Viewer via dynamic import.
// Imports GLB/glTF/FBX/OBJ, lists every material, and highlights the meshes
// using the selected material (temporary emissive change — the source file
// is never modified). Everything runs locally; nothing is uploaded.

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// THREE.Color-like input ({r,g,b} 0..1, or [r,g,b], or hex number/string)
// -> '#rrggbb'. Returns null when there is no color.
export function hexColor(color) {
  if (color === null || color === undefined) return null;
  let r, g, b;
  if (typeof color === 'number') { r = (color >> 16) & 255; g = (color >> 8) & 255; b = color & 255; }
  else if (typeof color === 'string') {
    if (/^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
    return null;
  } else if (Array.isArray(color)) { [r, g, b] = color.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)); }
  else if (typeof color === 'object' && 'r' in color) {
    r = Math.round(Math.max(0, Math.min(1, color.r)) * 255);
    g = Math.round(Math.max(0, Math.min(1, color.g)) * 255);
    b = Math.round(Math.max(0, Math.min(1, color.b)) * 255);
  } else return null;
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Human label for a THREE material type string.
export function materialTypeLabel(type) {
  const map = {
    MeshStandardMaterial: 'Standard (PBR)',
    MeshPhysicalMaterial: 'Physical (PBR nâng cao)',
    MeshPhongMaterial: 'Phong',
    MeshLambertMaterial: 'Lambert',
    MeshBasicMaterial: 'Basic (không chịu sáng)',
    MeshToonMaterial: 'Toon',
    MeshNormalMaterial: 'Normal',
    MeshDepthMaterial: 'Depth',
    MeshMatcapMaterial: 'Matcap',
    LineBasicMaterial: 'Line',
    PointsMaterial: 'Points',
    SpriteMaterial: 'Sprite',
    ShaderMaterial: 'Shader tùy chỉnh',
  };
  return map[type] || type || '(không rõ)';
}

// Texture-map slots three.js materials expose, in display order.
export const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap', 'envMap'];

// Plain-object description of a material (works on a THREE material or a
// plain record with the same fields — this is what the harness tests).
// Returns { name, type, typeLabel, colorHex, metalness, roughness,
//   opacity, transparent, doubleSided, maps: [{slot, present}], emissiveHex }.
export function describeMaterial(m = {}) {
  const maps = [];
  for (const slot of MAP_SLOTS) {
    if (m[slot]) maps.push({ slot, present: true, name: m[slot].name || m[slot].uuid || '(không tên)' });
  }
  return {
    name: m.name || '(không tên)',
    type: m.type || '(không rõ)',
    typeLabel: materialTypeLabel(m.type),
    colorHex: hexColor(m.color ?? null),
    emissiveHex: hexColor(m.emissive ?? null),
    metalness: typeof m.metalness === 'number' ? m.metalness : null,
    roughness: typeof m.roughness === 'number' ? m.roughness : null,
    opacity: typeof m.opacity === 'number' ? m.opacity : 1,
    transparent: !!m.transparent,
    doubleSided: m.side === 2 || m.side === 'DoubleSide',
    maps,
  };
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
  const $ = (id) => document.getElementById(id);
  // Gắn listener nhập file NGAY, trước khi nạp Viewer/three: dynamic
  // import mất nhiều giây trên máy chậm (đo thật bằng trình duyệt trên
  // trang Compressor: listener chỉ gắn sau ~12 s từ lúc mở trang) — file
  // chọn trước lúc đó mất im lặng vì sự kiện change không fire lại, trang
  // trông như từ chối file. File chọn sớm được xếp hàng + báo
  // "Đang nhập…" ngay, xử lý khi app sẵn sàng.
  let appReady = false;
  let queuedChangeEvent = null;
  const handlePicked = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!appReady) {
      queuedChangeEvent = e;
      const st0 = $('char-status');
      st0.textContent = 'Đang nhập ' + file.name + '…';
      st0.classList.remove('bad', 'ok');
      return;
    }
    onFileInputChange(e);
  };
  $('file-input').addEventListener('change', handlePicked);

  const { Viewer } = await import('./viewer.js');
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  let materials = []; // [{ mat, meshes: [mesh], desc }]
  let highlighted = null; // entry currently highlighted
  let savedEmissive = new Map(); // mesh uuid -> { hex, intensity }

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-clear-hl').addEventListener('click', () => selectMaterial(null));

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một mô hình.',
      'Tiếp theo: chọn một vật liệu trong danh sách.',
      'Xong — chi tiết vật liệu ở cột phải, mesh dùng nó đang được tô sáng.',
    ][n] || '';
  }

  function clearHighlight() {
    // Restore emissive on every mesh we touched (tracked by mesh object).
    for (const [mesh, saved] of savedEmissive.entries()) {
      if (mesh.material?.emissive) {
        mesh.material.emissive.setHex(saved.hex);
        if (saved.intensity !== undefined) mesh.material.emissiveIntensity = saved.intensity;
      }
    }
    savedEmissive = new Map();
    highlighted = null;
    $('btn-clear-hl').disabled = true;
  }

  function selectMaterial(entry) {
    clearHighlight();
    document.querySelectorAll('#mat-list li').forEach((li) => li.classList.remove('selected'));
    if (!entry) {
      $('results').innerHTML = '<p class="muted">Loại vật liệu, màu, các map, metalness/roughness, hai mặt và trong suốt sẽ xuất hiện ở đây khi bạn chọn một vật liệu.</p>';
      return;
    }
    highlighted = entry;
    document.querySelectorAll('#mat-list li').forEach((li) => {
      if (li.dataset.uuid === entry.mat.uuid) li.classList.add('selected');
    });
    for (const mesh of entry.meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (m.uuid !== entry.mat.uuid || !m.emissive) continue;
        if (!savedEmissive.has(mesh)) savedEmissive.set(mesh, { hex: m.emissive.getHex(), intensity: m.emissiveIntensity });
        m.emissive.setHex(0xffcc00);
        m.emissiveIntensity = 1;
      }
    }
    $('btn-clear-hl').disabled = false;
    const d = entry.desc;
    const mapRows = d.maps.length
      ? d.maps.map((mp) => {
          const tex = entry.mat[mp.slot];
          const img = tex?.image;
          const thumb = img && (img instanceof HTMLCanvasElement || img instanceof HTMLImageElement)
            ? `<img class="map-thumb" src="${imgToDataURL(img)}" alt="${mp.slot}">`
            : '';
          return `<tr><td>${mp.slot}</td><td>${thumb}${mp.name}${img?.width ? ` · ${img.width}×${img.height}px` : ''}</td></tr>`;
        }).join('')
      : '<tr><td>Map</td><td>(không có map nào)</td></tr>';
    $('results').innerHTML = '<table class="kv">'
      + `<tr><td>Tên</td><td>${d.name}</td></tr>`
      + `<tr><td>Loại</td><td>${d.typeLabel} (${d.type})</td></tr>`
      + `<tr><td>Màu</td><td>${d.colorHex || '—'} ${d.colorHex ? `<span class="swatch" style="display:inline-block;width:14px;height:14px;border-radius:4px;background:${d.colorHex};border:1px solid var(--border);vertical-align:-2px"></span>` : ''}</td></tr>`
      + `<tr><td>Màu phát sáng</td><td>${d.emissiveHex || '—'}</td></tr>`
      + `<tr><td>Metalness</td><td>${d.metalness ?? '—'}</td></tr>`
      + `<tr><td>Roughness</td><td>${d.roughness ?? '—'}</td></tr>`
      + `<tr><td>Độ mờ (opacity)</td><td>${d.opacity}</td></tr>`
      + `<tr><td>Trong suốt</td><td>${d.transparent ? 'Có' : 'Không'}</td></tr>`
      + `<tr><td>Hai mặt</td><td>${d.doubleSided ? 'Có' : 'Không'}</td></tr>`
      + `<tr><td>Dùng bởi</td><td>${entry.meshes.length} mesh</td></tr>`
      + mapRows
      + '</table><p class="muted" style="margin-top:8px">Các mesh dùng vật liệu này đang được tô sáng màu vàng trong viewport (tạm thời — file gốc không đổi).</p>';
    setStep(2);
  }

  function imgToDataURL(img) {
    try {
      const c = document.createElement('canvas');
      c.width = Math.min(img.width || 56, 112);
      c.height = Math.min(img.height || 56, 112);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } catch { return ''; }
  }

  async function loadModel(file) {
    const buf = await file.arrayBuffer();
    const name = file.name.toLowerCase();
    if (name.endsWith('.glb') || name.endsWith('.gltf')) {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      return gltf.scene;
    }
    if (name.endsWith('.fbx')) {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      return new FBXLoader().parse(buf, '');
    }
    if (name.endsWith('.obj')) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      return new OBJLoader().parse(await file.text());
    }
    throw new Error('Định dạng chưa hỗ trợ: chỉ .glb / .gltf / .fbx / .obj.');
  }

  async function onFileInputChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    // Phản hồi NGAY trước khi parse: FBXLoader.parse chặn main thread
    // nhiều giây với file lớn (đo thật: FBX rigged 7,3 MB ~7 s trên VM
    // kiểm) — không có dòng này trang trông như từ chối im lặng.
    const st0 = $('char-status');
    st0.textContent = 'Đang nhập ' + file.name + '…';
    st0.classList.remove('bad', 'ok');
    toast('Đang nhập ' + file.name + '…');
    await new Promise((r) => setTimeout(r, 30)); // cho trình duyệt vẽ trạng thái rồi mới parse
    try {
      const object = await loadModel(file);
      clearHighlight();
      materials = [];
      const byUuid = new Map();
      let skinnedMeshes = 0, bones = 0;
      object.traverse((o) => {
        if (o.isBone) bones++;
        if (o.isSkinnedMesh) skinnedMeshes++;
        if (!o.isMesh && !o.isSkinnedMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if (!byUuid.has(m.uuid)) {
            const entry = { mat: m, meshes: [], desc: describeMaterial(m) };
            byUuid.set(m.uuid, entry);
            materials.push(entry);
          }
          if (!byUuid.get(m.uuid).meshes.includes(o)) byUuid.get(m.uuid).meshes.push(o);
        }
      });
      $('empty-state').style.display = 'none';
      viewer.setObject(object);
      $('mat-list').innerHTML = materials.length
        ? materials.map((en) => `<li data-uuid="${en.mat.uuid}"><span class="swatch" style="background:${en.desc.colorHex || '#888'}"></span><b>${en.desc.name}</b><div class="meta">${en.desc.typeLabel} · ${en.meshes.length} mesh · ${en.desc.maps.length} map</div></li>`).join('')
        : '<li class="muted">Mô hình này không có vật liệu nào.</li>';
      document.querySelectorAll('#mat-list li[data-uuid]').forEach((li) => {
        li.addEventListener('click', () => selectMaterial(materials.find((en) => en.mat.uuid === li.dataset.uuid)));
      });
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + file.name;
      st.classList.remove('bad'); st.classList.add('ok');
      setStep(1);
      // File rigged được xử lý như file thường: liệt kê vật liệu trên mesh
      // (kể cả SkinnedMesh), skin/binding không bị thay đổi — ghi rõ để
      // user không tưởng file bị từ chối hay bị sửa.
      const rigNote = skinnedMeshes > 0 ? ` · file đã rig (${bones} khớp) — chỉ liệt kê vật liệu, skin không đổi` : '';
      toast(`Đã tải ${file.name} — ${materials.length} vật liệu${rigNote}`);
    } catch (err) {
      console.error(err);
      const st = $('char-status');
      st.textContent = 'Không tải được: ' + err.message;
      st.classList.remove('ok'); st.classList.add('bad');
      toast('Không tải được: ' + err.message);
    } finally {
      e.target.value = '';
    }
  }

  // App đã sẵn sàng: xử lý file đã xếp hàng lúc chờ nạp Viewer (nếu có).
  appReady = true;
  if (queuedChangeEvent) { const ev = queuedChangeEvent; queuedChangeEvent = null; onFileInputChange(ev); }
}
