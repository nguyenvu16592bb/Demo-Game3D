// model-statistics-app.js — Model Statistics browser app (browser only for
// the 3D part). Pure helpers are exported and Node-safe: no static `three`
// import, no top-level DOM access — the browser init only runs when
// `document` exists and loads three.js / loaders / Viewer via dynamic import.
// Imports GLB/glTF/FBX/OBJ/STL and measures a full stats table.
// Draw calls and memory are ESTIMATES (labelled as such in the UI):
//   draw calls = one per mesh–material pair;
//   memory = positions + normals + UVs + indices (+ skin weights) at GPU
//   sizes, not counting compressed texture bytes inside the file.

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

export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return '—';
  const m = Math.floor(seconds / 60), s = seconds - m * 60;
  return m > 0 ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${s.toFixed(2)} s`;
}

// Estimated draw calls: one per mesh–material pair. `pairs` is the counted
// number of (mesh, material) combinations; falls back to mesh count.
export function estimateDrawCalls({ meshes = 0, materialPairs = null } = {}) {
  if (materialPairs !== null && materialPairs !== undefined) return Math.max(0, Math.round(materialPairs));
  return Math.max(0, Math.round(meshes));
}

// Estimated GPU geometry memory in bytes (positions 12 B + normals 12 B +
// UVs 8 B per vertex when present, indices 4 B per index when indexed,
// skin joints+weights 8 B per vertex when skinned). Textures excluded.
export function estimateMemoryBytes({ verts = 0, tris = 0, hasNormals = true, hasUVs = true, hasSkin = false, indexed = true } = {}) {
  const perVert = 12 + (hasNormals ? 12 : 0) + (hasUVs ? 8 : 0) + (hasSkin ? 8 : 0);
  const indices = indexed ? tris * 3 : 0;
  return Math.max(0, Math.round(verts * perVert + indices * 4));
}

// Full stats table from measured inputs. `bbox` is { min:[x,y,z], max:[x,y,z] }
// or null. Returns rows ready to render: [{ label, value }].
export function summarizeModel(input = {}) {
  const {
    fileName = '(không tên)', fileSize = 0, format = '—',
    tris = 0, verts = 0, meshes = 0, nodes = 0, skinnedMeshes = 0,
    materials = 0, textures = 0, materialPairs = null,
    animations = [], bones = 0, bbox = null,
    hasNormals = true, hasUVs = true, hasSkin = false, indexed = true,
  } = input;
  const drawCalls = estimateDrawCalls({ meshes, materialPairs });
  const memBytes = estimateMemoryBytes({ verts, tris, hasNormals, hasUVs, hasSkin, indexed });
  const totalAnimDuration = animations.reduce((s, a) => s + (a.duration || 0), 0);
  const rows = [
    { label: 'File', value: fileName },
    { label: 'Định dạng', value: format },
    { label: 'Dung lượng file', value: formatBytes(fileSize) },
    { label: 'Tam giác', value: formatNumber(tris) },
    { label: 'Đỉnh', value: formatNumber(verts) },
    { label: 'Mesh', value: formatNumber(meshes) },
    { label: 'Mesh đã rig (skinned)', value: formatNumber(skinnedMeshes) },
    { label: 'Node', value: formatNumber(nodes) },
    { label: 'Vật liệu', value: formatNumber(materials) },
    { label: 'Texture', value: formatNumber(textures) },
    { label: 'Draw call (ước tính)', value: formatNumber(drawCalls) },
    { label: 'Hoạt ảnh', value: formatNumber(animations.length) },
    { label: 'Tổng thời lượng hoạt ảnh', value: formatDuration(totalAnimDuration) },
    { label: 'Xương (bone)', value: formatNumber(bones) },
    { label: 'Bộ nhớ hình học (ước tính)', value: formatBytes(memBytes) },
  ];
  if (bbox) {
    const size = [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]];
    rows.push(
      { label: 'Kích thước bao (X × Y × Z)', value: `${size[0].toFixed(3)} × ${size[1].toFixed(3)} × ${size[2].toFixed(3)} m` },
      { label: 'Chiều cao (Y)', value: `${size[1].toFixed(3)} m` },
      { label: 'Đáy thấp nhất (Y min)', value: `${bbox.min[1].toFixed(3)} m` },
    );
  } else {
    rows.push({ label: 'Kích thước bao', value: '—' });
  }
  return { rows, drawCalls, memBytes, totalAnimDuration };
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
  let lastSummary = null;

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-copy-stats').addEventListener('click', async () => {
    if (!lastSummary) return;
    const text = lastSummary.rows.map((r) => `${r.label}: ${r.value}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Đã sao chép bảng thống kê.'); }
    catch { toast('Không sao chép được — trình duyệt chặn clipboard.'); }
  });

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một mô hình.',
      'Tiếp theo: đo thống kê.',
      'Xong — bảng đầy đủ ở cột phải.',
    ][n] || '';
  }

  async function loadModel(file) {
    const buf = await file.arrayBuffer();
    const name = file.name.toLowerCase();
    if (name.endsWith('.glb') || name.endsWith('.gltf')) {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      return { object: gltf.scene, animations: (gltf.animations || []).map((a) => ({ name: a.name || '(không tên)', duration: a.duration })), format: name.endsWith('.glb') ? 'GLB' : 'glTF', gltfJson: gltf.parser?.json || null };
    }
    if (name.endsWith('.fbx')) {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const obj = new FBXLoader().parse(buf, '');
      return { object: obj, animations: (obj.animations || []).map((a) => ({ name: a.name || '(không tên)', duration: a.duration })), format: 'FBX', gltfJson: null };
    }
    if (name.endsWith('.obj')) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const obj = new OBJLoader().parse(await file.text());
      return { object: obj, animations: [], format: 'OBJ', gltfJson: null };
    }
    if (name.endsWith('.stl')) {
      const THREE = await import('three');
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      const geo = new STLLoader().parse(buf);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8fb8ff }));
      return { object: mesh, animations: [], format: 'STL', gltfJson: null };
    }
    throw new Error('Định dạng chưa hỗ trợ: chỉ .glb / .gltf / .fbx / .obj / .stl.');
  }

  async function onFileInputChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    // Phản hồi NGAY trước khi parse: FBXLoader.parse chặn main thread
    // nhiều giây với file lớn (đo thật: FBX rigged 7,3 MB ~8 s trên VM
    // kiểm) — không có dòng này trang trông như từ chối im lặng.
    const st0 = $('char-status');
    st0.textContent = 'Đang nhập ' + file.name + '…';
    st0.classList.remove('bad', 'ok');
    toast('Đang nhập ' + file.name + '…');
    await new Promise((r) => setTimeout(r, 30)); // cho trình duyệt vẽ trạng thái rồi mới parse
    try {
      const { object, animations, format, gltfJson } = await loadModel(file);
      object.updateMatrixWorld(true);
      let tris = 0, verts = 0, meshes = 0, nodes = 0, skinnedMeshes = 0, materialPairs = 0;
      const materials = new Set(), bones = [];
      let hasNormals = false, hasUVs = false, hasSkin = false, indexed = false;
      const THREE = await import('three');
      object.traverse((o) => {
        nodes++;
        if (o.isBone) bones.push(o.name);
        if (o.isMesh || o.isSkinnedMesh) {
          meshes++;
          if (o.isSkinnedMesh) { skinnedMeshes++; hasSkin = true; }
          const g = o.geometry;
          if (g) {
            if (g.attributes.position) { verts += g.attributes.position.count; tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3); }
            if (g.attributes.normal) hasNormals = true;
            if (g.attributes.uv) hasUVs = true;
            if (g.attributes.skinIndex || g.attributes.skinWeight) hasSkin = true;
            if (g.index) indexed = true;
          }
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          materialPairs += mats.filter(Boolean).length;
          for (const m of mats) if (m) materials.add(m.uuid);
        }
      });
      const box = new THREE.Box3().setFromObject(object);
      const bbox = box.isEmpty() ? null : { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
      const textures = gltfJson ? (gltfJson.textures || []).length : 0;
      const summary = summarizeModel({
        fileName: file.name, fileSize: file.size, format, tris, verts, meshes, nodes, skinnedMeshes,
        materials: materials.size, textures, materialPairs, animations, bones: bones.length, bbox,
        hasNormals, hasUVs, hasSkin, indexed,
      });
      lastSummary = summary;
      $('empty-state').style.display = 'none';
      viewer.setObject(object);
      $('sum-tris').textContent = formatNumber(tris);
      $('sum-verts').textContent = formatNumber(verts);
      $('sum-meshes').textContent = formatNumber(meshes);
      $('sum-draws').textContent = formatNumber(summary.drawCalls);
      $('anim-list').innerHTML = animations.length
        ? animations.map((a) => `<li>${a.name} — ${formatDuration(a.duration)}</li>`).join('')
        : '<li>Không có hoạt ảnh.</li>';
      $('results').innerHTML = '<table class="kv">' + summary.rows.map((r) => `<tr><td>${r.label}</td><td>${r.value}</td></tr>`).join('') + '</table>'
        + '<p class="muted" style="margin-top:8px">Draw call và bộ nhớ hình học là ước tính (xem phần “Công cụ này làm gì”).</p>';
      $('btn-copy-stats').disabled = false;
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + file.name;
      st.classList.remove('bad'); st.classList.add('ok');
      setStep(2);
      // Bảng đã có sẵn hàng "Mesh đã rig (skinned)" + "Xương (bone)" nên
      // file rigged được thống kê đầy đủ như file thường — chỉ nhắc lại
      // trong toast để user thấy rõ file không bị từ chối.
      const rigNote = skinnedMeshes > 0 ? ` — file đã rig: ${bones.length} khớp, ${skinnedMeshes} mesh skinned` : '';
      toast('Đã thống kê ' + file.name + rigNote);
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
