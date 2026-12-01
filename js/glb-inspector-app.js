// glb-inspector-app.js — GLB Inspector browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists.
// Parses a GLB container (header + JSON + BIN chunks) without three.js;
// the preview viewport uses GLTFLoader + Viewer via dynamic import.
// Read-only: the file is never modified. Everything runs locally.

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
  throw new Error('parseGLB expects an ArrayBuffer, Uint8Array or Buffer');
}

// Full GLB parse: header + chunk table + decoded JSON chunk.
// Returns { version, length, chunks: [{type, length, offset}], json, jsonText, binLength }.
export function parseGLB(buf) {
  const u8 = toU8(buf);
  if (u8.length < 12) throw new Error('GLB quá ngắn (dưới 12 byte)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
  if (magic !== 'glTF') throw new Error('Không phải file GLB (magic phải là "glTF")');
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  const chunks = [];
  let off = 12, json = null, jsonText = '', binLength = 0;
  while (off + 8 <= u8.length) {
    const chunkLength = dv.getUint32(off, true);
    const rawType = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
    const type = rawType === 'BIN\0' ? 'BIN' : rawType;
    chunks.push({ type, length: chunkLength, offset: off + 8 });
    if (type === 'JSON') {
      const bytes = u8.subarray(off + 8, off + 8 + chunkLength);
      jsonText = new TextDecoder('utf-8').decode(bytes).replace(/\0+$/, '');
      json = JSON.parse(jsonText);
    } else if (type === 'BIN') {
      binLength = chunkLength;
    }
    off += 8 + chunkLength;
  }
  if (!json) throw new Error('Không tìm thấy chunk JSON trong file GLB.');
  return { version, length, chunks, json, jsonText, binLength };
}

// Extensions declared by a glTF JSON object.
export function listExtensions(json = {}) {
  return {
    used: Array.isArray(json.extensionsUsed) ? [...json.extensionsUsed] : [],
    required: Array.isArray(json.extensionsRequired) ? [...json.extensionsRequired] : [],
  };
}

// Per-array counts of a glTF JSON object (same shape as the viewer tools use).
export function countGLTFSections(json = {}) {
  const out = {};
  for (const k of ['scenes', 'nodes', 'meshes', 'materials', 'textures', 'images',
    'animations', 'skins', 'accessors', 'bufferViews', 'buffers', 'samplers', 'cameras']) {
    out[k] = Array.isArray(json[k]) ? json[k].length : 0;
  }
  return out;
}

// Build a nested node tree from glTF JSON: [{ index, name, kind, children }].
// kind is 'mesh' | 'skin' | 'camera' | 'node'. Nodes not reachable from any
// scene root are listed afterwards as orphans (kind 'orphan').
export function buildNodeTree(json = {}) {
  const nodes = json.nodes || [];
  const reachable = new Set();
  const build = (ni) => {
    reachable.add(ni);
    const n = nodes[ni] || {};
    const kind = n.mesh !== undefined ? 'mesh' : n.skin !== undefined ? 'skin' : n.camera !== undefined ? 'camera' : 'node';
    return {
      index: ni,
      name: n.name || `node_${ni}`,
      kind,
      mesh: n.mesh, skin: n.skin, camera: n.camera,
      children: (n.children || []).map(build),
    };
  };
  const roots = [];
  const scenes = json.scenes || [];
  const scene = scenes[json.scene || 0] || scenes[0];
  for (const ni of (scene?.nodes || [])) roots.push(build(ni));
  const orphans = nodes.map((_, i) => i).filter((i) => !reachable.has(i)).map(build);
  return { roots, orphans };
}

// One-line summary of a mesh primitive for the structure table.
export function describePrimitive(json, prim) {
  const attrs = Object.keys(prim.attributes || {}).join(', ');
  const mat = prim.material !== undefined ? (json.materials?.[prim.material]?.name || `material_${prim.material}`) : '(không có)';
  const idxCount = prim.indices !== undefined ? json.accessors?.[prim.indices]?.count : null;
  const posCount = prim.attributes?.POSITION !== undefined ? json.accessors?.[prim.attributes.POSITION]?.count : null;
  const tris = Math.round(((idxCount ?? posCount) || 0) / 3);
  return { attributes: attrs, material: mat, triangles: tris, mode: prim.mode ?? 4 };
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
  // Gắn listener nhập file NGAY, trước mọi dynamic import (mẫu nhóm C,
  // FULLSITE-RETEST): import Viewer + GLTFLoader mất nhiều giây — file
  // chọn trước lúc đó mất im lặng vì change không fire lại (đo thật ở
  // đợt quét: GLB rigged chỉ OK sau retry settle 12 s). File chọn sớm
  // xếp hàng + báo "Đang nhập…" ngay, xử lý khi app sẵn sàng. Chỉ 1
  // listener change duy nhất. (Nhánh xếp hàng dùng getElementById trực
  // tiếp vì $/toast khai báo sau import — tránh TDZ.)
  let appReady = false;
  let queuedFile = null;
  const handlePicked = (file) => {
    if (!file) return;
    if (!appReady) {
      queuedFile = file;
      const st = document.getElementById('char-status');
      if (st) { st.textContent = `Đang nhập ${file.name}…`; st.className = 'status'; }
      return;
    }
    onImportFile(file);
  };
  const fi = document.getElementById('file-input');
  if (fi) fi.addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; handlePicked(f); });

  const { Viewer } = await import('./viewer.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  let jsonText = '';

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  document.querySelectorAll('.insp-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.insp-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.insp-panel').forEach((p) => p.classList.toggle('active', p.id === tab.dataset.tab));
    });
  });
  $('btn-copy-json').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(jsonText); toast('Đã sao chép JSON.'); }
    catch { toast('Không sao chép được — trình duyệt chặn clipboard.'); }
  });

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .glb.',
      'Tiếp theo: xem cây phân cấp và bảng cấu trúc.',
      'Xong — tab JSON thô hiển thị toàn bộ chunk JSON.',
    ][n] || '';
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const kv = (rows) => '<table class="kv">' + rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('') + '</table>';

  function renderTree(tree) {
    const renderNode = (n) => {
      const tag = n.kind === 'mesh' ? ` <span class="tag">mesh ${n.mesh}</span>` : n.kind === 'skin' ? ` <span class="tag">skin ${n.skin}</span>` : n.kind === 'camera' ? ` <span class="tag">camera ${n.camera}</span>` : '';
      const kids = n.children.length ? `<ul>${n.children.map(renderNode).join('')}</ul>` : '';
      // Nodes with children get a real expand/collapse toggle (▾/▸). Before
      // this fix the tree was static HTML — clicking a node changed nothing,
      // so automated checks read it as a dead toggle.
      const toggle = n.children.length ? `<span class="tree-toggle" data-toggle="1" style="cursor:pointer">▾</span> ` : '';
      return `<li>${toggle}[${n.index}] ${esc(n.name)}${tag}${kids}</li>`;
    };
    let html = tree.roots.length ? `<ul>${tree.roots.map(renderNode).join('')}</ul>` : '<p class="muted">Scene không có node gốc.</p>';
    if (tree.orphans.length) html += `<p class="muted">Node không thuộc scene nào (${tree.orphans.length}):</p><ul>${tree.orphans.map(renderNode).join('')}</ul>`;
    $('node-tree').innerHTML = html;
  }
  // Delegated once: toggling a node's ▾/▸ hides/shows its direct child <ul>
  // (a real, measurable DOM change) without re-rendering the tree.
  $('node-tree').addEventListener('click', (e) => {
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    const li = t.closest('li');
    const ul = li && li.querySelector(':scope > ul');
    if (!ul) return;
    const hidden = ul.style.display === 'none';
    ul.style.display = hidden ? '' : 'none';
    t.textContent = hidden ? '▾' : '▸';
  });

  // Handler nhập file tách riêng để cả listener sớm (qua hàng đợi) lẫn
  // drain lúc app sẵn sàng đều dùng chung một đường xử lý duy nhất.
  async function onImportFile(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseGLB(buf);
      const json = parsed.json;
      jsonText = parsed.jsonText;
      const counts = countGLTFSections(json);
      const ext = listExtensions(json);
      const tree = buildNodeTree(json);

      $('chunk-list').innerHTML = parsed.chunks.map((c) =>
        `<p style="font-size:13px;margin:4px 0"><b>${esc(c.type)}</b> — ${formatBytes(c.length)} (${formatNumber(c.length)} byte)</p>`).join('')
        + `<p class="muted">Tổng độ dài khai báo: ${formatBytes(parsed.length)} · file thật: ${formatBytes(file.size)}.</p>`;
      $('ext-list').innerHTML = ext.used.length
        ? ext.used.map((x) => `<p style="font-size:13px;margin:4px 0">${esc(x)}${ext.required.includes(x) ? ' <span class="warn">(bắt buộc)</span>' : ''}</p>`).join('')
        : '<p class="muted">Không dùng extension nào.</p>';
      $('results').innerHTML = `<div class="stat-grid">
        <div><b>glTF ${parsed.version}</b><span>Phiên bản</span></div>
        <div><b>${formatBytes(file.size)}</b><span>Dung lượng file</span></div>
        <div><b>${counts.meshes}</b><span>Mesh</span></div>
        <div><b>${counts.nodes}</b><span>Node</span></div>
        <div><b>${counts.materials}</b><span>Vật liệu</span></div>
        <div><b>${counts.textures}</b><span>Texture</span></div>
        <div><b>${counts.animations}</b><span>Hoạt ảnh</span></div>
        <div><b>${counts.skins}</b><span>Skin</span></div>
      </div>
      <p class="muted" style="margin-top:8px">Chunk JSON ${formatBytes(parsed.chunks.find((c) => c.type === 'JSON')?.length || 0)} · chunk BIN ${formatBytes(parsed.binLength)} · ${counts.accessors} accessor · ${counts.bufferViews} bufferView · ${counts.buffers} buffer.</p>`;

      let struct = '<h3 style="margin:8px 0">Meshes</h3>';
      struct += (json.meshes || []).length
        ? (json.meshes || []).map((m, i) => kv([
            [`Mesh ${i} — ${m.name || '(không tên)'}`, `${m.primitives.length} primitive`],
            ...m.primitives.map((p, j) => {
              const d = describePrimitive(json, p);
              return [`Primitive ${j}`, `${formatNumber(d.triangles)} tam giác · ${d.attributes} · vật liệu: ${d.material}`];
            }),
          ])).join('')
        : '<p class="muted">Không có mesh.</p>';
      struct += '<h3 style="margin:8px 0">Materials</h3>' + ((json.materials || []).length
        ? kv((json.materials || []).map((m, i) => [`Material ${i} — ${m.name || '(không tên)'}`, [m.alphaMode || 'OPAQUE', m.doubleSided ? 'hai mặt' : 'một mặt', m.pbrMetallicRoughness ? `metal ${m.pbrMetallicRoughness.metallicFactor ?? 1} / rough ${m.pbrMetallicRoughness.roughnessFactor ?? 1}` : ''].join(' · ')]))
        : '<p class="muted">Không có vật liệu.</p>');
      struct += '<h3 style="margin:8px 0">Animations</h3>' + ((json.animations || []).length
        ? kv((json.animations || []).map((a, i) => [`Clip ${i} — ${a.name || '(không tên)'}`, `${a.channels.length} channel · ${a.samplers.length} sampler`]))
        : '<p class="muted">Không có hoạt ảnh.</p>');
      struct += '<h3 style="margin:8px 0">Skins</h3>' + ((json.skins || []).length
        ? kv((json.skins || []).map((s, i) => [`Skin ${i} — ${s.name || '(không tên)'}`, `${s.joints.length} joint · skeleton: node ${s.skeleton ?? '(không rõ)'}`]))
        : '<p class="muted">Không có skin (file tĩnh).</p>');
      $('struct-tables').innerHTML = struct;
      renderTree(tree);
      $('json-raw').textContent = jsonText;
      $('btn-copy-json').disabled = false;

      // Preview viewport (best effort — the structure above is the point).
      try {
        const gltf = await new GLTFLoader().parseAsync(buf, '');
        $('empty-state').style.display = 'none';
        viewer.setObject(gltf.scene);
      } catch (err) { console.warn('Preview failed (structure still shown):', err); }

      const st = $('char-status');
      st.textContent = 'Đã tải: ' + file.name;
      st.classList.remove('bad'); st.classList.add('ok');
      setStep(2);
      toast('Đã đọc cấu trúc ' + file.name);
    } catch (err) {
      console.error(err);
      toast('Không đọc được: ' + err.message);
    }
  }

  // App đã sẵn sàng: xử lý file chọn sớm (đã xếp hàng), hoặc file đã chọn
  // trước cả khi module này nạp xong — change đã mất nhưng input vẫn giữ
  // file, không để im lặng.
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; onImportFile(f); }
  else if (fi && fi.files && fi.files.length) { const f = fi.files[0]; fi.value = ''; onImportFile(f); }
}
