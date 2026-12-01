// texture-ops.js — Texture Optimizer pure logic (no DOM, no THREE, no Node APIs).
// Runs under plain Node AND in the browser. All functions accept plain data
// (flat UV arrays, texture descriptors, image sizes) so they are unit-testable.
// Baking here is an APPROXIMATION (curvature-based AO proxy, face-normal map)
// — the browser app labels it as such; it is not a ray-traced bake.

// ---------- limits (observed on the real 3DLabTools Texture page) ----------
export const LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // "Up to 100 MB"
  maxTriangles: 500000,           // "UV generation and baking up to 500,000 triangles"
  maxTextureDim: 4096,
};

// ---------- UV analysis ----------
// uvs: flat array [u0,v0,u1,v1,...] (length 2*N). Returns null when empty.
export function analyzeUVs(uvs) {
  if (!uvs || uvs.length === 0 || uvs.length % 2 !== 0) return null;
  const n = uvs.length / 2;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  let sumU = 0, sumV = 0, overflow = 0, nanCount = 0;
  let minOverflow = 0; // how far outside [0,1] the worst UV sits
  for (let i = 0; i < n; i++) {
    const u = uvs[i * 2], v = uvs[i * 2 + 1];
    if (!Number.isFinite(u) || !Number.isFinite(v)) { nanCount++; continue; }
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
    sumU += u; sumV += v;
    const outside = u < 0 || u > 1 || v < 0 || v > 1;
    if (outside) {
      overflow++;
      minOverflow = Math.max(minOverflow, Math.max(0 - u, u - 1, 0 - v, v - 1));
    }
  }
  const finite = n - nanCount;
  return {
    count: n, finite,
    minU, maxU, minV, maxV,
    meanU: finite ? sumU / finite : 0,
    meanV: finite ? sumV / finite : 0,
    overflowCount: overflow,
    overflowFraction: finite ? overflow / finite : 0,
    hasOverflow: overflow > 0,
    maxOverflow: minOverflow,
    nanCount,
    // UV-space bounding-box area (0..1 is one full tile)
    uvArea: (maxU - minU) * (maxV - minV),
  };
}

// True when every finite UV lies inside [0,1]x[0,1].
export function checkUVOverflow(uvs) {
  const a = analyzeUVs(uvs);
  if (!a) return { ok: false, reason: 'no UVs' };
  return { ok: !a.hasOverflow, overflowCount: a.overflowCount, overflowFraction: a.overflowFraction, maxOverflow: a.maxOverflow };
}

// ---------- triangle areas (for texel density) ----------
// positions: flat [x,y,z,...]; uvs: flat [u,v,...]; indices: flat [a,b,c,...] or null (sequential).
export function triangleArea3(pos, a, b, c) {
  const ax = pos[b * 3] - pos[a * 3], ay = pos[b * 3 + 1] - pos[a * 3 + 1], az = pos[b * 3 + 2] - pos[a * 3 + 2];
  const bx = pos[c * 3] - pos[a * 3], by = pos[c * 3 + 1] - pos[a * 3 + 1], bz = pos[c * 3 + 2] - pos[a * 3 + 2];
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  return 0.5 * Math.hypot(cx, cy, cz);
}
export function triangleAreaUV(uv, a, b, c) {
  const ax = uv[b * 2] - uv[a * 2], ay = uv[b * 2 + 1] - uv[a * 2 + 1];
  const bx = uv[c * 2] - uv[a * 2], by = uv[c * 2 + 1] - uv[a * 2 + 1];
  return 0.5 * Math.abs(ax * by - ay * bx);
}
export function sumTriangleAreas(positions, uvs, indices) {
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  let worldArea = 0, uvArea = 0;
  for (let t = 0; t < triCount; t++) {
    const a = indices ? indices[t * 3] : t * 3;
    const b = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const c = indices ? indices[t * 3 + 2] : t * 3 + 2;
    worldArea += triangleArea3(positions, a, b, c);
    if (uvs) uvArea += triangleAreaUV(uvs, a, b, c);
  }
  return { worldArea, uvArea, triCount };
}

// Texel density = texture pixels per metre of surface.
// density = texSize * sqrt(uvArea / worldArea); texSize = max(texture w,h).
// Returns null when areas are degenerate.
export function texelDensity(uvArea, worldArea, texSize) {
  if (!uvArea || !worldArea || worldArea <= 0 || uvArea <= 0 || !texSize || texSize <= 0) return null;
  return texSize * Math.sqrt(uvArea / worldArea);
}
export function texelDensityRating(density) {
  if (density === null || density === undefined) return 'unknown';
  if (density < 128) return 'low';
  if (density <= 1024) return 'ok';
  return 'high';
}

// ---------- resize math ----------
export function nextPow2(n) {
  if (n <= 1) return 1;
  return 2 ** Math.ceil(Math.log2(n));
}
export function clampTextureDim(n, max = LIMITS.maxTextureDim) {
  return Math.max(1, Math.min(max, Math.round(n)));
}
// Preserve aspect, never upscale. Returns {width, height, scale, changed}.
export function resizeDimensions(width, height, maxDim) {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const m = Math.max(width, height);
  if (m <= maxDim) return { width, height, scale: 1, changed: false };
  const scale = maxDim / m;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale, changed: true,
  };
}
// Recommended max dimension from the texture's current size + a budget:
// big textures get 1024, medium 512, small stay as-is.
export function recommendMaxDim(width, height) {
  const m = Math.max(width, height);
  if (m > 2048) return 1024;
  if (m > 1024) return 1024;
  if (m > 512) return 512;
  return m; // already small — no resize
}

// ---------- format size estimates ----------
// Estimates only (labelled as such in the UI): PNG ~ lossless, JPG/WebP lossy.
// Factors are rough averages for photographic game textures, NOT measurements.
export const FORMAT_ESTIMATE_FACTOR = { png: 0.55, jpg: 0.12, webp: 0.09 };
export function estimateTextureBytes(width, height, format, quality = 0.85) {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const rawBytes = width * height * 4; // RGBA8
  const f = FORMAT_ESTIMATE_FACTOR[format] ?? FORMAT_ESTIMATE_FACTOR.png;
  // Quality scales the lossy formats only (0.5..1.0 quality -> 0.6..1.0x size).
  const q = format === 'png' ? 1 : 0.6 + 0.4 * Math.min(1, Math.max(0, quality));
  return { rawBytes, estimatedBytes: Math.round(rawBytes * f * q), format, quality };
}
export function formatMime(format) {
  return { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[format] || 'image/png';
}
export function formatExtension(format) {
  return { png: 'png', jpg: 'jpg', webp: 'webp' }[format] || 'png';
}

// ---------- image dimensions from raw bytes (PNG / JPEG / WebP) ----------
// Returns {width, height, format} or null. Pure byte parsing, no decoder.
export function parseImageDimensions(buf) {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 ... IHDR at offset 16 (width BE32, height BE32)
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    if (buf.length < 24) return null;
    const w = buf.readUInt32BE ? buf.readUInt32BE(16) : (buf[16] << 24) | (buf[17] << 16) | (buf[18] << 8) | buf[19];
    const h = buf.readUInt32BE ? buf.readUInt32BE(20) : (buf[20] << 24) | (buf[21] << 16) | (buf[22] << 8) | buf[23];
    return { width: w, height: h, format: 'png' };
  }
  // JPEG: FF D8 ... scan markers for SOF0/SOF2 (FF C0 / FF C2)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        const h = (buf[off + 5] << 8) | buf[off + 6];
        const w = (buf[off + 7] << 8) | buf[off + 8];
        return { width: w, height: h, format: 'jpg' };
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      const len = (buf[off + 2] << 8) | buf[off + 3];
      if (len < 2) break;
      off += 2 + len;
    }
    return { width: null, height: null, format: 'jpg' };
  }
  // WebP: RIFF....WEBP, VP8X (w/h at +24, +1) or VP8L (14-bit at +21) or VP8 (at +14)
  // Byte checks (not Buffer.toString) so this also works on a browser Uint8Array.
  const isRIFF = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46;
  const isWEBP = buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  if (isRIFF && isWEBP) {
    const fourcc = String.fromCharCode(buf[12], buf[13], buf[14], buf[15]);
    if (fourcc === 'VP8X' && buf.length >= 30) {
      const w = ((buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1);
      const h = ((buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1);
      return { width: w, height: h, format: 'webp' };
    }
    if (fourcc === 'VP8L' && buf.length >= 25) {
      const v = buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24);
      return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1, format: 'webp' };
    }
    if (fourcc === 'VP8 ' && buf.length >= 30) {
      const w = buf[26] | (buf[27] << 8);
      const h = buf[28] | (buf[29] << 8);
      return { width: w & 0x3fff, height: h & 0x3fff, format: 'webp' };
    }
    return { width: null, height: null, format: 'webp' };
  }
  return null;
}

// ---------- glTF texture list (from GLB JSON only — no image decode) ----------
// images: gltf.images, bufferViews: gltf.bufferViews, textures: gltf.textures,
// materials: gltf.materials (optional, to note which textures are used).
// Returns [{index, name, mimeType, byteLength, bufferView, usedByMaterials, samplers}].
export function listTexturesFromGLTF(gltf) {
  const images = gltf.images || [];
  const bufferViews = gltf.bufferViews || [];
  const textures = gltf.textures || [];
  const usedBy = new Map(); // image index -> [material names]
  for (const mat of gltf.materials || []) {
    const slots = [mat.pbrMetallicRoughness?.baseColorTexture, mat.pbrMetallicRoughness?.metallicRoughnessTexture,
      mat.normalTexture, mat.occlusionTexture, mat.emissiveTexture];
    for (const slot of slots) {
      if (!slot || slot.index === undefined) continue;
      const tex = textures[slot.index];
      if (!tex || tex.source === undefined) continue;
      if (!usedBy.has(tex.source)) usedBy.set(tex.source, []);
      usedBy.get(tex.source).push(mat.name || '(unnamed material)');
    }
  }
  return images.map((img, i) => {
    const bv = img.bufferView !== undefined ? bufferViews[img.bufferView] : null;
    const texIdx = textures.findIndex((t) => t.source === i);
    return {
      index: i,
      name: img.name || `image_${i}`,
      mimeType: img.mimeType || null,
      uri: img.uri || null,
      bufferView: img.bufferView ?? null,
      byteLength: bv ? bv.byteLength : null,
      textureIndex: texIdx >= 0 ? texIdx : null,
      usedByMaterials: usedBy.get(i) || [],
    };
  });
}
export function summarizeTextures(list) {
  const totalBytes = list.reduce((s, t) => s + (t.byteLength || 0), 0);
  const byMime = {};
  for (const t of list) {
    const m = t.mimeType || 'unknown';
    byMime[m] = (byMime[m] || 0) + 1;
  }
  return { count: list.length, totalBytes, byMime, embedded: list.filter((t) => t.bufferView !== null && t.bufferView !== undefined).length };
}

// ---------- limits ----------
export function validateLimits({ fileBytes, triangles }) {
  const problems = [];
  if (fileBytes !== undefined && fileBytes > LIMITS.maxFileBytes) {
    problems.push(`File ${fileBytes} B exceeds the 100 MB limit.`);
  }
  if (triangles !== undefined && triangles > LIMITS.maxTriangles) {
    problems.push(`${triangles} triangles exceeds the 500,000-triangle UV/bake limit.`);
  }
  return { ok: problems.length === 0, problems };
}

// ---------- UV generation (planar / box projection fallback) ----------
// positions: flat [x,y,z,...]; normals: flat [x,y,z,...] or null.
// Box projection: each vertex uses the plane facing its dominant normal axis
// (or, without normals, the dominant axis of its offset from the bbox centre).
// scale: world units per UV tile (default 1 → 1 UV unit per metre).
export function generateBoxUVs(positions, normals = null, scale = 1) {
  const n = Math.floor(positions.length / 3);
  const out = new Float32Array(n * 2);
  // bbox centre for the no-normal fallback
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, positions[i * 3]); maxX = Math.max(maxX, positions[i * 3]);
    minY = Math.min(minY, positions[i * 3 + 1]); maxY = Math.max(maxY, positions[i * 3 + 1]);
    minZ = Math.min(minZ, positions[i * 3 + 2]); maxZ = Math.max(maxZ, positions[i * 3 + 2]);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    let ax, ay, az;
    if (normals) { ax = Math.abs(normals[i * 3]); ay = Math.abs(normals[i * 3 + 1]); az = Math.abs(normals[i * 3 + 2]); }
    else { ax = Math.abs(x - cx); ay = Math.abs(y - cy); az = Math.abs(z - cz); }
    let u, v;
    if (ax >= ay && ax >= az) { u = z / scale; v = y / scale; }       // ±X face: ZY plane
    else if (ay >= ax && ay >= az) { u = x / scale; v = z / scale; }  // ±Y face: XZ plane
    else { u = x / scale; v = y / scale; }                            // ±Z face: XY plane
    out[i * 2] = u; out[i * 2 + 1] = v;
  }
  return out;
}
// Planar projection onto one fixed plane ('xy' | 'xz' | 'yz'), for flat meshes.
export function generatePlanarUVs(positions, plane = 'xy', scale = 1) {
  const n = Math.floor(positions.length / 3);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (plane === 'xz') { out[i * 2] = x / scale; out[i * 2 + 1] = z / scale; }
    else if (plane === 'yz') { out[i * 2] = z / scale; out[i * 2 + 1] = y / scale; }
    else { out[i * 2] = x / scale; out[i * 2 + 1] = y / scale; }
  }
  return out;
}
// Wrap generated UVs into [0,1] by tiling (fract) — keeps box projection usable.
export function wrapUVsToTile(uvs) {
  const out = new Float32Array(uvs.length);
  for (let i = 0; i < uvs.length; i++) out[i] = uvs[i] - Math.floor(uvs[i]);
  return out;
}

// ---------- bake approximations (honest: NOT ray-traced) ----------
// AO proxy: per-vertex, from how much the vertex normal disagrees with the
// average normal of its neighbouring faces. Flat areas -> ~1.0 (open),
// sharp concave folds -> lower (occluded). Returns Float32Array [0..1].
export function approximateVertexAO(positions, normals, indices) {
  const n = Math.floor(positions.length / 3);
  const out = new Float32Array(n).fill(1);
  if (!normals || !indices) return out;
  const triCount = Math.floor(indices.length / 3);
  const acc = new Float32Array(n * 3);
  const cnt = new Float32Array(n);
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    // face normal
    const e1x = positions[b * 3] - positions[a * 3], e1y = positions[b * 3 + 1] - positions[a * 3 + 1], e1z = positions[b * 3 + 2] - positions[a * 3 + 2];
    const e2x = positions[c * 3] - positions[a * 3], e2y = positions[c * 3 + 1] - positions[a * 3 + 1], e2z = positions[c * 3 + 2] - positions[a * 3 + 2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const vi of [a, b, c]) { acc[vi * 3] += nx; acc[vi * 3 + 1] += ny; acc[vi * 3 + 2] += nz; cnt[vi]++; }
  }
  for (let i = 0; i < n; i++) {
    if (!cnt[i]) continue;
    const ax = acc[i * 3] / cnt[i], ay = acc[i * 3 + 1] / cnt[i], az = acc[i * 3 + 2] / cnt[i];
    const alen = Math.hypot(ax, ay, az) || 1;
    // dot(vertex normal, mean neighbour-face normal): 1 = flat/open, <1 = fold
    const dot = Math.max(-1, Math.min(1,
      (normals[i * 3] * ax + normals[i * 3 + 1] * ay + normals[i * 3 + 2] * az) / alen));
    out[i] = 0.35 + 0.65 * Math.max(0, dot); // clamp to [0.35, 1]
  }
  return out;
}

// Normal map from a heightfield (e.g. a canvas greyscale bump): Sobel gradient.
// height: flat [0..1] w*h; returns flat RGB [0..255] w*h*3 (tangent-space normal).
export function normalMapFromHeight(height, width, heightPx, strength = 1) {
  const out = new Uint8Array(width * heightPx * 3);
  const at = (x, y) => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(heightPx - 1, y));
    return height[cy * width + cx];
  };
  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const inv = 1 / (Math.hypot(dx, dy, 1) || 1);
      const i = (y * width + x) * 3;
      out[i] = Math.round((dx * inv * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((1 * inv * 0.5 + 0.5) * 255);
    }
  }
  return out;
}

// ---------- optimization plan ----------
// A plan step has {id, label, applies}: `applies` is true only when the
// step would really change something. Steps that would not change anything
// are still LISTED (so the user sees what was considered) but do not count
// as work: `hasWork` is false when NO step applies, and the app then shows
// "Không có gì để tối ưu" and disables Apply — the real site's behaviour
// (A3-3, 2026-11-30). Before this fix the compress step always had
// applies: true, so Apply was always offered even for a file that was
// already at the target size and format.
//
// Compress applies when the texture would actually be rewritten: its size
// changes (resize) OR its format changes. format 'original' means "keep
// the source format" — with no resize and the source format kept, there is
// nothing to compress. When the source format is unknown (no dimensions
// parsed) the step still applies: we cannot prove there is nothing to do.
export function buildOptimizationPlan(measurement, options = {}) {
  const { maxDim = 1024, format = 'original', quality = 0.85, generateUV = true, bakeAO = false, bakeNormal = false } = options;
  const steps = [];
  const recs = [];
  if (measurement.missingUV) {
    steps.push({ id: 'gen-uv', label: 'Tạo UV còn thiếu (box projection)', applies: generateUV });
    recs.push('Một số mesh không có UV — tạo UV bằng box projection rồi mới bake/resize.');
  }
  if (measurement.uvOverflow) {
    steps.push({ id: 'fix-overflow', label: 'Cảnh báo UV tràn [0,1] (xem lại, không tự sửa)', applies: false });
    recs.push(`${measurement.overflowCount} UV nằm ngoài [0,1] — kiểm tra wrap/repeat trước khi xuất.`);
  }
  for (const t of measurement.textures || []) {
    const srcFormat = (t.format || '').toLowerCase() || null; // e.g. 'jpg' (from parseImageDimensions) or null
    const targetFormat = format === 'original' ? srcFormat : format;
    let resized = false;
    if (t.width && t.height) {
      const r = resizeDimensions(t.width, t.height, maxDim);
      resized = r.changed;
      steps.push({ id: `resize-${t.index}`, label: `Thu nhỏ texture ${t.name}: ${t.width}×${t.height} → ${r.width}×${r.height}`, applies: r.changed });
      if (r.changed) recs.push(`Texture ${t.name} (${t.width}×${t.height}) thu nhỏ còn ${r.width}×${r.height}.`);
    }
    const formatChanges = srcFormat ? (targetFormat && targetFormat !== srcFormat) : true;
    const compressApplies = resized || formatChanges;
    steps.push({ id: `compress-${t.index}`,
      label: targetFormat ? `Nén texture ${t.name} → ${targetFormat.toUpperCase()} (q=${quality})` : `Nén texture ${t.name} (không rõ định dạng gốc — nén lại theo định dạng đã chọn)`,
      applies: compressApplies });
    if (compressApplies && targetFormat && srcFormat && targetFormat !== srcFormat) {
      recs.push(`Texture ${t.name} chuyển ${srcFormat.toUpperCase()} → ${targetFormat.toUpperCase()}.`);
    }
  }
  if (bakeAO) steps.push({ id: 'bake-ao', label: 'Bake AO (xấp xỉ — curvature proxy, không ray-trace)', applies: true });
  if (bakeNormal) steps.push({ id: 'bake-normal', label: 'Bake Normal (xấp xỉ — từ pháp tuyến mặt)', applies: true });
  return { steps, recommendations: recs, format, quality, maxDim,
    hasWork: steps.some((s) => s.applies) };
}

// ---------- material -> texture-slot map (A3-4) ----------
// Pure mapping from a glTF JSON document to which SOURCE IMAGE each
// material slot uses. The browser app uses this to replace textures by
// SLOT (map / normalMap / roughnessMap / ...) instead of by material index
// — the old code assigned `usedCanvases[mi % usedCanvases.length]`, so with
// 2+ materials the second material silently got the first material's
// texture. Returns [{index, name, slots: {map, normalMap, roughnessMap,
// metalnessMap, aoMap, emissiveMap}}] with image indices (or null when the
// slot is unused). metallicRoughnessTexture feeds BOTH roughnessMap and
// metalnessMap in three.js, so both slots map to the same image index —
// and the app replaces both from the same resized canvas.
const GLTF_SLOT_DEFS = [
  ['map', (m) => m.pbrMetallicRoughness?.baseColorTexture],
  ['normalMap', (m) => m.normalTexture],
  ['roughnessMap', (m) => m.pbrMetallicRoughness?.metallicRoughnessTexture],
  ['metalnessMap', (m) => m.pbrMetallicRoughness?.metallicRoughnessTexture],
  ['aoMap', (m) => m.occlusionTexture],
  ['emissiveMap', (m) => m.emissiveTexture],
];
export function buildMaterialSlotMap(gltf) {
  const textures = gltf.textures || [];
  const out = [];
  for (let i = 0; i < (gltf.materials || []).length; i++) {
    const mat = gltf.materials[i] || {};
    const slots = {};
    for (const [slot, getTex] of GLTF_SLOT_DEFS) {
      const texRef = getTex(mat);
      let imageIndex = null;
      if (texRef && texRef.index !== undefined && textures[texRef.index] && textures[texRef.index].source !== undefined) {
        imageIndex = textures[texRef.index].source;
      }
      slots[slot] = imageIndex;
    }
    out.push({ index: i, name: mat.name || '', slots });
  }
  return out;
}
// Find the slot-map entry for a THREE material: by glTF material name
// first (GLTFLoader preserves material names); unnamed/duplicate names
// fall back to null so the caller can keep its old behaviour for that
// material instead of guessing a slot.
export function findSlotMapEntry(slotMap, materialName) {
  if (!materialName) return null;
  const hits = slotMap.filter((e) => e.name === materialName);
  return hits.length === 1 ? hits[0] : null;
}
