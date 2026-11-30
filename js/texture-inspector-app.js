// texture-inspector-app.js — Texture Inspector browser app (browser only
// for the 3D part). Pure helpers are exported and Node-safe: no static
// `three` import, no top-level DOM access — the browser init only runs when
// `document` exists and loads three.js / GLTFLoader / Viewer via dynamic import.
// Imports a model (.glb/.gltf) or standalone images (.png/.jpg/.webp) and
// lists every texture: name, format, pixel size, estimated size, role
// (map / normalMap / roughnessMap …), thumbnail preview and per-texture
// download. Estimated size = decompressed RGBA (w × h × 4); the compressed
// byte size inside the file is shown separately when readable.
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

// Decompressed RGBA estimate: width × height × channels × 1 byte/channel.
export function estimateTextureBytes(width, height, channels = 4) {
  if (!width || !height) return 0;
  return Math.round(width * height * Math.max(1, channels));
}

// Role label for a texture-map slot name (material slot or glTF source).
export function textureRole(slot) {
  const map = {
    map: 'Màu nền (base color)',
    baseColorTexture: 'Màu nền (base color)',
    normalMap: 'Pháp tuyến (normal)',
    normalTexture: 'Pháp tuyến (normal)',
    roughnessMap: 'Độ nhám (roughness)',
    metallicRoughnessTexture: 'Metallic–Roughness',
    metalnessMap: 'Kim loại (metalness)',
    aoMap: 'Che khuất môi trường (AO)',
    occlusionTexture: 'Che khuất môi trường (AO)',
    emissiveMap: 'Phát sáng (emissive)',
    emissiveTexture: 'Phát sáng (emissive)',
    bumpMap: 'Gồ ghề (bump)',
    displacementMap: 'Dịch chuyển (displacement)',
    alphaMap: 'Alpha (trong suốt)',
  };
  return map[slot] || slot || '(không rõ vai trò)';
}

// Image format from magic bytes: PNG / JPEG / GIF / WebP / BMP, else null.
export function mimeFromBytes(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png';
  if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
  if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'image/gif';
  if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return 'image/webp';
  if (u8.length >= 2 && u8[0] === 0x42 && u8[1] === 0x4d) return 'image/bmp';
  return null;
}

// Pixel dimensions from image headers (PNG IHDR, JPEG SOF, GIF header,
// WebP VP8/VP8L/VP8X). Returns { width, height } or null when unreadable.
export function parseImageDimensions(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const mime = mimeFromBytes(u8);
  if (mime === 'image/png' && u8.length >= 24) {
    return { width: dv.getUint32(16, false), height: dv.getUint32(20, false) };
  }
  if (mime === 'image/gif' && u8.length >= 10) {
    return { width: dv.getUint16(6, true), height: dv.getUint16(8, true) };
  }
  if (mime === 'image/webp' && u8.length >= 30) {
    const tag = String.fromCharCode(u8[12], u8[13], u8[14], u8[15]);
    if (tag === 'VP8X' && u8.length >= 30) {
      return { width: 1 + (dv.getUint16(24, true) | (u8[26] << 16)), height: 1 + (dv.getUint16(27, true) | (u8[29] << 16)) };
    }
    if (tag === 'VP8L' && u8.length >= 25) {
      const v = dv.getUint32(21, true);
      return { width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff) };
    }
    if (tag === 'VP8 ' && u8.length >= 30) {
      return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    }
  }
  if (mime === 'image/jpeg') {
    let off = 2;
    while (off + 9 < u8.length) {
      if (u8[off] !== 0xff) break;
      const marker = u8[off + 1];
      const len = dv.getUint16(off + 2, false);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: dv.getUint16(off + 5, false), width: dv.getUint16(off + 7, false) };
      }
      off += 2 + len;
    }
  }
  return null;
}

// Summarize a texture list: { count, totalEstimatedBytes, largest }.
export function summarizeTextures(list = []) {
  let total = 0, largest = null;
  for (const t of list) {
    const est = estimateTextureBytes(t.width, t.height, t.channels || 4);
    total += est;
    if (!largest || est > largest.estimatedBytes) largest = { ...t, estimatedBytes: est };
  }
  return { count: list.length, totalEstimatedBytes: total, largest };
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
    const files = [...e.target.files];
    if (!files.length) return;
    if (!appReady) {
      queuedChangeEvent = e;
      const st0 = $('char-status');
      st0.textContent = 'Đang nhập ' + files.map((f) => f.name).join(', ') + '…';
      st0.classList.remove('bad', 'ok');
      return;
    }
    onFileInputChange(e);
  };
  $('file-input').addEventListener('change', handlePicked);

  const { Viewer } = await import('./viewer.js');
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  let textures = []; // [{ name, mime, width, height, channels, roles: [], fileBytes, blob, url }]
  let selected = null;

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-download-one').addEventListener('click', () => { if (selected) downloadTexture(selected); });
  $('btn-download-all').addEventListener('click', () => {
    textures.forEach((t, i) => setTimeout(() => downloadTexture(t), i * 300));
    toast(`Đang tải xuống ${textures.length} texture…`);
  });

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một mô hình hoặc ảnh.',
      'Tiếp theo: chọn một texture trong danh sách.',
      'Xong — xem lớn và tải xuống ở bên dưới viewport.',
    ][n] || '';
  }

  function downloadTexture(t) {
    const a = document.createElement('a');
    a.href = t.url;
    a.download = t.name || 'texture.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderList() {
    $('tex-list').innerHTML = textures.length
      ? textures.map((t) => `<li data-name="${t.name}"><img class="tex-thumb" src="${t.url}" alt=""><b>${t.name}</b><div class="meta">${t.mime || '—'} · ${t.width ? `${t.width}×${t.height}px` : 'kích thước chưa rõ'} · ước tính ${formatBytes(t.estimatedBytes)} · ${t.roles.map(textureRole).join(', ')}</div></li>`).join('')
      : '<li class="muted">Không tìm thấy texture nào.</li>';
    document.querySelectorAll('#tex-list li[data-name]').forEach((li) => {
      li.addEventListener('click', () => selectTexture(textures.find((t) => t.name === li.dataset.name)));
    });
    const sum = summarizeTextures(textures);
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${sum.count}</b><span>Texture</span></div>
      <div><b>${formatBytes(sum.totalEstimatedBytes)}</b><span>Tổng dung lượng ước tính (RGBA)</span></div>
      <div><b>${sum.largest ? `${sum.largest.width}×${sum.largest.height}` : '—'}</b><span>Texture lớn nhất (px)</span></div>
      <div><b>${sum.largest ? sum.largest.name : '—'}</b><span>Tên texture lớn nhất</span></div>
    </div><p class="muted" style="margin-top:8px">Dung lượng ước tính tính theo ảnh đã giải nén (rộng × cao × 4 byte); dung lượng nén thật trong file nhỏ hơn.</p>`;
    $('btn-download-all').disabled = !textures.length;
  }

  function selectTexture(t) {
    selected = t || null;
    document.querySelectorAll('#tex-list li').forEach((li) => li.classList.toggle('selected', !!t && li.dataset.name === t.name));
    if (!t) {
      $('tex-detail-empty').style.display = '';
      $('tex-preview').hidden = true;
      $('tex-info').innerHTML = '';
      $('btn-download-one').disabled = true;
      return;
    }
    $('tex-detail-empty').style.display = 'none';
    const prev = $('tex-preview');
    prev.src = t.url;
    prev.hidden = false;
    $('tex-info').innerHTML = '<table class="kv">'
      + `<tr><td>Tên</td><td>${t.name}</td></tr>`
      + `<tr><td>Định dạng</td><td>${t.mime || '—'}</td></tr>`
      + `<tr><td>Kích thước</td><td>${t.width ? `${t.width} × ${t.height} px` : '—'}</td></tr>`
      + `<tr><td>Dung lượng trong file</td><td>${t.fileBytes ? formatBytes(t.fileBytes) : '—'}</td></tr>`
      + `<tr><td>Dung lượng ước tính (RGBA)</td><td>${formatBytes(t.estimatedBytes)}</td></tr>`
      + `<tr><td>Vai trò</td><td>${t.roles.map(textureRole).join(', ') || '—'}</td></tr>`
      + `<tr><td>Dùng bởi</td><td>${t.usedBy || '—'}</td></tr>`
      + '</table>';
    $('btn-download-one').disabled = false;
    setStep(2);
  }

  async function addImageFile(file) {
    const buf = await file.arrayBuffer();
    const dims = parseImageDimensions(new Uint8Array(buf));
    const blob = new Blob([buf], { type: mimeFromBytes(new Uint8Array(buf)) || file.type || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    return {
      name: file.name, mime: mimeFromBytes(new Uint8Array(buf)) || file.type || '—',
      width: dims?.width || 0, height: dims?.height || 0, channels: 4,
      roles: ['map'], fileBytes: file.size, blob, url,
      estimatedBytes: estimateTextureBytes(dims?.width || 0, dims?.height || 0, 4),
      usedBy: 'Ảnh rời (không thuộc mô hình)',
    };
  }

  async function addModelFile(file) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const buf = await file.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    const json = gltf.parser?.json || {};
    // Roles: which material slot uses each texture index.
    const rolesByTex = new Map();
    const usedBy = new Map();
    for (const m of json.materials || []) {
      const pbr = m.pbrMetallicRoughness || {};
      const slots = [
        ['baseColorTexture', pbr.baseColorTexture?.index], ['metallicRoughnessTexture', pbr.metallicRoughnessTexture?.index],
        ['normalTexture', m.normalTexture?.index], ['occlusionTexture', m.occlusionTexture?.index],
        ['emissiveTexture', m.emissiveTexture?.index],
      ];
      for (const [slot, ti] of slots) {
        if (ti === undefined) continue;
        if (!rolesByTex.has(ti)) rolesByTex.set(ti, []);
        rolesByTex.get(ti).push(slot);
        usedBy.set(ti, (usedBy.get(ti) || []).concat(m.name || `material`));
      }
    }
    const out = [];
    const images = json.images || [];
    const bufferViews = json.bufferViews || [];
    const binBytes = new Uint8Array(buf);
    // Locate BIN chunk for embedded image bytes.
    let binStart = 0;
    {
      const dv = new DataView(buf);
      let off = 12;
      while (off + 8 <= buf.byteLength) {
        const len = dv.getUint32(off, true);
        const type = String.fromCharCode(...new Uint8Array(buf, off + 4, 4));
        if (type === 'BIN\0') { binStart = off + 8; break; }
        off += 8 + len;
      }
    }
    for (let ti = 0; ti < (json.textures || []).length; ti++) {
      const tex = json.textures[ti];
      const img = images[tex.source] || {};
      const name = img.name || `texture_${ti}`;
      let blob = null, fileBytes = 0, mime = img.mimeType || null;
      if (img.bufferView !== undefined) {
        const bv = bufferViews[img.bufferView];
        const start = binStart + (bv.byteOffset || 0);
        const bytes = binBytes.slice(start, start + bv.byteLength);
        fileBytes = bv.byteLength;
        mime = mime || mimeFromBytes(bytes);
        blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
      } else if (typeof img.uri === 'string' && img.uri.startsWith('data:')) {
        const [head, data] = img.uri.split(',');
        mime = head.slice(5).split(';')[0] || mime;
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        fileBytes = bytes.length;
        blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
      }
      if (!blob) continue;
      const dims = parseImageDimensions(new Uint8Array(await blob.arrayBuffer()));
      const url = URL.createObjectURL(blob);
      out.push({
        name, mime: mime || '—', width: dims?.width || 0, height: dims?.height || 0, channels: 4,
        roles: rolesByTex.get(ti) || ['map'], fileBytes, blob, url,
        estimatedBytes: estimateTextureBytes(dims?.width || 0, dims?.height || 0, 4),
        usedBy: (usedBy.get(ti) || []).join(', ') || '—',
      });
    }
    $('empty-state').style.display = 'none';
    viewer.setObject(gltf.scene);
    let bones = 0, skinnedMeshes = 0;
    gltf.scene.traverse((o) => {
      if (o.isBone) bones++;
      if (o.isSkinnedMesh) skinnedMeshes++;
    });
    return { textures: out, bones, skinnedMeshes };
  }

  async function onFileInputChange(e) {
    const files = [...e.target.files];
    if (!files.length) return;
    // Phản hồi NGAY trước khi parse: GLTFLoader.parseAsync + giải mã
    // thumbnail chặn nhiều giây với file lớn (đo thật: GLB rigged ~13 s
    // trên VM kiểm) — không có dòng này trang trông như từ chối im lặng.
    const st0 = $('char-status');
    st0.textContent = 'Đang nhập ' + files.map((f) => f.name).join(', ') + '…';
    st0.classList.remove('bad', 'ok');
    toast('Đang nhập ' + files.map((f) => f.name).join(', ') + '…');
    await new Promise((r) => setTimeout(r, 30)); // cho trình duyệt vẽ trạng thái rồi mới parse
    try {
      textures = [];
      let bones = 0, skinnedMeshes = 0;
      for (const file of files) {
        if (/\.(png|jpe?g|webp)$/i.test(file.name)) textures.push(await addImageFile(file));
        else if (/\.(glb|gltf)$/i.test(file.name)) {
          const r = await addModelFile(file);
          textures.push(...r.textures);
          bones += r.bones; skinnedMeshes += r.skinnedMeshes;
        }
        else toast('Bỏ qua ' + file.name + ' — chỉ nhận .glb / .gltf / .png / .jpg / .webp.');
      }
      renderList();
      selectTexture(textures[0] || null);
      const st = $('char-status');
      st.textContent = `Đã tải: ${files.map((f) => f.name).join(', ')}`;
      st.classList.remove('bad'); st.classList.add('ok');
      setStep(1);
      // File rigged được xử lý như file thường: liệt kê texture trên
      // material, skin/binding không bị thay đổi — ghi rõ để user không
      // tưởng file bị từ chối.
      const rigNote = skinnedMeshes > 0 ? ` · file đã rig (${bones} khớp) — chỉ liệt kê texture, skin không đổi` : '';
      toast(`Tìm thấy ${textures.length} texture${rigNote}`);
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
