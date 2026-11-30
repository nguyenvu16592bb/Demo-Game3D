// addonmgr-blinfo.js — Đọc bl_info từ file .py / .zip của add-on Blender,
// ngay trong trình duyệt (không tải lên đâu). Hỗ trợ:
//  - file .py: đọc trực tiếp bl_info = {...}
//  - file .zip: tìm __init__.py (gốc hoặc 1 thư mục con), giải nén entry
//    (stored = 0, deflate = 8 qua hàm inflateRaw do caller cung cấp —
//    trình duyệt dùng DecompressionStream('deflate-raw'), Node dùng zlib).
// Lỗi trung thực: thiếu __init__.py / thiếu bl_info / không phải zip.

// ---------- bl_info parser ----------
export function parseBlInfo(pyText) {
  if (typeof pyText !== 'string' || !pyText.includes('bl_info')) {
    return { ok: false, reason: 'Không tìm thấy bl_info trong file' };
  }
  const m = pyText.match(/bl_info\s*=\s*\{/);
  if (!m) return { ok: false, reason: 'Không tìm thấy bl_info = {...} trong file' };
  let i = m.index + m[0].length - 1; // vị trí '{'
  let depth = 0, end = -1;
  let inStr = null, esc = false;
  for (; i < pyText.length; i++) {
    const c = pyText[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) return { ok: false, reason: 'bl_info {...} không đóng ngoặc — file hỏng?' };
  const body = pyText.slice(m.index, end + 1);
  const strField = (key) => {
    const r = body.match(new RegExp(`['"]${key}['"]\\s*:\\s*['"]([^'"]*)['"]`));
    return r ? r[1] : null;
  };
  const tupleField = (key) => {
    const r = body.match(new RegExp(`['"]${key}['"]\\s*:\\s*\\(\\s*([0-9]+)\\s*,\\s*([0-9]+)\\s*,\\s*([0-9]+)\\s*\\)`));
    return r ? `${r[1]}.${r[2]}.${r[3]}` : null;
  };
  const name = strField('name');
  if (!name) return { ok: false, reason: 'bl_info thiếu trường "name"' };
  return {
    ok: true,
    info: {
      name,
      author: strField('author') || '(không ghi tác giả)',
      version: tupleField('version') || '(không ghi phiên bản)',
      blender: tupleField('blender') || '(không ghi Blender)',
      location: strField('location') || '(không ghi vị trí)',
      description: strField('description') || '(không có mô tả)',
      category: strField('category') || '(không ghi danh mục)',
      doc_url: strField('doc_url') || null,
      tracker_url: strField('tracker_url') || null,
    },
  };
}

// ---------- ZIP reader (tối thiểu, chỉ để tìm __init__.py) ----------
function readU16(dv, o) { return dv.getUint16(o, true); }
function readU32(dv, o) { return dv.getUint32(o, true); }

export function listZipEntries(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Tìm End of Central Directory (sig 0x06054b50) từ cuối file.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65536; i--) {
    if (readU32(dv, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return { ok: false, reason: 'Không phải file .zip (không có End of Central Directory)' };
  const count = readU16(dv, eocd + 10);
  let off = readU32(dv, eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (readU32(dv, off) !== 0x02014b50) return { ok: false, reason: `Central directory hỏng ở entry ${n}` };
    const method = readU16(dv, off + 10);
    const compSize = readU32(dv, off + 20);
    const nameLen = readU16(dv, off + 28);
    const extraLen = readU16(dv, off + 30);
    const commentLen = readU16(dv, off + 32);
    const localOff = readU32(dv, off + 42);
    const nameBytes = bytes.subarray(off + 46, off + 46 + nameLen);
    const name = new TextDecoder().decode(nameBytes);
    entries.push({ name, method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: true, entries };
}

export async function extractZipEntry(bytes, entry, inflateRaw) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localOff;
  if (readU32(dv, off) !== 0x04034b50) throw new Error(`Local header hỏng cho ${entry.name}`);
  const nameLen = readU16(dv, off + 26);
  const extraLen = readU16(dv, off + 28);
  const dataOff = off + 30 + nameLen + extraLen;
  const comp = bytes.subarray(dataOff, dataOff + entry.compSize);
  if (entry.method === 0) return comp; // stored
  if (entry.method === 8) {
    if (!inflateRaw) throw new Error('Trình duyệt/Node chưa cung cấp hàm giải nén deflate');
    return inflateRaw(comp);
  }
  throw new Error(`Không hỗ trợ phương thức nén ${entry.method} (chỉ stored/deflate)`);
}

// Đọc 1 file add-on (.py hoặc .zip) → bl_info. Trả về {ok, info, source, readMs, entries?}.
export async function readAddonFile(fileName, bytes, inflateRaw) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const done = (r) => ({ ...r, readMs: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 100) / 100 });
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) {
    const text = new TextDecoder().decode(bytes);
    const p = parseBlInfo(text);
    if (!p.ok) return done({ ok: false, reason: p.reason, source: fileName });
    return done({ ok: true, info: p.info, source: fileName });
  }
  if (lower.endsWith('.zip')) {
    const list = listZipEntries(bytes);
    if (!list.ok) return done({ ok: false, reason: list.reason, source: fileName });
    // __init__.py ở gốc hoặc 1 thư mục con (vd my_addon/__init__.py).
    const init = list.entries.find((e) => /(^|\/)(__init__\.py)$/.test(e.name) && (e.name.split('/').length <= 2));
    if (!init) return done({ ok: false, reason: `Zip có ${list.entries.length} file nhưng thiếu __init__.py — không phải add-on Blender`, entries: list.entries.length, source: fileName });
    let raw;
    try { raw = await extractZipEntry(bytes, init, inflateRaw); } catch (e) { return done({ ok: false, reason: `Không giải nén được __init__.py: ${e.message}`, source: fileName }); }
    const text = new TextDecoder().decode(raw);
    const p = parseBlInfo(text);
    if (!p.ok) return done({ ok: false, reason: `__init__.py ${p.reason}`, entries: list.entries.length, source: fileName });
    return done({ ok: true, info: p.info, source: `${fileName} → ${init.name}`, entries: list.entries.length });
  }
  return done({ ok: false, reason: 'Chỉ nhận file .zip hoặc .py của add-on Blender', source: fileName });
}
