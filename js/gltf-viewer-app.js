// gltf-viewer-app.js — glTF Viewer browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js / GLTFLoader / Viewer via dynamic import (importmap).
// Loads .gltf (embedded buffer or external .bin) and .glb via GLTFLoader.
// Multi-file: pick the .gltf together with its .bin + textures in one go;
// a lone .gltf whose external .bin was NOT selected cannot load — the UI
// says so explicitly. Everything runs locally; nothing is uploaded.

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
  throw new Error('parseGLBHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// Parse only the GLB container header + chunk table (no JSON decode of BIN).
// Returns { magic, version, length, chunks: [{ type, length, offset }] }.
// Throws on bad magic / truncated header.
export function parseGLBHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 12) throw new Error('GLB quá ngắn (dưới 12 byte)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
  if (magic !== 'glTF') throw new Error('Không phải file GLB (magic phải là "glTF")');
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  const chunks = [];
  let off = 12;
  while (off + 8 <= u8.length) {
    const chunkLength = dv.getUint32(off, true);
    const type = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
    chunks.push({ type: type === 'BIN\0' ? 'BIN' : type, length: chunkLength, offset: off + 8 });
    off += 8 + chunkLength;
  }
  return { magic, version, length, chunks };
}

export function isGLB(buf) {
  try {
    const u8 = toU8(buf);
    return u8.length >= 4 && String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) === 'glTF';
  } catch { return false; }
}

// Count the top-level arrays of a parsed glTF JSON object.
export function countGLTF(json = {}) {
  const n = (k) => (Array.isArray(json[k]) ? json[k].length : 0);
  return {
    meshes: n('meshes'), nodes: n('nodes'), materials: n('materials'),
    textures: n('textures'), images: n('images'), animations: n('animations'),
    skins: n('skins'), accessors: n('accessors'), bufferViews: n('bufferViews'),
    buffers: n('buffers'),
    extensionsUsed: Array.isArray(json.extensionsUsed) ? [...json.extensionsUsed] : [],
    extensionsRequired: Array.isArray(json.extensionsRequired) ? [...json.extensionsRequired] : [],
  };
}

// External files a .gltf JSON refers to (buffers + images with a URI that
// is not a data: URI). A lone .gltf is loadable only when this list is empty
// (all data embedded) — otherwise the user must select those files too.
export function gltfExternalRefs(json = {}) {
  const refs = [];
  for (const b of json.buffers || []) {
    if (typeof b.uri === 'string' && !b.uri.startsWith('data:')) refs.push({ kind: 'buffer', uri: b.uri });
  }
  for (const im of json.images || []) {
    if (typeof im.uri === 'string' && !im.uri.startsWith('data:')) refs.push({ kind: 'image', uri: im.uri });
  }
  return refs;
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
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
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
      'Tiếp theo: nhập một file .gltf hoặc .glb.',
      'Tiếp theo: xem và xoay mô hình.',
      'Xong — xem thống kê ở cột phải.',
    ][n] || '';
  }

  function renderStats(gltf, fileName, fileSize) {
    let tris = 0, verts = 0, meshes = 0, nodes = 0, materials = new Set();
    gltf.scene.traverse((o) => {
      nodes++;
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
        }
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m) materials.add(m.uuid);
      }
    });
    const counts = countGLTF(gltf.parser?.json || {});
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${formatNumber(tris)}</b><span>Tam giác</span></div>
      <div><b>${formatNumber(verts)}</b><span>Đỉnh</span></div>
      <div><b>${meshes}</b><span>Mesh</span></div>
      <div><b>${nodes}</b><span>Node (trong cảnh)</span></div>
      <div><b>${materials.size}</b><span>Vật liệu dùng trong cảnh</span></div>
      <div><b>${(gltf.animations || []).length}</b><span>Hoạt ảnh</span></div>
      <div><b>${counts.textures}</b><span>Texture (khai báo)</span></div>
      <div><b>${formatBytes(fileSize)}</b><span>Dung lượng file</span></div>
    </div>
    <p class="muted" style="margin-top:8px">File: ${fileName} · glTF: ${counts.meshes} mesh, ${counts.nodes} node, ${counts.materials} vật liệu, ${counts.skins} skin khai báo.</p>`;
  }

  $('file-input').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    $('file-list').innerHTML = files.map((f) => `<li>${f.name} — ${formatBytes(f.size)}</li>`).join('');
    const main = files.find((f) => /\.gltf$/i.test(f.name)) || files.find((f) => /\.glb$/i.test(f.name));
    if (!main) { toast('Hãy chọn file .gltf hoặc .glb.'); return; }
    try {
      // Map every selected file by basename so GLTFLoader can resolve
      // relative .bin / texture URIs from the .gltf JSON.
      const byName = new Map(files.map((f) => [f.name.toLowerCase(), URL.createObjectURL(f)]));
      const { LoadingManager } = await import('three');
      const manager = new LoadingManager();
      manager.setURLModifier((url) => {
        const base = decodeURIComponent(url.split('/').pop().split('?')[0]).toLowerCase();
        return byName.get(base) || url;
      });
      const loader = new GLTFLoader(manager);
      let gltf;
      if (/\.glb$/i.test(main.name)) {
        gltf = await loader.parseAsync(await main.arrayBuffer(), '');
      } else {
        const text = await main.text();
        let json;
        try { json = JSON.parse(text); } catch { throw new Error('File .gltf không phải JSON hợp lệ.'); }
        const missing = gltfExternalRefs(json).filter((r) => !byName.has(decodeURIComponent(r.uri.split('/').pop()).toLowerCase()));
        if (missing.length) {
          throw new Error(`Thiếu file ngoài: ${missing.map((r) => r.uri).join(', ')} — hãy chọn đủ cả bộ file (file .gltf + .bin/texture đi kèm) trong cùng một lần chọn.`);
        }
        gltf = await loader.parseAsync(text, '');
      }
      $('empty-state').style.display = 'none';
      viewer.setObject(gltf.scene);
      if (wire) viewer.setDisplayMode('wireframe');
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + main.name;
      st.classList.remove('bad'); st.classList.add('ok');
      renderStats(gltf, main.name, main.size);
      setStep(2);
      toast('Đã tải ' + main.name);
    } catch (err) {
      console.error(err);
      toast('Không tải được: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });
}
