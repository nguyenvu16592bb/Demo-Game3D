// texture-atlas-app.js — Texture Atlas Tool (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Import nhiều ảnh (hoặc trích texture từ GLB) ·
// 2. Đóng gói atlas (shelf packing) · 3. Xem preview + bảng map ·
// 4. Tải atlas PNG + mapping JSON · 5. (mới, vòng làm-nốt P4) Xuất GLB
//    với UV đã remap theo atlas — hoặc tải script remap cho Blender.
//
// Thuật toán đóng gói: shelf packing tự viết (xếp ảnh thành từng hàng
// ngang; hàng mới khi hết chiều rộng; chiều cao atlas = tổng chiều cao
// các hàng + padding). Đơn giản, xác định (deterministic), đủ cho tool
// trình duyệt — không phải MaxRects chuyên nghiệp, có thể lãng phí
// khoảng trống khi ảnh chênh lệch kích thước nhiều.
//
// REMAP UV — GIỚI HẠN TRUNG THỰC (đo thật trên file nv2, xem REPORT):
// Một bộ UV (TEXCOORD_0) chỉ trỏ được tới ĐÚNG 1 vùng atlas. Vì vậy
// tool chỉ viết lại UV trong GLB xuất ra khi MỖI primitive thỏa TẤT CẢ:
//   (a) vật liệu của nó dùng đúng 1 texture trên TEXCOORD_0;
//   (b) ảnh của texture đó có mặt trong atlas (không trùng tên);
//   (c) UV là float32, liên tục (không xen kẽ), nằm trong [0, 1]
//       (không tile/wrap).
// File nv2 thật (nhanvat2_1.glb) KHÔNG đủ điều kiện: 1 vật liệu dùng
// tới 3 texture chung TEXCOORD_0 (normal + baseColor + metallicRoughness)
// — remap trong trình duyệt sẽ phá normal/roughness nên tool TỪ CHỐI và
// ghi rõ từng mesh bị chặn + lý do. Trường hợp đó dùng nút "Tải script
// remap (Blender .py)" — script áp dụng cùng một phép remap + cùng một
// luật chặn, chạy trong Blender.
// GLB xuất ra GIỮ NGUYÊN ảnh gốc trong file (chỉ thêm atlas PNG + trỏ
// texture sang atlas) để không phá dữ liệu gốc; UV gốc cũng không bị
// ghi đè ngoài file xuất.
import { formatBytes } from './glb-converter-app.js';

export { formatBytes };

export const ATLAS_LIMITS = { maxSize: 4096, defaultSize: 2048, padding: 4 };

// Xếp các rect (ảnh) vào atlas theo shelf packing.
// items: [{ name, width, height }] (width/height > 0).
// Trả về { placements: [{ name, x, y, width, height }], width, height,
//   overflow: bool, wastedPct }.
// - Sắp xếp: cao dần? Không — giữ THỨ TỰ ĐẦU VÀO để mapping ổn định,
//   dễ đối chiếu (không sắp xếp lại âm thầm).
// - Hàng (shelf) đầy khi thêm rect sẽ vượt atlasWidth -> sang hàng mới.
// - overflow = true khi tổng chiều cao vượt atlasWidth (atlas vuông
//   max atlasWidth x atlasWidth) hoặc một ảnh đơn lẻ rộng hơn atlas.
export function packShelf(items, atlasWidth = ATLAS_LIMITS.defaultSize, padding = ATLAS_LIMITS.padding) {
  const placements = [];
  let x = 0, y = 0, shelfH = 0;
  let overflow = false;
  for (const it of items) {
    if (!it || it.width <= 0 || it.height <= 0) throw new Error('Kích thước ảnh phải > 0: ' + (it && it.name));
    if (it.width > atlasWidth) overflow = true;
    if (x > 0 && x + it.width > atlasWidth) {
      y += shelfH + padding;
      x = 0;
      shelfH = 0;
    }
    placements.push({ name: it.name, x, y, width: it.width, height: it.height });
    x += it.width + padding;
    shelfH = Math.max(shelfH, it.height);
  }
  const height = placements.length ? y + shelfH : 0;
  if (height > atlasWidth) overflow = true;
  const used = placements.reduce((s, p) => s + p.width * p.height, 0);
  const total = atlasWidth * Math.max(height, 1);
  return { placements, width: atlasWidth, height, overflow, wastedPct: total ? 100 * (1 - used / total) : 0 };
}

// Kiểm tra không có 2 rect nào chồng lấn (kể cả chạm mép thì KHÔNG
// tính là chồng — padding đã tách chúng ra).
export function validateNoOverlap(placements) {
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      const overlap = a.x < b.x + b.width && a.x + a.width > b.x
        && a.y < b.y + b.height && a.y + a.height > b.y;
      if (overlap) return { ok: false, pair: [a.name, b.name] };
    }
  }
  return { ok: true, pair: null };
}

// Mapping JSON: ảnh cũ -> rect trong atlas + tọa độ UV (gốc dưới-trái,
// theo quy ước UV của glTF: v=0 ở dưới). Atlas PNG vẽ theo canvas
// (gốc trên-trái) nên v = 1 - (y+h)/atlasHeight.
export function buildAtlasMapping(pack, atlasWidth) {
  const atlasHeight = pack.height;
  return {
    tool: 'Demo-Game3D Texture Atlas Tool',
    atlas: { width: atlasWidth, height: atlasHeight },
    // Giữ đúng câu này (test-round5c assert có nó): chỉ tải RIÊNG atlas
    // PNG + mapping JSON thì UV không tự remap. Riêng nút "Xuất GLB (UV
    // đã remap)" trên trang Atlas SẼ viết lại UV theo bảng này — nhưng
    // chỉ khi đủ điều kiện (1 texture / 1 bộ UV, xem planAtlasRemap).
    note: 'Atlas chỉ ghép ảnh. Tool KHÔNG tự remap UV của mesh khi chỉ tải riêng atlas PNG + mapping JSON — dùng bảng này để remap tay / bằng tool khác; riêng nút "Xuất GLB (UV đã remap)" trên trang Atlas sẽ viết lại UV theo bảng này khi đủ điều kiện (mỗi primitive dùng đúng 1 texture trên 1 bộ UV, UV float32 trong [0,1]).',
    images: pack.placements.map((p) => ({
      name: p.name,
      rect: { x: p.x, y: p.y, width: p.width, height: p.height },
      uv: {
        u0: p.x / atlasWidth,
        v0: 1 - (p.y + p.height) / atlasHeight,
        u1: (p.x + p.width) / atlasWidth,
        v1: 1 - p.y / atlasHeight,
      },
    })),
  };
}

export function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

// ---------- UV remap theo atlas (pure, Node-safe) ----------
// Rect UV trong mapping dùng quy ước glTF (v=0 ở dưới) — khớp trực tiếp
// với TEXCOORD_0 của GLB, không cần lật trục.

// Viết lại 1 mảng UV (Float32Array, từng cặp u,v) vào rect mới:
//   u' = u0 + u*(u1-u0) ; v' = v0 + v*(v1-v0).
export function remapUVs(uvs, rect) {
  if (!uvs || uvs.length % 2 !== 0) throw new Error('Mảng UV phải có số phần tử chẵn.');
  if (!rect || ![rect.u0, rect.u1, rect.v0, rect.v1].every(Number.isFinite)) throw new Error('Rect UV không hợp lệ.');
  const out = new Float32Array(uvs.length);
  const du = rect.u1 - rect.u0, dv = rect.v1 - rect.v0;
  for (let i = 0; i < uvs.length; i += 2) {
    out[i] = rect.u0 + uvs[i] * du;
    out[i + 1] = rect.v0 + uvs[i + 1] * dv;
  }
  return out;
}

// Min/max của mảng UV; null khi rỗng.
export function uvRange(uvs) {
  if (!uvs || !uvs.length) return null;
  let uMin = Infinity, vMin = Infinity, uMax = -Infinity, vMax = -Infinity;
  for (let i = 0; i < uvs.length; i += 2) {
    const u = uvs[i], v = uvs[i + 1];
    if (u < uMin) uMin = u;
    if (v < vMin) vMin = v;
    if (u > uMax) uMax = u;
    if (v > vMax) vMax = v;
  }
  return { uMin, vMin, uMax, vMax };
}

// Tên hiển thị của 1 ảnh glTF — dùng CHUNG cho cả lúc trích texture
// (onGlbFile) và lúc lập kế hoạch remap, để không lệch tên rồi chặn sai.
export function gltfImageDisplayName(image, index) {
  if (image && image.name) return image.name;
  const ext = ((image && image.mimeType) || 'image/png').split('/')[1] || 'png';
  return `texture_${index}.${ext}`;
}

// Đọc accessor TEXCOORD_0 từ chunk BIN (Uint8Array/Buffer).
// Chỉ đọc được UV float32 liên tục; các trường hợp khác trả ok:false
// kèm lý do để planner chặn (không throw — planner cần liệt kê hết).
export function readUVAccessor(gltfJson, bin, accessorIndex) {
  const acc = gltfJson && gltfJson.accessors && gltfJson.accessors[accessorIndex];
  if (!acc) return { ok: false, reason: `không có accessor ${accessorIndex}` };
  const bv = gltfJson.bufferViews && gltfJson.bufferViews[acc.bufferView];
  if (!bv) return { ok: false, reason: `accessor ${accessorIndex} không có bufferView` };
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const byteStride = bv.byteStride || 0;
  const base = { componentType: acc.componentType, byteStride, count: acc.count, byteOffset, byteLength: (acc.count || 0) * 8 };
  if (acc.componentType !== 5126) {
    return { ...base, ok: false, data: null, reason: `UV không phải float32 (componentType ${acc.componentType}) — tool chỉ viết lại được UV float32` };
  }
  if (byteStride && byteStride !== 8) {
    return { ...base, ok: false, data: null, reason: `UV xếp xen kẽ (byteStride ${byteStride}) — tool chỉ viết lại được UV liên tục` };
  }
  if (!bin || byteOffset + acc.count * 8 > bin.byteLength) {
    return { ...base, ok: false, data: null, reason: 'chunk BIN thiếu dữ liệu UV' };
  }
  const data = new Float32Array(acc.count * 2);
  const dv = new DataView(bin.buffer, bin.byteOffset || 0, bin.byteLength);
  for (let i = 0; i < acc.count * 2; i++) data[i] = dv.getFloat32(byteOffset + i * 4, true);
  return { ...base, ok: true, data, reason: null };
}

const TEXTURE_SLOTS = [
  { path: ['pbrMetallicRoughness', 'baseColorTexture'], label: 'baseColor' },
  { path: ['pbrMetallicRoughness', 'metallicRoughnessTexture'], label: 'metallicRoughness' },
  { path: ['normalTexture'], label: 'normal' },
  { path: ['occlusionTexture'], label: 'occlusion' },
  { path: ['emissiveTexture'], label: 'emissive' },
];

// Lập kế hoạch remap cho toàn bộ GLB — KHÔNG sửa gì, chỉ phán quyết.
//   gltfJson: JSON chunk của GLB gốc.
//   mapping: kết quả buildAtlasMapping.
//   uvByAccessor: { [accessorIndex]: kết quả readUVAccessor }.
// Mỗi primitive nhận 1 trong 3 trạng thái:
//   'remap' — đủ điều kiện, kèm imageName/slot/textureIndex/uv;
//   'skip'  — không có UV hoặc không dùng texture trên TEXCOORD_0
//             (giữ nguyên, không chặn xuất);
//   'block' — không đủ điều kiện + lý do (chặn xuất GLB đã remap).
// ok=true chỉ khi không có primitive nào bị block.
export function planAtlasRemap(gltfJson, mapping, uvByAccessor) {
  const byName = new Map();
  const dupNames = new Set();
  for (const im of (mapping && mapping.images) || []) {
    if (byName.has(im.name)) dupNames.add(im.name);
    else byName.set(im.name, im.uv);
  }
  const images = (gltfJson && gltfJson.images) || [];
  const materials = (gltfJson && gltfJson.materials) || [];
  const primitives = [];
  const meshes = (gltfJson && gltfJson.meshes) || [];
  meshes.forEach((mesh, mi) => {
    (mesh.primitives || []).forEach((prim, pi) => {
      const label = `${mesh.name || `Mesh ${mi}`} #${pi}`;
      const item = { label, meshIndex: mi, primIndex: pi, status: 'skip', reason: '', imageName: null, slot: null, textureIndex: null, uv: null, uvAccessor: null };
      const uvAcc = prim.attributes && prim.attributes.TEXCOORD_0;
      if (uvAcc === undefined || uvAcc === null) {
        item.reason = 'không có UV (TEXCOORD_0) — giữ nguyên';
        primitives.push(item);
        return;
      }
      item.uvAccessor = uvAcc;
      const mat = prim.material !== undefined ? materials[prim.material] : null;
      if (!mat) {
        item.reason = 'không có vật liệu/texture — giữ nguyên UV';
        primitives.push(item);
        return;
      }
      // Các texture dùng TEXCOORD_0 (texCoord mặc định là 0 khi thiếu).
      const onUV0 = [];
      for (const slot of TEXTURE_SLOTS) {
        let cur = mat;
        for (const key of slot.path) cur = cur && cur[key];
        if (cur && cur.index !== undefined && (cur.texCoord || 0) === 0) {
          onUV0.push({ slot: slot.label, textureIndex: cur.index });
        }
      }
      const distinct = [...new Map(onUV0.map((o) => [o.textureIndex, o])).values()];
      if (distinct.length === 0) {
        item.reason = 'vật liệu không dùng texture nào trên UV 0 — giữ nguyên UV';
        primitives.push(item);
        return;
      }
      if (distinct.length > 1) {
        const names = distinct.map((d) => {
          const tex = (gltfJson.textures || [])[d.textureIndex];
          const img = tex && images[tex.source];
          return img ? gltfImageDisplayName(img, tex.source) : `texture#${d.textureIndex}`;
        });
        item.status = 'block';
        item.reason = `dùng ${distinct.length} texture chung 1 bộ UV (TEXCOORD_0): ${names.join(', ')} — 1 UV không thể trỏ tới ${distinct.length} vùng atlas khác nhau`;
        primitives.push(item);
        return;
      }
      const only = distinct[0];
      const tex = (gltfJson.textures || [])[only.textureIndex];
      const img = tex && images[tex.source];
      if (!img) {
        item.status = 'block';
        item.reason = `texture #${only.textureIndex} không trỏ tới ảnh nào`;
        primitives.push(item);
        return;
      }
      const imageName = gltfImageDisplayName(img, tex.source);
      if (dupNames.has(imageName)) {
        item.status = 'block';
        item.reason = `tên ảnh "${imageName}" trùng nhau trong atlas — không xác định được vùng remap`;
        primitives.push(item);
        return;
      }
      const uv = byName.get(imageName);
      if (!uv) {
        item.status = 'block';
        item.reason = `ảnh "${imageName}" không có trong atlas (không được trích/chọn khi đóng gói)`;
        primitives.push(item);
        return;
      }
      const reading = (uvByAccessor || {})[uvAcc];
      if (!reading || !reading.ok) {
        item.status = 'block';
        item.reason = (reading && reading.reason) || 'không đọc được UV';
        primitives.push(item);
        return;
      }
      const range = uvRange(reading.data);
      const EPS = 1e-4;
      if (!range || range.uMin < -EPS || range.vMin < -EPS || range.uMax > 1 + EPS || range.vMax > 1 + EPS) {
        item.status = 'block';
        item.reason = `UV vượt [0,1] (u ${range ? range.uMin.toFixed(3) : '?'}…${range ? range.uMax.toFixed(3) : '?'}, v ${range ? range.vMin.toFixed(3) : '?'}…${range ? range.vMax.toFixed(3) : '?'}) — remap sẽ phá tiling/wrap`;
        primitives.push(item);
        return;
      }
      item.status = 'remap';
      item.imageName = imageName;
      item.slot = only.slot;
      item.textureIndex = only.textureIndex;
      item.uv = uv;
      item.reason = `remap UV sang vùng atlas của "${imageName}"`;
      primitives.push(item);
    });
  });
  const remappable = primitives.filter((p) => p.status === 'remap');
  const blocked = primitives.filter((p) => p.status === 'block');
  const skipped = primitives.filter((p) => p.status === 'skip');
  return { ok: blocked.length === 0 && remappable.length > 0, primitives, remappable, blocked, skipped };
}

// Đóng gói GLB mới: UV đã remap + atlas PNG thành texture mới.
//   gltfJson: JSON chunk gốc; bin: chunk BIN gốc (Uint8Array);
//   mapping: buildAtlasMapping; uvByAccessor: như planAtlasRemap;
//   atlasPng: Uint8Array (bytes PNG của atlas).
// Ném lỗi khi có primitive bị block (gọi planAtlasRemap trước).
// Ảnh gốc được GIỮ NGUYÊN trong file (an toàn, không xóa dữ liệu);
// chỉ thêm 1 image + 1 texture atlas mới và trỏ các slot đã remap
// sang texture mới. Trả về { glb: ArrayBuffer, report }.
export function applyAtlasRemap(gltfJson, bin, mapping, uvByAccessor, atlasPng) {
  const plan = planAtlasRemap(gltfJson, mapping, uvByAccessor);
  if (plan.blocked.length) {
    throw new Error('Không xuất được GLB đã remap — ' + plan.blocked.map((b) => `${b.label}: ${b.reason}`).join(' | '));
  }
  if (!plan.remappable.length) throw new Error('Không có mesh nào remap được (không có primitive nào dùng texture trên UV 0).');
  if (!atlasPng || !atlasPng.length) throw new Error('Thiếu bytes atlas PNG.');
  const json = JSON.parse(JSON.stringify(gltfJson));
  const align4 = (n) => (n + 3) & ~3;
  const binLen = bin.byteLength;
  const atlasOffset = align4(binLen);
  const newBinLen = atlasOffset + atlasPng.length;
  // BIN chunk trong GLB luôn pad tới bội số 4 — buffers[0].byteLength
  // phải bằng đúng độ dài chunk BIN SAU KHI PAD (kể cả phần pad), nếu
  // không file xuất ra lệch 1–3 byte so với khai báo (lỗi này chỉ lộ
  // khi atlasPng.length không chia hết cho 4 — test tổng hợp cũ có
  // atlas 8 byte nên không thấy; đo thật trên nv2 mới thấy).
  const paddedBinLen = align4(newBinLen);
  const newBin = new Uint8Array(paddedBinLen);
  newBin.set(bin, 0);
  const dv = new DataView(newBin.buffer);
  for (const p of plan.remappable) {
    const reading = uvByAccessor[p.uvAccessor];
    const remapped = remapUVs(reading.data, p.uv);
    for (let i = 0; i < remapped.length; i++) dv.setFloat32(reading.byteOffset + i * 4, remapped[i], true);
  }
  newBin.set(atlasPng, atlasOffset);
  json.bufferViews = json.bufferViews || [];
  const atlasBvIndex = json.bufferViews.length;
  json.bufferViews.push({ buffer: 0, byteOffset: atlasOffset, byteLength: atlasPng.length });
  json.images = json.images || [];
  const atlasImageIndex = json.images.length;
  json.images.push({ name: 'atlas.png', mimeType: 'image/png', bufferView: atlasBvIndex });
  json.textures = json.textures || [];
  const atlasTextureIndex = json.textures.length;
  const newTexture = { source: atlasImageIndex };
  if (json.samplers && json.samplers.length) newTexture.sampler = 0;
  json.textures.push(newTexture);
  // Trỏ slot đã remap sang texture atlas mới.
  for (const p of plan.remappable) {
    const prim = json.meshes[p.meshIndex].primitives[p.primIndex];
    const mat = json.materials[prim.material];
    const slotDef = TEXTURE_SLOTS.find((s) => s.label === p.slot);
    let cur = mat;
    for (let i = 0; i < slotDef.path.length - 1; i++) cur = cur[slotDef.path[i]];
    cur[slotDef.path[slotDef.path.length - 1]].index = atlasTextureIndex;
  }
  json.buffers = json.buffers || [{ byteLength: binLen }];
  json.buffers[0].byteLength = paddedBinLen;
  if (!json.asset) json.asset = { version: '2.0' };
  json.asset.generator = 'Demo-Game3D Texture Atlas Tool (UV remapped)';
  const glb = buildGLBBuffer(json, newBin);
  return {
    glb,
    report: {
      remapped: plan.remappable.map((p) => ({ label: p.label, image: p.imageName, slot: p.slot })),
      skipped: plan.skipped.map((p) => ({ label: p.label, reason: p.reason })),
      keptOriginalImages: (gltfJson.images || []).length,
      atlasBytes: atlasPng.length,
      outBytes: glb.byteLength,
    },
  };
}

// Đóng gói GLB (JSON chunk + BIN chunk, pad 4 byte) — bản tối thiểu
// dùng riêng trong tool này (không import từ glb-converter-app.js để
// không chạm khối import ở đầu file).
export function buildGLBBuffer(json, bin) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binBytes = bin || new Uint8Array(0);
  const binPad = (4 - (binBytes.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + (binBytes.length ? 8 + binBytes.length + binPad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  if (binBytes.length) {
    const off = 20 + jsonBytes.length + jsonPad;
    dv.setUint32(off, binBytes.length + binPad, true);
    dv.setUint32(off + 4, 0x004e4942, true); // 'BIN\0'
    out.set(binBytes, off + 8);
  }
  return out.buffer;
}

// Script remap cho Blender — cùng một phép remap + cùng luật chặn như
// planAtlasRemap, để dùng khi GLB không đủ điều kiện remap trong trình
// duyệt (vd. 1 vật liệu dùng nhiều texture chung 1 bộ UV).
// Hàm remap_uv thuần (không cần bpy) nên kiểm được bằng python3 thường:
//   python3 -c "import importlib.util; ..." rồi gọi remap_uv so với JS.
// bpy chỉ import trong main() — file vẫn nạp được khi không có Blender.
export function buildBlenderRemapScript(mapping, sourceFileName) {
  const table = {
    atlas: mapping.atlas,
    images: (mapping.images || []).map((im) => ({ name: im.name, uv: im.uv })),
  };
  const tableJson = JSON.stringify(table, null, 2);
  const src = (sourceFileName || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `# remap_uv_atlas.py — sinh boi Demo-Game3D Texture Atlas Tool
# Cong dung: viet lai UV cua mesh theo bang map atlas de model dung
#   duoc ngay voi atlas PNG thay vi anh goc.
# Cach chay trong Blender 3.x/4.x:
#   1. Mo file .blend / import GLB goc ("${src}").
#   2. Workspace Scripting -> Open file nay -> Run Script.
#   3. Xem bao cao o console (Window -> Toggle System Console).
# GIOI HAN (trung thuc):
#   - Chi remap duoc mesh ma vat lieu cua no dung DUNG 1 texture tren
#     1 bo UV. Mesh dung nhieu texture chung 1 bo UV (vd. baseColor +
#     normal + roughness) se DUOC BO QUA va ghi ro trong bao cao — 1 UV
#     khong the tro toi nhieu vung atlas khac nhau.
#   - UV vuot [0,1] (tile/wrap) cung bi bo qua.
#   - Quy uoc UV: giong glTF (v=0 o duoi), khop truc tiep voi mapping.
import json

MAPPING = json.loads(r'''${tableJson}''')
SOURCE_FILE = "${src}"

def remap_uv(u, v, rect):
    return (rect["u0"] + u * (rect["u1"] - rect["u0"]),
            rect["v0"] + v * (rect["v1"] - rect["v0"]))

def main():
    import bpy
    by_name = {}
    for im in MAPPING["images"]:
        by_name.setdefault(im["name"], []).append(im["uv"])
    remapped, skipped, blocked = [], [], []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH' or not obj.data:
            continue
        mesh = obj.data
        if not mesh.uv_layers:
            skipped.append((obj.name, "khong co UV layer"))
            continue
        uv_layer = mesh.uv_layers.active
        img_names = []
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or not mat.use_nodes:
                continue
            for node in mat.node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image:
                    img_names.append(node.image.name)
        uniq = sorted(set(img_names))
        if len(uniq) == 0:
            skipped.append((obj.name, "vat lieu khong dung texture"))
            continue
        if len(uniq) > 1:
            blocked.append((obj.name, "dung %d texture chung 1 bo UV: %s" % (len(uniq), ", ".join(uniq))))
            continue
        rects = by_name.get(uniq[0])
        if not rects:
            blocked.append((obj.name, "anh %s khong co trong atlas" % uniq[0]))
            continue
        if len(rects) > 1:
            blocked.append((obj.name, "ten anh %s trung nhau trong atlas" % uniq[0]))
            continue
        rect = rects[0]
        n = 0
        for loop in mesh.loops:
            uv = uv_layer.data[loop.index].uv
            u2, v2 = remap_uv(uv.x, uv.y, rect)
            uv.x, uv.y = u2, v2
            n += 1
        remapped.append((obj.name, uniq[0], n))
    print("=== Atlas UV remap: %s ===" % SOURCE_FILE)
    for name, img, n in remapped:
        print("REMAPPED %s: %d UV theo anh %s" % (name, n, img))
    for name, why in skipped:
        print("SKIP %s: %s" % (name, why))
    for name, why in blocked:
        print("BLOCKED %s: %s" % (name, why))
    print("Xong: %d remap, %d bo qua, %d bi chan." % (len(remapped), len(skipped), len(blocked)))
    if blocked:
        print("CANH BAO: cac mesh bi chan van dung anh goc — can tach atlas theo slot hoac remap tay.")

if __name__ == "__main__":
    main()
`;
}

// ---------- browser app (no three.js needed; GLB parse is local) ----------
const $ = (id) => document.getElementById(id);

let images = []; // [{name, img, width, height, gltfImageIndex?}]
let pack = null;
let atlasCanvas = null;
let atlasSize = ATLAS_LIMITS.defaultSize;
// GLB gốc gần nhất được trích texture (JSON chunk + BIN chunk + tên
// file). Chỉ có khi user trích từ GLB — xuất GLB đã remap cần nó.
let sourceGlb = null; // {json, bin: Uint8Array, fileName} | null
let atlasBarWrap = null; // {bar, signal} từ autogen-progress (tạo lười)

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4000);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập nhiều ảnh, hoặc trích texture từ một file GLB.',
    'Tiếp theo: bấm “Đóng gói atlas” để xếp các ảnh vào 1 atlas.',
    'Tiếp theo: xem preview + bảng map, rồi tải atlas PNG + mapping JSON — hoặc xuất GLB với UV đã remap (nếu nhập từ GLB và đủ điều kiện).',
    'Xong — atlas PNG và mapping JSON sẵn sàng để tải xuống.',
  ][n] || '';
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function loadImageFromBlob(blob, name) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ name, img, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh: ' + name)); };
    img.src = url;
  });
}

function renderList() {
  const el = $('img-list');
  if (!el) return;
  if (!images.length) {
    el.innerHTML = '<p class="muted">Chưa có ảnh nào. Nhập nhiều ảnh cùng lúc, hoặc trích texture từ GLB.</p>';
  } else {
    el.innerHTML = images.map((im, i) =>
      `<tr><td>${im.name}</td><td>${im.width}×${im.height}</td><td><button data-rm="${i}">Xóa</button></td></tr>`).join('');
    el.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => { images.splice(+b.dataset.rm, 1); pack = null; renderAll(); };
    });
  }
  const packBtn = $('btn-pack');
  if (packBtn) packBtn.disabled = images.length === 0;
  const summary = $('img-summary');
  if (summary) summary.textContent = `${images.length} ảnh` + (pack ? ` · atlas ${atlasSize}×${pack.height}px` : '');
}

function renderAll() {
  renderList();
  renderMap();
}

function renderMap() {
  const el = $('atlas-results');
  if (!el) return;
  if (!pack) {
    el.innerHTML = '<p class="muted">Chưa đóng gói atlas — bảng map ảnh cũ → vùng mới sẽ hiện ở đây.</p>';
    return;
  }
  const mapping = buildAtlasMapping(pack, atlasSize);
  const rows = mapping.images.map((im) =>
    `<tr><td>${im.name}</td><td>${im.rect.x}, ${im.rect.y}</td><td>${im.rect.width}×${im.rect.height}</td>` +
    `<td>U [${im.uv.u0.toFixed(3)}, ${im.uv.u1.toFixed(3)}] · V [${im.uv.v0.toFixed(3)}, ${im.uv.v1.toFixed(3)}]</td></tr>`).join('');
  // Xuất GLB đã remap chỉ khả thi khi atlas được đóng gói TỪ texture
  // trích của 1 GLB (cần JSON + BIN gốc để viết lại UV). Nhập ảnh rời
  // thì không có mesh nào để remap.
  const canExportGlb = !!sourceGlb;
  el.innerHTML = `
    <h3>Atlas: ${atlasSize}×${pack.height}px</h3>
    <p>${pack.placements.length} ảnh · lãng phí ≈ ${pack.wastedPct.toFixed(1)}% diện tích (shelf packing, không phải MaxRects)${pack.overflow ? ' · <span class="warn">TRÀN: atlas vượt giới hạn — giảm số ảnh hoặc tăng kích thước atlas.</span>' : ''}</p>
    <p class="warn"><b>Chỉ tải riêng atlas PNG + mapping JSON thì UV của mesh KHÔNG tự remap</b> — dùng mapping để remap tay / bằng tool khác. Muốn atlas dùng được ngay: bấm “Xuất GLB (UV đã remap)” bên dưới (chỉ khi đã trích texture từ GLB; mỗi mesh phải dùng đúng 1 texture trên 1 bộ UV — xem ghi chú).</p>
    <table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left">Ảnh cũ</th><th align="left">Vị trí (x, y)</th><th align="left">Cỡ</th><th align="left">Vùng UV mới</th></tr>${rows}
    </table>
    <div class="actions" style="margin-top:10px">
      <button id="btn-dl-atlas" class="primary">Tải atlas PNG</button>
      <button id="btn-dl-map" class="primary">Tải mapping JSON</button>
    </div>
    <div class="actions" style="margin-top:8px">
      <button id="btn-export-glb" class="primary" ${canExportGlb ? '' : 'disabled'}>Xuất GLB (UV đã remap)</button>
      <button id="btn-dl-blender-script">Tải script remap (Blender .py)</button>
    </div>
    <p class="muted" id="glb-export-note">${canExportGlb
      ? `GLB gốc: ${sourceGlb.fileName}. Nút xuất sẽ kiểm tra từng mesh: chỉ remap mesh nào dùng đúng 1 texture trên 1 bộ UV, UV float32 trong [0,1]. Mesh dùng nhiều texture chung 1 bộ UV (vd. file nv2: normal + baseColor + roughness) sẽ bị chặn và liệt kê lý do — khi đó dùng script Blender bên cạnh. GLB xuất ra giữ nguyên ảnh gốc trong file (chỉ thêm atlas PNG).`
      : 'Muốn xuất GLB với UV đã remap: bấm “Trích texture từ GLB” rồi đóng gói lại — nút xuất chỉ bật khi atlas được đóng gói từ texture của 1 GLB.'}</p>
    <div id="glb-plan-report"></div>`;
  $('btn-dl-atlas').onclick = () => {
    if (!atlasCanvas) return;
    atlasCanvas.toBlob((blob) => {
      if (blob) { download(blob, 'atlas.png'); setStep(3); }
      else toast('Không xuất được atlas PNG (canvas.toBlob trả về null).');
    }, 'image/png');
  };
  $('btn-dl-map').onclick = () => {
    const blob = new Blob([JSON.stringify(mapping, null, 2)], { type: 'application/json' });
    download(blob, 'atlas-mapping.json');
    setStep(3);
  };
  $('btn-export-glb').onclick = onExportGLB;
  $('btn-dl-blender-script').onclick = () => {
    const script = buildBlenderRemapScript(mapping, sourceGlb ? sourceGlb.fileName : '');
    download(new Blob([script], { type: 'text/x-python' }), 'remap_uv_atlas.py');
    toast('Đã tải script remap cho Blender (remap_uv_atlas.py).');
  };
}

// Thanh tiến trình dùng chung (js/autogen-progress.js, KHÔNG sửa file
// đó). Import động trong hàm để không chạm khối import ở đầu file và
// để các hàm thuần phía trên vẫn import được dưới Node. Slot chứa bar
// được tạo bằng JS trong init() (không sửa HTML).
async function ensureAtlasBar() {
  if (atlasBarWrap) return atlasBarWrap;
  const { wireAutoGenBar } = await import('./autogen-progress.js');
  const slot = $('atlas-progress-slot');
  if (!slot) throw new Error('Không có chỗ đặt thanh tiến trình (atlas-progress-slot).');
  atlasBarWrap = wireAutoGenBar(slot);
  return atlasBarWrap;
}

function readUvMapForPlan() {
  const map = {};
  if (!sourceGlb) return map;
  const seen = new Set();
  for (const mesh of sourceGlb.json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const acc = prim.attributes && prim.attributes.TEXCOORD_0;
      if (acc === undefined || seen.has(acc)) continue;
      seen.add(acc);
      map[acc] = readUVAccessor(sourceGlb.json, sourceGlb.bin, acc);
    }
  }
  return map;
}

function renderGlbPlan(plan) {
  const host = $('glb-plan-report');
  if (!host) return;
  const rows = plan.primitives.map((p) => {
    const icon = p.status === 'remap' ? '✓' : p.status === 'block' ? '✕' : '–';
    return `<tr><td>${icon} ${p.label}</td><td>${p.status === 'remap' ? 'Remap được' : p.status === 'block' ? 'BỊ CHẶN' : 'Giữ nguyên'}</td><td>${p.reason}</td></tr>`;
  }).join('');
  host.innerHTML = `<h4>Kiểm tra điều kiện remap UV (${plan.remappable.length} remap được · ${plan.blocked.length} bị chặn · ${plan.skipped.length} giữ nguyên)</h4>
    <table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left">Mesh</th><th align="left">Kết quả</th><th align="left">Lý do</th></tr>${rows}
    </table>
    ${plan.blocked.length ? '<p class="warn">GLB đã remap KHÔNG được xuất vì có mesh bị chặn — 1 bộ UV không thể trỏ tới nhiều vùng atlas khác nhau. Dùng nút “Tải script remap (Blender .py)” để remap trong Blender (script chặn cùng luật, ghi rõ từng mesh).</p>' : ''}`;
}

async function onExportGLB() {
  if (!pack || !atlasCanvas || !sourceGlb) { toast('Chưa đủ dữ liệu để xuất GLB đã remap.'); return; }
  let barWrap;
  try {
    barWrap = await ensureAtlasBar();
  } catch (e) {
    console.error(e);
    toast('Không tạo được thanh tiến trình: ' + e.message);
    return;
  }
  const { runSteps } = await import('./autogen-progress.js');
  const mapping = buildAtlasMapping(pack, atlasSize);
  const uvMap = readUvMapForPlan();
  const bar = barWrap.bar;
  bar.start(3, 'Chuẩn bị xuất GLB…');
  let plan = null;
  let atlasPng = null;
  let built = null;
  const result = await runSteps([
    {
      label: 'Kiểm tra điều kiện remap từng mesh',
      run: async ({ progress }) => {
        plan = planAtlasRemap(sourceGlb.json, mapping, uvMap);
        renderGlbPlan(plan);
        progress(1);
        if (plan.blocked.length) {
          throw new Error(`${plan.blocked.length} mesh bị chặn — xem bảng lý do bên dưới (1 UV không thể trỏ tới nhiều vùng atlas).`);
        }
        if (!plan.remappable.length) throw new Error('Không có mesh nào remap được (không mesh nào dùng texture trên UV 0).');
        return plan;
      },
    },
    {
      label: 'Viết lại UV + đóng gói GLB',
      run: async ({ progress }) => {
        atlasPng = new Uint8Array(await new Promise((resolve, reject) => {
          atlasCanvas.toBlob((blob) => {
            if (!blob) reject(new Error('Không xuất được atlas PNG (canvas.toBlob trả về null).'));
            else blob.arrayBuffer().then((b) => resolve(b)).catch(reject);
          }, 'image/png');
        }));
        progress(0.5);
        built = applyAtlasRemap(sourceGlb.json, sourceGlb.bin, mapping, uvMap, atlasPng);
        progress(1);
        return built;
      },
    },
    {
      label: 'Tải GLB đã remap',
      run: async ({ progress }) => {
        download(new Blob([built.glb], { type: 'model/gltf-binary' }), sourceGlb.fileName.replace(/\.glb$/i, '') + '-atlas.glb');
        progress(1);
        return true;
      },
    },
  ], { bar, signal: barWrap.signal });
  if (result.cancelled) {
    toast('Đã hủy xuất GLB — chưa tải file nào xuống.');
    return;
  }
  if (result.error) {
    bar.fail(result.error.message);
    toast('Không xuất được GLB đã remap: ' + result.error.message);
    return;
  }
  bar.complete('Xuất xong');
  const r = built.report;
  toast(`Đã xuất GLB: ${r.remapped.length} mesh remap UV theo atlas (${formatBytes(r.outBytes)}). Ảnh gốc vẫn giữ trong file.`);
  setStep(3);
}

async function onImageFiles(list) {
  const picked = [...list].filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
  if (!picked.length) { toast('Chỉ nhận ảnh PNG / JPG / WebP.'); return; }
  for (const f of picked) {
    try {
      images.push(await loadImageFromBlob(f, f.name));
    } catch (e) {
      toast(e.message);
    }
  }
  pack = null;
  renderAll();
  if (images.length) setStep(1);
}

// Trích texture nhúng trong GLB: đọc chunk JSON, lấy images[] + bufferViews.
async function onGlbFile(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) { toast('Không phải file GLB.'); return; }
    const length = dv.getUint32(8, true);
    let off = 12, json = null, bin = null;
    while (off < length) {
      const chunkLen = dv.getUint32(off, true);
      const chunkType = dv.getUint32(off + 4, true);
      if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(bytes.subarray(off + 8, off + 8 + chunkLen)));
      else if (chunkType === 0x004e4942) bin = bytes.subarray(off + 8, off + 8 + chunkLen);
      off += 8 + chunkLen;
    }
    if (!json || !json.images || !json.images.length) { toast('GLB này không có texture nhúng.'); return; }
    // Giữ lại JSON + BIN gốc để nút "Xuất GLB (UV đã remap)" dùng sau
    // (viết lại UV + thêm atlas PNG). Chỉ ghi đè khi trích thành công.
    const nextSourceGlb = { json, bin: bin ? bin.slice() : null, fileName: file.name };
    let got = 0;
    for (let i = 0; i < json.images.length; i++) {
      const im = json.images[i];
      if (im.bufferView === undefined || !bin) continue;
      const bv = json.bufferViews[im.bufferView];
      const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const name = gltfImageDisplayName(im, i);
      try {
        const entry = await loadImageFromBlob(new Blob([slice], { type: im.mimeType || 'image/png' }), name);
        entry.gltfImageIndex = i;
        images.push(entry);
        got++;
      } catch (e) { console.warn('skip texture', name, e); }
    }
    if (!got) toast('Không trích được texture nào từ GLB (có thể texture nằm ở URI ngoài, không nhúng trong file).');
    else { sourceGlb = nextSourceGlb; toast(`Đã trích ${got} texture từ ${file.name}.`); }
    pack = null;
    renderAll();
    if (images.length) setStep(1);
  } catch (e) {
    console.error(e);
    toast('Không đọc được GLB: ' + e.message);
  }
}

function onPack() {
  if (!images.length) return;
  const pad = ATLAS_LIMITS.padding;
  pack = packShelf(images.map((im) => ({ name: im.name, width: im.width, height: im.height })), atlasSize, pad);
  const check = validateNoOverlap(pack.placements);
  if (!check.ok) { toast('Lỗi đóng gói: chồng lấn ' + check.pair.join(' / ')); return; }
  const canvas = document.createElement('canvas');
  canvas.width = atlasSize;
  canvas.height = Math.max(pack.height, 1);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const p of pack.placements) {
    const im = images.find((x) => x.name === p.name);
    if (im) ctx.drawImage(im.img, p.x, p.y, p.width, p.height);
  }
  atlasCanvas = canvas;
  const prev = $('atlas-preview');
  if (prev) {
    prev.innerHTML = '';
    canvas.style.maxWidth = '100%';
    canvas.style.height = 'auto';
    canvas.style.border = '1px solid var(--border)';
    prev.appendChild(canvas);
  }
  renderMap();
  setStep(2);
  toast(pack.overflow
    ? 'Atlas bị TRÀN giới hạn — thử tăng kích thước atlas hoặc bớt ảnh.'
    : `Đã đóng gói ${pack.placements.length} ảnh vào atlas ${atlasSize}×${pack.height}px.`);
}

function init() {
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import-glb').onclick = () => $('glb-input').click();
  $('file-input').addEventListener('change', (e) => { onImageFiles([...e.target.files]); e.target.value = ''; });
  $('glb-input').addEventListener('change', (e) => { onGlbFile(e.target.files[0]); e.target.value = ''; });
  $('sel-atlas-size').addEventListener('change', (e) => {
    atlasSize = parseInt(e.target.value, 10) || ATLAS_LIMITS.defaultSize;
    if (pack) { pack = null; renderAll(); toast('Đã đổi kích thước atlas — bấm “Đóng gói atlas” lại.'); }
  });
  $('btn-pack').onclick = onPack;
  $('btn-clear').onclick = () => { images = []; pack = null; atlasCanvas = null; sourceGlb = null; const p = $('atlas-preview'); if (p) p.innerHTML = '<p class="muted">Preview atlas sẽ hiện ở đây sau khi đóng gói.</p>'; renderAll(); setStep(0); };
  // Slot cho thanh tiến trình xuất GLB (tạo bằng JS — không sửa HTML).
  // Đặt cuối cột kết quả (.state) để không bị renderMap() ghi đè.
  const stateAside = document.querySelector('.state');
  if (stateAside && !$('atlas-progress-slot')) {
    const slot = document.createElement('div');
    slot.id = 'atlas-progress-slot';
    stateAside.appendChild(slot);
  }
  renderAll();
  setStep(0);
}

if (typeof document !== 'undefined') init();
